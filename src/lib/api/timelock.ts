// What the cascade needs to know about the timelock, read from the chain by the
// server. Nothing a client says about how a request ran is believed.

import { parseEventLogs, type Abi, type Address, type TransactionReceipt } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { SERVER_CHAINS, serverClient } from '../chain/rpc'
import { hasCode, readWalletFields, withDeadline } from '../chain/walletChain'
import { requestChainId } from './requestAccess'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'
import { readSchedules, scheduleHashAt, type ScheduleRow } from '../../utils/queueSchedules'
import { SCHEDULE_EXECUTED_SENTINEL } from '../../utils/scheduleLookup'

const abi = MyMultiSigExtended as Abi

// The server's RPC can trail the one the app read the receipt from.
const ATTEMPTS = 3
const RETRY_MS = 1000

const findReceipt = async (chainIds: number[], hash: `0x${string}`) => {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    const found = await Promise.all(
      chainIds.map(async (chainId) => {
        try {
          const receipt = await withDeadline(serverClient(chainId).getTransactionReceipt({ hash }))
          return { chainId, receipt: receipt as TransactionReceipt }
        } catch {
          // Not on this chain, not seen yet, or the RPC is down.
          return null
        }
      })
    )
    const hit = found.find((entry) => entry != null)
    if (hit != null) return hit
  }
  return null
}

// How an executed request ran.
// - 'timelock': the wallet's ScheduledTransactionExecuted in the execution
//   receipt carries the hash of the stored call at a nonce that same receipt
//   reports. The wallet nonce did not move.
// - 'direct': the receipt shows no such thing, or no execution transaction was
//   recorded.
// - 'unverified': the chain could not be read.
export type ExecutionPath = 'timelock' | 'direct' | 'unverified'

// `chainId` is the request's chain; null when it could not be told, and the
// receipt is then looked for on every supported one.
export const executionPath = async (
  multiSigAddress: string,
  args: MultiSigExecTransactionArgs,
  chainId: number | null
): Promise<ExecutionPath> => {
  const hash = args.executionTxHash
  if (hash == null || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return 'direct'
  const found = await findReceipt(chainId != null ? [chainId] : SERVER_CHAINS.map((chain) => chain.id), hash)
  if (found == null) return 'unverified'

  const wallet = multiSigAddress.toLowerCase() as Address
  const events = parseEventLogs({
    abi,
    logs: found.receipt.logs.filter((log) => log.address.toLowerCase() === wallet)
  }) as unknown as { eventName: string; args: { txHash?: string; txnNonce?: bigint } }[]
  const ran = events.flatMap((e) => (e.eventName === 'ScheduledTransactionExecuted' ? [e.args.txHash] : []))
  if (ran.length === 0) return 'direct'

  try {
    const { name, version } = await readWalletFields(found.chainId, wallet, ['name', 'version'])
    if (name == null || version == null) return 'unverified'
    const hashAt = scheduleHashAt({
      chainId: found.chainId,
      // The EIP-712 domain hashes the address bytes, so the case is free.
      wallet,
      name: String(name),
      version: String(version),
      args
    })
    const matches = events.some((e) => e.args.txnNonce != null && ran.includes(hashAt(BigInt(e.args.txnNonce))))
    return matches ? 'timelock' : 'direct'
  } catch (e) {
    console.error('timelock verification failed', (e as Error).message)
    return 'unverified'
  }
}

// Ids of the rows a cascade must leave alone: those whose schedule is live on
// chain, and those whose schedule cannot be read. A row is read on its own
// chain; one stored without a chain, on every chain that has the wallet.
export const liveScheduledIds = async (multiSigAddress: string, rows: readonly ScheduleRow[]): Promise<string[]> => {
  const wallet = multiSigAddress.toLowerCase() as Address
  const byChain = new Map<number, ScheduleRow[]>()
  const addTo = (chainId: number, row: ScheduleRow) => byChain.set(chainId, [...(byChain.get(chainId) ?? []), row])
  const untagged: ScheduleRow[] = []
  for (const row of rows) {
    const chainId = requestChainId(row.request)
    if (chainId == null) untagged.push(row)
    else addTo(chainId, row)
  }

  const kept = new Set<string>()
  if (untagged.length > 0) {
    await Promise.all(
      SERVER_CHAINS.map(async ({ id }) => {
        try {
          if (await hasCode(id, wallet)) untagged.forEach((row) => addTo(id, row))
        } catch {
          untagged.forEach((row) => kept.add(row.id))
        }
      })
    )
  }
  await Promise.all(
    Array.from(byChain, async ([chainId, onChain]) => {
      try {
        const found = await readSchedules(serverClient(chainId), chainId, wallet, onChain)
        for (const [id, schedule] of Object.entries(found))
          if (schedule.readyAt !== SCHEDULE_EXECUTED_SENTINEL) kept.add(id)
      } catch (e) {
        console.error('could not read the schedules', (e as Error).message)
        onChain.forEach((row) => kept.add(row.id))
      }
    })
  )
  return Array.from(kept)
}
