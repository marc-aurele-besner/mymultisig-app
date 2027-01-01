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
import { loggedResult, recordedResult, type ExecutionResult, type WalletEvent } from './executionResult'
import { CLOCK_TOLERANCE_MS, recordedElsewhere, writeExecutionRecord } from './recordExecution'
import { requestChainId } from './requestAccess'
import { listOf } from './signatureArrays'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'
import { readSchedules, scheduleHashAt, scheduleReader, type ScheduleReader } from '../../utils/queueSchedules'
import { SCHEDULE_EXECUTED_SENTINEL, signaturesApprove, type FoundSchedule } from '../../utils/scheduleLookup'

const abi = MyMultiSigExtended as Abi
const executedEvent = abi.find(
  (item) => item.type === 'event' && item.name === 'ScheduledTransactionExecuted'
) as AbiEvent

// Anyone may be able to add a request, so the work one read asks for is
// bounded. Identical requests are always taken together: a group that does not
// fit in MAX_ROWS is never marked.
const MAX_GROUPS = 100
const MAX_ROWS = 200
const GROUPS_PER_WAVE = 10
const MAX_SIGNATURES = 100
// RPC requests for one read. A lookup of one execution on an RPC that refuses
// wide log ranges takes about half of them.
const RPC_BUDGET = 60
const OWNERS_PER_READ = 1_000
// How long the answer about one execution is reused, so that one which cannot
// be recorded (the call failed, the logs are not served) is not searched for on
// every read.
const CACHE_MS = 60_000
const MAX_CACHED = 1_000
const MAX_REMEMBERED = 10_000

type Row = typeof multisigRequests.$inferSelect

// The transaction that ran a schedule.
type Execution = ExecutionResult & { txHash: Hex; time: bigint }

const argsOf = (row: Row) => row.request as unknown as MultiSigExecTransactionArgs

class BudgetSpent extends Error {}

// Called before each RPC request of one read.
type Spend = () => void

const budget = (requests: number) => {
  let left = requests
  const state = {
    refused: false,
    spend: () => {
      if (left === 0) {
        state.refused = true
        throw new BudgetSpent('no RPC requests left for this read')
      }
      left--
    }
  }
  return state
}

// The first block at which the schedule reads as run. Needs an RPC that serves
// past state.
const executionBlock = async (chainId: number, wallet: Address, hash: Hex, spend: Spend): Promise<bigint> => {
  const client = serverClient(chainId)
  const data = encodeFunctionData({ abi, functionName: 'scheduledReadyAt', args: [hash] })
  let low = 0n
  spend()
  let high = await withDeadline(client.getBlockNumber({ cacheTime: 0 }))
  while (low < high) {
    const middle = (low + high) / 2n
    // No data before the wallet was deployed.
    spend()
    const result = (await withDeadline(client.call({ to: wallet, data, blockNumber: middle }))).data
    const run =
      result != null &&
      decodeFunctionResult({ abi, functionName: 'scheduledReadyAt', data: result }) === SCHEDULE_EXECUTED_SENTINEL
    if (run) high = middle
    else low = middle + 1n
  }
  return low
}

const executionLog = async (chainId: number, wallet: Address, hash: Hex, spend: Spend) => {
  const client = serverClient(chainId)
  const logs = async (fromBlock: bigint | 'earliest', toBlock: bigint | 'latest') => {
    spend()
    return withDeadline(
      client.getLogs({ address: wallet, event: executedEvent, args: { txHash: hash }, fromBlock, toBlock })
    )
  }
  try {
    return (await logs('earliest', 'latest'))[0]
  } catch (e) {
    if (e instanceof BudgetSpent) throw e
    // Many RPCs refuse a wide range: find the block and ask for it alone.
    const block = await executionBlock(chainId, wallet, hash, spend)
    return (await logs(block, block))[0]
  }
}

const readExecution = async (
  chainId: number,
  wallet: Address,
  { hash, nonce }: FoundSchedule,
  spend: Spend
): Promise<Execution | null> => {
  const log = await executionLog(chainId, wallet, hash, spend)
  if (log?.transactionHash == null) return null
  const client = serverClient(chainId)
  spend()
  const receipt = await withDeadline(client.getTransactionReceipt({ hash: log.transactionHash }))
  if (receipt.status !== 'success') return null
  const events = parseEventLogs({
    abi,
    logs: receipt.logs.filter((entry) => entry.address.toLowerCase() === wallet)
  }) as unknown as WalletEvent[]
  const ran = events.findIndex((e) => e.eventName === 'ScheduledTransactionExecuted' && e.args.txHash === hash)
  if (ran < 0) return null
  // executeScheduled logs how the call went just before. It stays run when the
  // call failed without revert data.
  const result = loggedResult(events.slice(0, ran), nonce)
  if (result == null) return null
  spend()
  const block = await withDeadline(client.getBlock({ blockNumber: receipt.blockNumber }))
  return { ...result, txHash: log.transactionHash, time: block.timestamp }
}

const cache = new Map<string, { expires: number; execution: Execution | null }>()
// When each group of identical requests was last looked at: those that waited
// longest go first, so that every one is reached over successive reads.
const lookedAt = new Map<string, number>()
let looks = 0
// Groups that are read on their own, having not fitted in a read with others.
const apart = new Set<string>()

export const clearExecutionCache = () => {
  cache.clear()
  lookedAt.clear()
  apart.clear()
}

const cacheKey = (chainId: number, wallet: Address, hash: Hex) => `${chainId}:${wallet}:${hash}`

// What was found out about this execution a short while ago, if anything.
const cachedExecution = (chainId: number, wallet: Address, hash: Hex) => {
  const cached = cache.get(cacheKey(chainId, wallet, hash))
  return cached != null && cached.expires > Date.now() ? cached : undefined
}

const findExecution = async (chainId: number, wallet: Address, schedule: FoundSchedule, spend: Spend) => {
  const cached = cachedExecution(chainId, wallet, schedule.hash)
  if (cached != null) return cached.execution
  let execution: Execution | null = null
  try {
    execution = await readExecution(chainId, wallet, schedule, spend)
  } catch (e) {
    // Not an answer about the execution: a later read asks again.
    if (e instanceof BudgetSpent) throw e
    console.error('could not read a scheduled execution', (e as Error).message)
  }
  if (cache.size >= MAX_CACHED) cache.clear()
  cache.set(cacheKey(chainId, wallet, schedule.hash), { expires: Date.now() + CACHE_MS, execution })
  return execution
}

// The signers, lowercased, of the row's stored signatures that are for this hash.
const signersFor = async (row: Row, hash: Hex): Promise<string[]> => {
  const signatures = listOf<unknown>(row.signatures).slice(0, MAX_SIGNATURES)
  const signers = listOf<unknown>(row.ownerSigners)
  const found = await Promise.all(
    signatures.map(async (signature, i) => {
      const signer = signers[i]
      if (typeof signer !== 'string' || !isAddress(signer, { strict: false })) return null
      const lower = signer.toLowerCase()
      return (await signaturesApprove(hash, [signature as string], [lower])) ? lower : null
    })
  )
  return found.filter((signer) => signer != null)
}

// Identical requests share a hash and one execution belongs to one of them: the
// one recorded as scheduled at that nonce, else the one an owner signed for it.
// null when that does not single one out.
const rowThatRan = async (
  chainId: number,
  wallet: Address,
  rows: Row[],
  { hash, nonce }: FoundSchedule,
  spend: Spend
) => {
  let claims = rows.filter((row) => argsOf(row).scheduledNonce === String(nonce))
  if (claims.length === 0) {
    const signed = await Promise.all(
      rows.map((row) =>
        signersFor(row, hash).catch((e) => {
          console.error('could not read stored signatures', (e as Error).message)
          return [] as string[]
        })
      )
    )
    // Only signers of a good signature are asked about, all together.
    const signers = Array.from(new Set(signed.flat()))
    const owners = new Set<string>()
    for (let i = 0; i < signers.length; i += OWNERS_PER_READ) {
      spend()
      for (const owner of await filterOwners(chainId, wallet, signers.slice(i, i + OWNERS_PER_READ))) owners.add(owner)
    }
    claims = rows.filter((_, i) => signed[i]!.some((signer) => owners.has(signer)))
  }
  return claims.length === 1 ? claims[0]! : null
}

const record = async (row: Row, execution: Execution): Promise<Row | null> => {
  // A request made after the run is not the one that ran.
  if (row.createdAt != null && Number(execution.time) * 1000 < row.createdAt.getTime() - CLOCK_TOLERANCE_MS) return null
  if (await recordedElsewhere(execution.txHash, row)) return null
  // As the request page records it.
  const { batchResults } = recordedResult(
    { multiSigAddress: row.multiSigAddress as Address, request: argsOf(row) },
    execution
  )
  const result = { executionTxHash: execution.txHash, ...(batchResults != null ? { batchResults } : {}) }
  const dateExecuted = new Date(Number(execution.time) * 1000).toISOString()
  // Only a row still open is written, so recording twice does nothing.
  const written = await writeExecutionRecord(execution.txHash, row, (unrecorded) =>
    getDb()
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
          eq(multisigRequests.isCancelled, false),
          unrecorded
        )
      )
      .returning({ id: multisigRequests.id })
  )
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

// Requests that make the same call on the same chain, whatever their nonce.
type Group = { key: string; chainId: number; rows: Row[] }

// Null for a row nothing ties a run to, or whose call cannot be scheduled.
const callOf = (wallet: Address, row: Row): { key: string; chainId: number } | null => {
  if (row.isExecuted || row.isCancelled) return null
  const chainId = requestChainId(row.request)
  if (chainId == null) return null
  const args = argsOf(row)
  if (args.mode === 'userop') return null
  if (listOf(row.signatures).length === 0 && args.scheduledNonce == null) return null
  try {
    const hash = scheduleHashAt({ chainId, wallet, name: '', version: '0.5.0', args })(0n)
    return { key: `${chainId}:${wallet}:${hash}`, chainId }
  } catch {
    return null
  }
}

// The groups this read looks at, each complete: the one of the request that was
// asked for, then those that waited longest. Nothing a client wrote on a row
// decides the order.
const groupsToCheck = (wallet: Address, rows: Row[], askedFor?: string): Group[] => {
  const groups = new Map<string, Group>()
  for (const row of rows) {
    const call = callOf(wallet, row)
    if (call == null) continue
    const group = groups.get(call.key) ?? { ...call, rows: [] }
    group.rows.push(row)
    groups.set(call.key, group)
  }
  const ranked = Array.from(groups.values(), (group) => ({
    group,
    asked: group.rows.some((row) => row.id === askedFor),
    looked: lookedAt.get(group.key) ?? 0,
    tie: Math.random()
  })).sort((a, b) => Number(b.asked) - Number(a.asked) || a.looked - b.looked || a.tie - b.tie)

  const taken: Group[] = []
  let room = MAX_ROWS
  for (const { group } of ranked) {
    if (taken.length === MAX_GROUPS) break
    if (group.rows.length > room) continue
    taken.push(group)
    room -= group.rows.length
  }
  return taken
}

const markLookedAt = (key: string) => {
  if (lookedAt.size >= MAX_REMEMBERED) lookedAt.clear()
  lookedAt.set(key, ++looks)
}

const readApart = (key: string) => {
  if (apart.size >= MAX_REMEMBERED) apart.clear()
  apart.add(key)
}

// The groups read together, in order. One that did not fit with others before is
// read alone.
const wavesOf = (groups: Group[]): Group[][] => {
  const waves: Group[][] = []
  let open: Group[] = []
  for (const group of groups) {
    if (apart.has(group.key)) {
      waves.push([group])
      continue
    }
    if (open.length === 0 || open.length === GROUPS_PER_WAVE) waves.push((open = []))
    open.push(group)
  }
  return waves
}

// Records the runs of one group's schedules, those waiting longest first. When
// the budget runs out, the ones not reached keep their place. `first`: no other
// group came before in this read, so the run it stopped at has had all a read
// can give and goes behind the others.
const recordGroup = async (
  wallet: Address,
  { chainId, rows }: Group,
  schedules: Record<string, FoundSchedule>,
  recorded: Map<string, Row>,
  spend: Spend,
  first: boolean
) => {
  const byHash = new Map<Hex, { schedule: FoundSchedule; rows: Row[] }>()
  for (const row of rows) {
    const schedule = schedules[row.id]
    if (schedule?.readyAt !== SCHEDULE_EXECUTED_SENTINEL) continue
    const entry = byHash.get(schedule.hash) ?? { schedule, rows: [] }
    entry.rows.push(row)
    byHash.set(schedule.hash, entry)
  }
  const runKey = (hash: Hex) => `run:${cacheKey(chainId, wallet, hash)}`
  const runs = Array.from(byHash.values()).sort(
    (a, b) => (lookedAt.get(runKey(a.schedule.hash)) ?? 0) - (lookedAt.get(runKey(b.schedule.hash)) ?? 0)
  )
  // One at a time: each write is what the next duplicate check reads.
  for (const [i, { schedule, rows: claimants }] of runs.entries()) {
    try {
      // Already searched for and not recordable: nothing to read again.
      const known = cachedExecution(chainId, wallet, schedule.hash)
      if (known == null || known.execution?.success === true) {
        const row = await rowThatRan(chainId, wallet, claimants, schedule, spend)
        const execution = row == null ? null : await findExecution(chainId, wallet, schedule, spend)
        if (row != null && execution?.success === true) {
          const updated = await record(row, execution)
          if (updated != null) recorded.set(updated.id, updated)
        }
      }
    } catch (e) {
      if (e instanceof BudgetSpent) {
        if (first && i === 0) markLookedAt(runKey(schedule.hash))
        throw e
      }
      console.error('could not record a scheduled execution', (e as Error).message)
    }
    markLookedAt(runKey(schedule.hash))
  }
}

// The same rows, with those found to have run through the timelock recorded and
// returned as executed. Never throws. A row stored without a chain is left as
// it is: it has no chain of its own to check. `askedFor` is looked at first.
export const recordScheduledExecutions = async (
  multiSigAddress: string,
  rows: Row[],
  askedFor?: string,
  rpcBudget = RPC_BUDGET
): Promise<Row[]> => {
  const wallet = multiSigAddress.toLowerCase() as Address
  const recorded = new Map<string, Row>()
  const budgetState = budget(rpcBudget)
  const { spend } = budgetState
  const readers = new Map<number, ScheduleReader>()
  // Groups dealt with in this read.
  let handled = 0
  try {
    // A wave's schedules are read together.
    for (const wave of wavesOf(groupsToCheck(wallet, rows, askedFor))) {
      for (const chainId of Array.from(new Set(wave.map((group) => group.chainId)))) {
        const onChain = wave.filter((group) => group.chainId === chainId)
        // Rows of a group that was not read in full are not compared.
        const unread = new Set<string>()
        let schedules: Record<string, FoundSchedule> = {}
        try {
          const client = serverClient(chainId)
          if (!readers.has(chainId)) readers.set(chainId, scheduleReader(client, wallet, spend))
          schedules = await readSchedules(
            client,
            chainId,
            wallet,
            onChain.flatMap((group) =>
              group.rows.map((row) => ({
                id: row.id,
                request: argsOf(row),
                signatures: listOf(row.signatures).slice(0, MAX_SIGNATURES),
                ownerSigners: listOf(row.ownerSigners) as Address[]
              }))
            ),
            {
              reader: readers.get(chainId),
              onRowError: (id, error, fromChain) => {
                if (fromChain) unread.add(id)
                // One refusal of the budget reaches every row waiting on it.
                if (!(error instanceof BudgetSpent))
                  console.error('could not read a schedule', (error as Error).message)
              }
            }
          )
        } catch (e) {
          console.error('could not record the scheduled executions', (e as Error).message)
          onChain.forEach((group) => group.rows.forEach((row) => unread.add(row.id)))
        }
        // Out of budget: what is left stays open for a later read. Groups that
        // had the whole read and did not fit are read apart from then on, and
        // one that does not fit alone goes behind the others. Otherwise they
        // keep their place, and go first.
        if (budgetState.refused) {
          if (handled === 0) {
            if (onChain.length > 1) onChain.forEach((group) => readApart(group.key))
            else markLookedAt(onChain[0]!.key)
          }
          return rows.map((row) => recorded.get(row.id) ?? row)
        }
        for (const group of onChain) {
          const first = handled === 0
          try {
            if (!group.rows.some((row) => unread.has(row.id)))
              await recordGroup(wallet, group, schedules, recorded, spend, first)
          } catch (e) {
            if (e instanceof BudgetSpent) {
              readApart(group.key)
              if (first) markLookedAt(group.key)
            }
            throw e
          }
          markLookedAt(group.key)
          handled++
        }
      }
    }
  } catch (e) {
    if (!(e instanceof BudgetSpent)) console.error('could not record the scheduled executions', (e as Error).message)
  }
  return rows.map((row) => recorded.get(row.id) ?? row)
}
