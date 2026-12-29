// What the cascade needs to know about the timelock, read from the chain by the
// server. Nothing a client says about how a request ran is believed.

import { sql } from 'drizzle-orm'
import { parseEventLogs, type Abi, type PublicClient, type TransactionReceipt } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { getDb } from '../db/neon'
import { multisigWallets } from '../db/schema'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'
import { readSchedules, scheduleHashAt, type ScheduleRow } from '../../utils/queueSchedules'
import { SCHEDULE_EXECUTED_SENTINEL } from '../../utils/scheduleLookup'
import { serverClient } from './chainClient'

const abi = MyMultiSigExtended as Abi

// A request row has no chain of its own: every chain the wallet is saved on.
const walletChains = async (address: string): Promise<{ chainId: number; client: PublicClient }[]> => {
  const rows = await getDb()
    .select({ chainId: multisigWallets.chainId })
    .from(multisigWallets)
    .where(sql`LOWER(${multisigWallets.address}) = LOWER(${address})`)
  return [...new Set(rows.map((row) => row.chainId))].flatMap((chainId) => {
    const client = serverClient(chainId)
    return client != null ? [{ chainId, client }] : []
  })
}

// The server's RPC can trail the one the app read the receipt from.
const ATTEMPTS = 3
const RETRY_MS = 1000

const findReceipt = async (chains: Awaited<ReturnType<typeof walletChains>>, hash: `0x${string}`) => {
  for (let attempt = 0; attempt < ATTEMPTS && chains.length > 0; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    for (const chain of chains) {
      try {
        return { ...chain, receipt: (await chain.client.getTransactionReceipt({ hash })) as TransactionReceipt }
      } catch {
        // Not on this chain, not seen yet, or the RPC is down.
      }
    }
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

export const executionPath = async (
  multiSigAddress: string,
  args: MultiSigExecTransactionArgs
): Promise<ExecutionPath> => {
  const hash = args.executionTxHash
  if (hash == null || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return 'direct'
  const found = await findReceipt(await walletChains(multiSigAddress), hash)
  if (found == null) return 'unverified'

  const wallet = multiSigAddress as `0x${string}`
  const events = parseEventLogs({
    abi,
    logs: found.receipt.logs.filter((log) => log.address.toLowerCase() === wallet.toLowerCase())
  }) as unknown as { eventName: string; args: { txHash?: string; txnNonce?: bigint } }[]
  const ran = events.flatMap((e) => (e.eventName === 'ScheduledTransactionExecuted' ? [e.args.txHash] : []))
  if (ran.length === 0) return 'direct'

  try {
    const [name, version] = await Promise.all(
      ['name', 'version'].map((functionName) => found.client.readContract({ address: wallet, abi, functionName }))
    )
    const hashAt = scheduleHashAt({
      chainId: found.chainId,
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

// Ids of the rows whose schedule is still live on chain. When a chain cannot
// be read, the rows that may have been scheduled are kept: those with a
// recorded schedule nonce, or pinned to a nonce the wallet has consumed.
export const liveScheduledIds = async (
  multiSigAddress: string,
  rows: readonly ScheduleRow[],
  walletNonce: bigint
): Promise<string[]> => {
  const maybeScheduled = rows.filter(({ request: { scheduledNonce, txnNonce } }) =>
    Boolean(scheduledNonce || (txnNonce && /^\d+$/.test(txnNonce) && BigInt(txnNonce) < walletNonce))
  )
  const chains = await walletChains(multiSigAddress)
  if (chains.length === 0) return maybeScheduled.map((row) => row.id)
  const ids = await Promise.all(
    chains.map(async ({ chainId, client }) => {
      try {
        const found = await readSchedules(client, chainId, multiSigAddress as `0x${string}`, rows)
        return Object.entries(found)
          .filter(([, schedule]) => schedule.readyAt !== SCHEDULE_EXECUTED_SENTINEL)
          .map(([id]) => id)
      } catch (e) {
        console.error('could not read the schedules', (e as Error).message)
        return maybeScheduled.map((row) => row.id)
      }
    })
  )
  return [...new Set(ids.flat())]
}
