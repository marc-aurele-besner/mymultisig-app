import { decodeFunctionData, encodeFunctionData, toFunctionSelector, type Abi, type AbiFunction } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import type { MultiSigTransactionRequest } from '../models/MultiSigs'
import { decodeSessionKeyGrant, type SessionKeyGrant } from './sessionKeys'

export type BatchSessionKeyGrant = {
  // Position of the call in the batch, from 0.
  index: number
  // What the step signs: its native value and calldata.
  value: string
  data: `0x${string}`
  grant: SessionKeyGrant
}

// Rows stored before the API checked the call can lack any of these fields.
const same = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase()

const BATCH_SELECTORS: string[] = (MyMultiSigExtended as Abi)
  .filter(
    (item): item is AbiFunction =>
      item.type === 'function' && (item.name === 'multiRequest' || item.name === 'multiRequestStrict')
  )
  .map((item) => toFunctionSelector(item))

type SignedCall = { to: string; data: string; operation?: string }

const callsItself = (wallet: string, call: SignedCall) =>
  same(call.to, wallet) && (call.operation == null || call.operation === '' || call.operation === '0')

// The batch a request signs, or null unless its calldata is exactly one
// canonically encoded multiRequest / multiRequestStrict the wallet CALLs on
// itself.
const signedBatch = (wallet: string, call: SignedCall) => {
  if (!callsItself(wallet, call)) return null
  try {
    const data = call.data.toLowerCase() as `0x${string}`
    const abi = MyMultiSigExtended as Abi
    const { functionName, args } = decodeFunctionData({ abi, data })
    if (functionName !== 'multiRequest' && functionName !== 'multiRequestStrict') return null
    if (encodeFunctionData({ abi, functionName, args }).toLowerCase() !== data) return null
    const [to, values, datas, gas] = args as [`0x${string}`[], bigint[], `0x${string}`[], bigint[]]
    if ([values, datas, gas].some((list) => list.length !== to.length)) return null
    return {
      atomic: functionName === 'multiRequestStrict',
      calls: to.map((target, i) => ({
        to: target,
        value: values[i]!.toString(),
        data: datas[i]!,
        txnGas: gas[i]!.toString()
      }))
    }
  } catch {
    return null
  }
}

// Whether the signed batch is all-or-nothing (multiRequestStrict) or carries on
// past a failed step (multiRequest); null when the calldata is neither. The
// stored strictBatch flag is not signed, so it is not read here.
export const signedBatchMode = ({
  multiSigAddress,
  request
}: Pick<MultiSigTransactionRequest, 'multiSigAddress' | 'request'>): 'atomic' | 'best-effort' | null => {
  const batch = signedBatch(multiSigAddress, request)
  return batch == null ? null : batch.atomic ? 'atomic' : 'best-effort'
}

type BatchRequest = Pick<MultiSigTransactionRequest, 'multiSigAddress' | 'request'>

// The steps of a batch request. They are read from the signed calldata:
// batchSteps is stored beside it and could describe something else. null when
// the calldata is not a readable batch.
export const signedBatchCalls = ({ multiSigAddress, request }: BatchRequest) =>
  signedBatch(multiSigAddress, request)?.calls ?? null

// Whether the wallet calls multiRequest or multiRequestStrict on itself with
// calldata that is no readable batch. The wallet may still run it, so nothing is
// known of its steps or of how each one went.
export const unreadableBatch = ({ multiSigAddress, request }: BatchRequest): boolean => {
  const data: unknown = request.data
  return (
    typeof data === 'string' &&
    BATCH_SELECTORS.includes(data.slice(0, 10).toLowerCase()) &&
    callsItself(multiSigAddress, request) &&
    signedBatch(multiSigAddress, request) == null
  )
}

// Compared by value: an amount is stored as typed ('01' signs as 1), and older
// rows may hold a number.
const sameAmount = (a: unknown, b: string) =>
  (typeof a === 'string' || typeof a === 'number') && /^\d+$/.test(String(a)) && BigInt(a) === BigInt(b)

// Whether a stored step list says something else than the signed calldata. A
// request that stores none says nothing.
export const batchStepsDiffer = (row: BatchRequest): boolean => {
  const stored: unknown = row.request.batchSteps
  if (stored == null) return false
  if (!Array.isArray(stored)) return true
  const calls = signedBatchCalls(row)
  if (calls == null) return stored.length > 0
  return (
    stored.length !== calls.length ||
    calls.some((call, i) => {
      const { to, value, data, txnGas } = (stored[i] ?? {}) as Record<string, unknown>
      return !(
        same(to, call.to) &&
        sameAmount(value, call.value) &&
        same(data, call.data) &&
        // A step stored without a gas limit says nothing about it.
        (txnGas == null || sameAmount(txnGas, call.txnGas))
      )
    })
  )
}

// What to say about a batch beside its steps: that the stored list says
// something else, that the signed batch is empty, or that it cannot be read.
// null when none of these.
export const batchStepsNotice = (row: BatchRequest): string | null => {
  const calls = signedBatchCalls(row)
  const empty = calls != null && calls.length === 0 ? 'The signed batch contains no steps.' : null
  const unreadable = 'cannot be read as a batch, so no steps are listed. Check the raw calldata.'
  if (!batchStepsDiffer(row)) return unreadableBatch(row) ? `The signed calldata ${unreadable}` : empty
  const detail =
    calls == null ? `That calldata ${unreadable}` : (empty ?? 'The steps shown here are read from the signed calldata.')
  return `The step list stored with this request does not match its signed calldata. ${detail}`
}

// The grants among the steps of a batch request.
export const decodeBatchSessionKeyGrants = (row: BatchRequest): BatchSessionKeyGrant[] =>
  (signedBatchCalls(row) ?? []).flatMap((call, index) => {
    const grant = decodeSessionKeyGrant(call)
    return grant == null ? [] : [{ index, value: call.value, data: call.data, grant }]
  })
