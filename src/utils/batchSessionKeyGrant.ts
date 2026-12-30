import { decodeFunctionData, encodeFunctionData, type Abi } from 'viem'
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
  // The stored batch step at this position describes this very call.
  listed: boolean
}

// Rows stored before the API checked the call can lack any of these fields.
const same = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase()

// The calls a batch request signs, or null unless its calldata is exactly one
// canonically encoded multiRequest / multiRequestStrict the wallet CALLs on
// itself.
const signedCalls = (wallet: string, call: { to: string; data: string; operation?: string }) => {
  if (!same(call.to, wallet)) return null
  if (call.operation != null && call.operation !== '' && call.operation !== '0') return null
  try {
    const data = call.data.toLowerCase() as `0x${string}`
    const abi = MyMultiSigExtended as Abi
    const { functionName, args } = decodeFunctionData({ abi, data })
    if (functionName !== 'multiRequest' && functionName !== 'multiRequestStrict') return null
    if (encodeFunctionData({ abi, functionName, args }).toLowerCase() !== data) return null
    const [to, values, datas, gas] = args as [`0x${string}`[], bigint[], `0x${string}`[], bigint[]]
    if ([values, datas, gas].some((list) => list.length !== to.length)) return null
    return to.map((target, i) => ({ to: target, value: values[i]!.toString(), data: datas[i]! }))
  } catch {
    return null
  }
}

// The grants among the steps of a batch request. They are read from the signed
// calldata: batchSteps is stored beside it and could describe something else.
export const decodeBatchSessionKeyGrants = ({
  multiSigAddress,
  request
}: Pick<MultiSigTransactionRequest, 'multiSigAddress' | 'request'>): BatchSessionKeyGrant[] =>
  (signedCalls(multiSigAddress, request) ?? []).flatMap((call, index) => {
    const grant = decodeSessionKeyGrant(call)
    if (grant == null) return []
    const step = request.batchSteps?.[index]
    const listed = step != null && same(step.to, call.to) && step.value === call.value && same(step.data, call.data)
    return [{ index, value: call.value, data: call.data, grant, listed }]
  })
