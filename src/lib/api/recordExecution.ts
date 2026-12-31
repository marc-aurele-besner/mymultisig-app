// An execution can remove its own sender from the wallet, and the record of it
// arrives afterwards. So the account that sent the transaction that ran a
// request may record that, and nothing else, without being an owner.
//
// Matching the call is not enough, since whoever creates a request chooses its
// content: the transaction must also be no older than the request, and not
// already recorded on another one.

import { isDeepStrictEqual } from 'node:util'
import { and, ne, sql } from 'drizzle-orm'
import { decodeFunctionData, type Abi, type Address, type Hex } from 'viem'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { transactionValidUntil, type ExecTransactionArgs } from '@mymultisig/protocol'
import { SERVER_CHAINS, serverClient } from '../chain/rpc'
import { hasCode, withDeadline } from '../chain/walletChain'
import { getDb } from '../db/neon'
import { multisigRequests } from '../db/schema'
import { requestChainId, signedOnChain, type RequestChainFields } from './requestAccess'

const abi = [...(MyMultiSig as Abi), ...(MyMultiSigExtended as Abi)]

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

// Whether `hash` is a successful call by `account` that ran this request on
// this chain. A chain that does not know the transaction answers false.
const ranOn = async (chainId: number, hash: Hex, row: Stored, account: string): Promise<boolean> => {
  const stored = (row.request ?? {}) as Record<string, unknown>
  const tagged = requestChainId(stored) != null
  try {
    const client = serverClient(chainId)
    const [transaction, receipt] = await withDeadline(
      Promise.all([client.getTransaction({ hash }), client.getTransactionReceipt({ hash })])
    )
    if (receipt.status !== 'success' || lower(transaction.from) !== lower(account)) return false
    if (lower(transaction.to) !== lower(row.multiSigAddress)) return false
    if (row.createdAt != null) {
      const block = await withDeadline(client.getBlock({ blockNumber: receipt.blockNumber }))
      if (Number(block.timestamp) * 1000 < row.createdAt.getTime() - CLOCK_TOLERANCE_MS) return false
    }
    const { functionName, args = [] } = decodeFunctionData({ abi, data: transaction.input })
    const [to, value, data, txnGas, txnNonce, validUntil] = args as [string, bigint, string, bigint, bigint, bigint]
    if (lower(to) !== lower(stored.to) || value !== BigInt(String(stored.value)) || lower(data) !== lower(stored.data))
      return false
    if (functionName === 'execTransaction') {
      // The very signatures stored on this request. Without a recorded chain
      // they are also what ties the transaction to it, so there must be some.
      const blob = String(stored.signatures || '0x')
      return (tagged || blob !== '0x') && lower(args[args.length - 1]) === lower(blob)
    }
    if (functionName !== 'executeScheduled') return false
    // A scheduled call carries no signatures: every field it has must match.
    const nonce = stored.txnNonce || row.txnNonce || stored.scheduledNonce
    return (
      nonce != null &&
      txnNonce === BigInt(String(nonce)) &&
      txnGas === BigInt(String(stored.txnGas || 0)) &&
      validUntil === transactionValidUntil(stored as unknown as ExecTransactionArgs) &&
      (tagged || (await withDeadline(signedOnChain(chainId, row))))
    )
  } catch {
    return false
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

// The chain the execution being recorded was found on, or null when `patch` is
// not a record of the caller's own execution of this request.
export const findOwnExecution = async (
  patch: unknown,
  row: Stored,
  account: string
): Promise<{ chainId: number; soleDeployment: boolean } | null> => {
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
  const chainId = candidates.find((_, i) => ran[i])
  if (chainId == null) return null
  return { chainId, soleDeployment: await onlyDeployedOn(chainId, row.multiSigAddress.toLowerCase() as Address) }
}
