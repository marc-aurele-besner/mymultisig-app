// An execution can remove its own sender from the wallet, and the record of it
// arrives afterwards. So the account that sent the transaction that ran a
// request may record that, and nothing else, without being an owner.
//
// Matching the call is not enough, since whoever creates a request chooses its
// content: the transaction must also be no older than the request, and not
// already recorded on another one. How it went is read from its logs, not taken
// from the caller.

import { isDeepStrictEqual } from 'node:util'
import { and, ne, sql, type SQL } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { decodeFunctionData, parseEventLogs, type Abi, type Address, type Hex } from 'viem'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { LegacyTransactionFailedEvent, transactionValidUntil, type ExecTransactionArgs } from '@mymultisig/protocol'
import { SERVER_CHAINS, serverClient } from '../chain/rpc'
import { hasCode, withDeadline } from '../chain/walletChain'
import { getDb } from '../db/neon'
import { multisigRequests } from '../db/schema'
import { loggedResult, recordedResult, type ExecutionResult, type WalletEvent } from './executionResult'
import { requestChainId, signedOnChain, type RequestChainFields } from './requestAccess'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'

const abi = [...(MyMultiSig as Abi), ...(MyMultiSigExtended as Abi)]
const eventsAbi = [...abi, ...(LegacyTransactionFailedEvent as unknown as Abi)].filter((item) => item.type === 'event')

const RECORD_FIELDS = ['request', 'dateExecuted', 'isExecuted', 'isSuccessful']
// How far a block's clock may run behind the database's.
export const CLOCK_TOLERANCE_MS = 60_000
// The only parts of `request` an execution adds.
const RESULT_FIELDS = ['executionTxHash', 'batchResults']

type Stored = RequestChainFields & {
  id: string
  // Set by the database. Null only on rows that predate the column's default.
  createdAt: Date | null
  isExecuted: boolean
  isCancelled: boolean
}

const lower = (value: unknown) => String(value).toLowerCase()

// How it went when `hash` is a successful call by `account` that ran this
// request on this chain, else null. A chain that does not know the transaction
// answers null.
const ranOn = async (chainId: number, hash: Hex, row: Stored, account: string): Promise<ExecutionResult | null> => {
  const stored = (row.request ?? {}) as Record<string, unknown>
  const tagged = requestChainId(stored) != null
  try {
    const client = serverClient(chainId)
    const [transaction, receipt] = await withDeadline(
      Promise.all([client.getTransaction({ hash }), client.getTransactionReceipt({ hash })])
    )
    if (receipt.status !== 'success' || lower(transaction.from) !== lower(account)) return null
    if (lower(transaction.to) !== lower(row.multiSigAddress)) return null
    if (row.createdAt != null) {
      const block = await withDeadline(client.getBlock({ blockNumber: receipt.blockNumber }))
      if (Number(block.timestamp) * 1000 < row.createdAt.getTime() - CLOCK_TOLERANCE_MS) return null
    }
    const { functionName, args = [] } = decodeFunctionData({ abi, data: transaction.input })
    const [to, value, data, txnGas, txnNonce, validUntil] = args as [string, bigint, string, bigint, bigint, bigint]
    if (lower(to) !== lower(stored.to) || value !== BigInt(String(stored.value)) || lower(data) !== lower(stored.data))
      return null
    const events = parseEventLogs({
      abi: eventsAbi,
      logs: receipt.logs.filter((log) => lower(log.address) === lower(row.multiSigAddress))
    }) as unknown as WalletEvent[]
    const result = () => {
      const logged = loggedResult(events)
      return (
        logged &&
        recordedResult(
          { multiSigAddress: row.multiSigAddress as Address, request: stored as unknown as MultiSigExecTransactionArgs },
          logged
        )
      )
    }
    if (functionName === 'execTransaction') {
      // The very signatures stored on this request. Without a recorded chain
      // they are also what ties the transaction to it, so there must be some.
      const blob = String(stored.signatures || '0x')
      return (tagged || blob !== '0x') && lower(args[args.length - 1]) === lower(blob) ? result() : null
    }
    if (functionName !== 'executeScheduled') return null
    // A scheduled call carries no signatures: every field it has must match.
    const nonce = stored.txnNonce || row.txnNonce || stored.scheduledNonce
    const matches =
      nonce != null &&
      txnNonce === BigInt(String(nonce)) &&
      txnGas === BigInt(String(stored.txnGas || 0)) &&
      validUntil === transactionValidUntil(stored as unknown as ExecTransactionArgs) &&
      (tagged || (await withDeadline(signedOnChain(chainId, row))))
    return matches ? result() : null
  } catch {
    return null
  }
}

// The execution can only belong to a request of the wallet it was sent to.
export const recordedElsewhere = async (
  hash: string,
  row: Pick<Stored, 'id' | 'multiSigAddress'>
): Promise<boolean> => {
  const rows = await getDb()
    .select({ id: multisigRequests.id })
    .from(multisigRequests)
    .where(
      and(
        sql`LOWER(${multisigRequests.multiSigAddress}) = LOWER(${row.multiSigAddress})`,
        sql`LOWER(${multisigRequests.request}->>'executionTxHash') = LOWER(${hash})`,
        ne(multisigRequests.id, row.id)
      )
    )
    .limit(1)
  return rows.length > 0
}

// The same rule as a condition of the write itself.
const notRecordedElsewhere = (hash: string, row: Pick<Stored, 'id' | 'multiSigAddress'>): SQL =>
  sql`not exists (select 1 from ${multisigRequests} as other where lower(other.multi_sig_address) = lower(${row.multiSigAddress}) and lower(other.request->>'executionTxHash') = lower(${hash}) and other.id <> ${row.id})`

// Runs the write that records `hash` on a request, built with the condition it
// is given. Two of them for one transaction would not see each other's row, so
// they take turns: the lock is held until the write is committed, and the next
// one reads after it.
export const writeExecutionRecord = async <W extends BatchItem<'pg'>>(
  hash: string,
  row: Pick<Stored, 'id' | 'multiSigAddress'>,
  write: (unrecorded: SQL) => W
): Promise<W['_']['result']> => {
  const db = getDb()
  const lock = db.execute(sql`select pg_advisory_xact_lock(hashtext(${hash.toLowerCase()}))`)
  const [, written] = await db.batch([lock, write(notRecordedElsewhere(hash, row))])
  return written as W['_']['result']
}

const onlyDeployedOn = async (chainId: number, wallet: Address): Promise<boolean> => {
  try {
    const elsewhere = await Promise.all(
      SERVER_CHAINS.filter((chain) => chain.id !== chainId).map((chain) => hasCode(chain.id, wallet))
    )
    return !elsewhere.includes(true)
  } catch {
    return false
  }
}

// The chain the execution being recorded was found on and how it went there, or
// null when `patch` is not a record of the caller's own execution of this
// request.
export const findOwnExecution = async (
  patch: unknown,
  row: Stored,
  account: string
): Promise<{ chainId: number; soleDeployment: boolean; execution: ExecutionResult } | null> => {
  const body = patch as Record<string, unknown> | null
  const stored = (row.request ?? {}) as Record<string, unknown>
  if (row.isExecuted || row.isCancelled || body == null || typeof body !== 'object') return null
  if (body.isExecuted !== true || Object.keys(body).some((key) => !RECORD_FIELDS.includes(key))) return null
  const next = (body.request ?? {}) as Record<string, unknown>
  const keepsRequest = Object.entries(next).every(
    ([key, value]) =>
      RESULT_FIELDS.includes(key) || (key === 'signatures' && value === '') || isDeepStrictEqual(value, stored[key])
  )
  const hash = next.executionTxHash
  if (!keepsRequest || typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return null
  if (await recordedElsewhere(hash, row)) return null

  const tagged = requestChainId(stored)
  const candidates = tagged != null ? [tagged] : SERVER_CHAINS.map((chain) => chain.id)
  const ran = await Promise.all(candidates.map((id) => ranOn(id, hash as Hex, row, account)))
  const found = ran.findIndex((result) => result != null)
  if (found < 0) return null
  const chainId = candidates[found]!
  const soleDeployment = await onlyDeployedOn(chainId, row.multiSigAddress.toLowerCase() as Address)
  return { chainId, soleDeployment, execution: ran[found]! }
}

// The record to store, with what the logs say in place of what the caller said.
export const withExecutionResult = (
  patch: Record<string, unknown>,
  { success, batchResults }: ExecutionResult
): Record<string, unknown> => {
  const request = { ...(patch.request as Record<string, unknown>) }
  delete request.batchResults
  if (batchResults != null) request.batchResults = batchResults
  return { ...patch, request, isSuccessful: success }
}
