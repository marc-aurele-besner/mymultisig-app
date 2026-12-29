// An execution can remove its own sender from the wallet, and the record of it
// arrives afterwards. So the account that sent the transaction that ran a
// request may record that, and nothing else, without being an owner.

import { isDeepStrictEqual } from 'node:util'
import { decodeFunctionData, type Abi, type Hex } from 'viem'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { serverClient } from '../chain/rpc'
import { withDeadline } from '../chain/walletChain'
import { requestChainId } from './requestAccess'

const abi = [...(MyMultiSig as Abi), ...(MyMultiSigExtended as Abi)]

const RECORD_FIELDS = ['request', 'dateExecuted', 'isExecuted', 'isSuccessful']
// The only parts of `request` an execution adds.
const RESULT_FIELDS = ['executionTxHash', 'batchResults']

type Stored = {
  multiSigAddress: string
  request: unknown
  isExecuted: boolean
  isCancelled: boolean
}

export const isOwnExecutionRecord = async (patch: unknown, row: Stored, account: string): Promise<boolean> => {
  const body = patch as Record<string, unknown> | null
  const stored = (row.request ?? {}) as Record<string, unknown>
  const chainId = requestChainId(stored)
  if (chainId == null || row.isExecuted || row.isCancelled || body == null || typeof body !== 'object') return false
  if (body.isExecuted !== true || Object.keys(body).some((key) => !RECORD_FIELDS.includes(key))) return false
  const next = (body.request ?? {}) as Record<string, unknown>
  const keepsRequest = Object.entries(next).every(
    ([key, value]) =>
      RESULT_FIELDS.includes(key) || (key === 'signatures' && value === '') || isDeepStrictEqual(value, stored[key])
  )
  const hash = next.executionTxHash
  if (!keepsRequest || typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return false
  try {
    const client = serverClient(chainId)
    const [transaction, receipt] = await withDeadline(
      Promise.all([
        client.getTransaction({ hash: hash as Hex }),
        client.getTransactionReceipt({ hash: hash as Hex })
      ])
    )
    const lower = (value: unknown) => String(value).toLowerCase()
    if (receipt.status !== 'success' || lower(transaction.from) !== lower(account)) return false
    if (lower(transaction.to) !== lower(row.multiSigAddress)) return false
    const { functionName, args = [] } = decodeFunctionData({ abi, data: transaction.input })
    // The call and the very signatures stored on this request.
    const [to, value, data] = args as [string, bigint, string]
    return (
      functionName === 'execTransaction' &&
      lower(to) === lower(stored.to) &&
      value === BigInt(String(stored.value)) &&
      lower(data) === lower(stored.data) &&
      lower(args[args.length - 1]) === lower(stored.signatures)
    )
  } catch {
    return false
  }
}
