// Records a request as executed when its timelock schedule was run somewhere
// else than the request page. Everything is read from the chain by the server,
// on the request's own chain: the schedule is marked run, the transaction that
// ran it is found, and its logs show the call succeeded. Nothing a client says
// about the run is believed, and what cannot be read changes nothing.

import { and, eq, sql } from 'drizzle-orm'
import {
  decodeFunctionResult,
  encodeFunctionData,
  isAddress,
  parseEventLogs,
  type Abi,
  type AbiEvent,
  type Address,
  type Hex
} from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { serverClient } from '../chain/rpc'
import { filterOwners, withDeadline } from '../chain/walletChain'
import { trackTransactionExecuted } from '../channlize/events'
import { getDb } from '../db/neon'
import { multisigRequests } from '../db/schema'
import { CLOCK_TOLERANCE_MS, recordedElsewhere } from './recordExecution'
import { requestChainId } from './requestAccess'
import type { BatchResult, MultiSigExecTransactionArgs } from '../../models/MultiSigs'
import { signedBatchCalls, signedBatchMode } from '../../utils/batchSessionKeyGrant'
import { readSchedules } from '../../utils/queueSchedules'
import { SCHEDULE_EXECUTED_SENTINEL, signaturesApprove, type FoundSchedule } from '../../utils/scheduleLookup'

const abi = MyMultiSigExtended as Abi
const executedEvent = abi.find(
  (item) => item.type === 'event' && item.name === 'ScheduledTransactionExecuted'
) as AbiEvent

// Anyone may be able to add a request, so the work one read asks for is bounded.
const MAX_ROWS = 100
const MAX_SIGNATURES = 100
// How long the answer about one execution is reused, so that one which cannot
// be recorded (the call failed, the logs are not served) is not searched for on
// every read.
const CACHE_MS = 60_000
const MAX_CACHED = 1_000

type Row = typeof multisigRequests.$inferSelect

// The transaction that ran a schedule. batchResults only for a best-effort
// batch, the one call that can succeed with failed steps.
type Execution = { txHash: Hex; success: boolean; time: bigint; batchResults?: BatchResult[] }

const argsOf = (row: Row) => row.request as unknown as MultiSigExecTransactionArgs

// The first block at which the schedule reads as run. Needs an RPC that serves
// past state.
const executionBlock = async (chainId: number, wallet: Address, hash: Hex): Promise<bigint> => {
  const client = serverClient(chainId)
  const data = encodeFunctionData({ abi, functionName: 'scheduledReadyAt', args: [hash] })
  let low = 0n
  let high = await withDeadline(client.getBlockNumber({ cacheTime: 0 }))
  while (low < high) {
    const middle = (low + high) / 2n
    // No data before the wallet was deployed.
    const result = (await withDeadline(client.call({ to: wallet, data, blockNumber: middle }))).data
    const run =
      result != null &&
      decodeFunctionResult({ abi, functionName: 'scheduledReadyAt', data: result }) === SCHEDULE_EXECUTED_SENTINEL
    if (run) high = middle
    else low = middle + 1n
  }
  return low
}

const executionLog = async (chainId: number, wallet: Address, hash: Hex) => {
  const client = serverClient(chainId)
  const logs = (fromBlock: bigint | 'earliest', toBlock: bigint | 'latest') =>
    withDeadline(client.getLogs({ address: wallet, event: executedEvent, args: { txHash: hash }, fromBlock, toBlock }))
  try {
    return (await logs('earliest', 'latest'))[0]
  } catch {
    // Many RPCs refuse a wide range: find the block and ask for it alone.
    const block = await executionBlock(chainId, wallet, hash)
    return (await logs(block, block))[0]
  }
}

const readExecution = async (
  chainId: number,
  wallet: Address,
  { hash, nonce }: FoundSchedule
): Promise<Execution | null> => {
  const log = await executionLog(chainId, wallet, hash)
  if (log?.transactionHash == null) return null
  const client = serverClient(chainId)
  const receipt = await withDeadline(client.getTransactionReceipt({ hash: log.transactionHash }))
  if (receipt.status !== 'success') return null
  const events = parseEventLogs({
    abi,
    logs: receipt.logs.filter((entry) => entry.address.toLowerCase() === wallet)
  }) as unknown as {
    eventName: string
    args: { txHash?: Hex; txnNonce?: bigint; successes?: boolean[]; returnData?: Hex[] }
  }[]
  const ran = events.findIndex((e) => e.eventName === 'ScheduledTransactionExecuted' && e.args.txHash === hash)
  if (ran < 0) return null
  // executeScheduled logs how the call went just before. It stays run when the
  // call failed without revert data.
  const isOutcome = (e: { eventName: string }) => ['TransactionExecuted', 'TxFailure'].includes(e.eventName)
  const before = events.slice(0, ran).reverse()
  const at = before.findIndex((e) => isOutcome(e) && e.args.txnNonce === nonce)
  if (at < 0) return null
  const outcome = before[at]!
  // A batch logs its steps inside the call, under the wallet's nonce of that
  // moment rather than the schedule's. An earlier execution's outcome ends the
  // search.
  const inside = before.slice(at + 1)
  const end = inside.findIndex((e) => isOutcome(e) || e.eventName === 'ScheduledTransactionExecuted')
  // The list runs backwards, so this is the last one logged: the signed batch's
  // own, after those of any batch its steps ran.
  const batch = (end < 0 ? inside : inside.slice(0, end)).find((e) => e.eventName === 'MultiRequestExecuted')
  const block = await withDeadline(client.getBlock({ blockNumber: receipt.blockNumber }))
  return {
    txHash: log.transactionHash,
    success: outcome.eventName === 'TransactionExecuted',
    time: block.timestamp,
    batchResults: batch?.args.successes?.map((success, i) => ({
      success,
      returnData: batch.args.returnData?.[i] ?? '0x'
    }))
  }
}

const cache = new Map<string, { expires: number; execution: Execution | null }>()

export const clearExecutionCache = () => cache.clear()

const findExecution = async (chainId: number, wallet: Address, schedule: FoundSchedule) => {
  const key = `${chainId}:${wallet}:${schedule.hash}`
  const cached = cache.get(key)
  if (cached != null && cached.expires > Date.now()) return cached.execution
  let execution: Execution | null = null
  try {
    execution = await readExecution(chainId, wallet, schedule)
  } catch (e) {
    console.error('could not read a scheduled execution', (e as Error).message)
  }
  if (cache.size >= MAX_CACHED) cache.clear()
  cache.set(key, { expires: Date.now() + CACHE_MS, execution })
  return execution
}

// Whether an owner's stored signature is for this hash.
const signedByOwner = async (chainId: number, wallet: Address, row: Row, hash: Hex): Promise<boolean> => {
  const signers = (row.ownerSigners ?? []).slice(0, MAX_SIGNATURES) as string[]
  const known = signers.filter((s) => typeof s === 'string' && isAddress(s, { strict: false }))
  if (known.length === 0) return false
  const owners = new Set(await filterOwners(chainId, wallet, known))
  return signaturesApprove(
    hash,
    (row.signatures ?? []).slice(0, MAX_SIGNATURES),
    signers.map((s) => (owners.has(s) ? s : ''))
  )
}

// Identical requests share a hash and one execution belongs to one of them: the
// one recorded as scheduled at that nonce, else the one an owner signed for it.
// null when that does not single one out.
const rowThatRan = async (chainId: number, wallet: Address, rows: Row[], { hash, nonce }: FoundSchedule) => {
  let claims = rows.filter((row) => argsOf(row).scheduledNonce === String(nonce))
  if (claims.length === 0) {
    const signed = await Promise.all(rows.map((row) => signedByOwner(chainId, wallet, row, hash)))
    claims = rows.filter((_, i) => signed[i])
  }
  return claims.length === 1 ? claims[0]! : null
}

const record = async (row: Row, execution: Execution): Promise<Row | null> => {
  // A request made after the run is not the one that ran.
  if (row.createdAt != null && Number(execution.time) * 1000 < row.createdAt.getTime() - CLOCK_TOLERANCE_MS) return null
  if (await recordedElsewhere(execution.txHash, row)) return null
  // As the request page records it: an atomic batch logs no steps and ran them
  // all or nothing, so any logged with it are those of a batch a step ran.
  const request = argsOf(row)
  const signed = { multiSigAddress: row.multiSigAddress as Address, request }
  const batchResults =
    signedBatchMode(signed) === 'atomic'
      ? signedBatchCalls(signed)?.map(() => ({ success: true, returnData: '0x' as const }))
      : execution.batchResults
  const result = { executionTxHash: execution.txHash, ...(batchResults != null ? { batchResults } : {}) }
  const dateExecuted = new Date(Number(execution.time) * 1000).toISOString()
  // Only a row still open is written, so recording twice does nothing.
  const written = await getDb()
    .update(multisigRequests)
    .set({
      request: sql`${multisigRequests.request} || ${JSON.stringify(result)}::jsonb`,
      isExecuted: true,
      isSuccessful: true,
      dateExecuted
    })
    .where(
      and(
        eq(multisigRequests.id, row.id),
        eq(multisigRequests.isExecuted, false),
        eq(multisigRequests.isCancelled, false)
      )
    )
    .returning({ id: multisigRequests.id })
  if (written.length === 0) return null
  await trackTransactionExecuted({ requestId: row.id, multiSigAddress: row.multiSigAddress, isSuccessful: true })
  return {
    ...row,
    request: { ...(row.request as Record<string, unknown>), ...result },
    isExecuted: true,
    isSuccessful: true,
    dateExecuted
  }
}

// The same rows, with those found to have run through the timelock recorded and
// returned as executed. Never throws. A row stored without a chain is left as
// it is: it has no chain of its own to check.
export const recordScheduledExecutions = async (multiSigAddress: string, rows: Row[]): Promise<Row[]> => {
  const wallet = multiSigAddress.toLowerCase() as Address
  const byChain = new Map<number, Row[]>()
  // Without a signature or a recorded nonce nothing ties a run to the row.
  const open = rows.filter(
    (row) =>
      !row.isExecuted &&
      !row.isCancelled &&
      argsOf(row).mode !== 'userop' &&
      ((row.signatures ?? []).length > 0 || argsOf(row).scheduledNonce != null)
  )
  for (const row of open.slice(0, MAX_ROWS)) {
    const chainId = requestChainId(row.request)
    if (chainId != null) byChain.set(chainId, [...(byChain.get(chainId) ?? []), row])
  }

  const recorded = new Map<string, Row>()
  for (const [chainId, onChain] of Array.from(byChain)) {
    try {
      const schedules = await readSchedules(
        serverClient(chainId),
        chainId,
        wallet,
        onChain.map((row) => ({
          id: row.id,
          request: argsOf(row),
          signatures: (row.signatures ?? []).slice(0, MAX_SIGNATURES),
          ownerSigners: row.ownerSigners as Address[]
        }))
      )
      const byHash = new Map<Hex, { schedule: FoundSchedule; rows: Row[] }>()
      for (const row of onChain) {
        const schedule = schedules[row.id]
        if (schedule?.readyAt !== SCHEDULE_EXECUTED_SENTINEL) continue
        const entry = byHash.get(schedule.hash) ?? { schedule, rows: [] }
        entry.rows.push(row)
        byHash.set(schedule.hash, entry)
      }
      // One at a time: each write is what the next duplicate check reads.
      for (const { schedule, rows: claimants } of Array.from(byHash.values())) {
        const row = await rowThatRan(chainId, wallet, claimants, schedule)
        if (row == null) continue
        const execution = await findExecution(chainId, wallet, schedule)
        if (execution?.success !== true) continue
        const updated = await record(row, execution)
        if (updated != null) recorded.set(updated.id, updated)
      }
    } catch (e) {
      console.error('could not record the scheduled executions', (e as Error).message)
    }
  }
  return rows.map((row) => recorded.get(row.id) ?? row)
}
