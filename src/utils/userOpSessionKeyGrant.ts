import type { MultiSigTransactionRequest } from '../models/MultiSigs'
import { decodeSessionKeyGrant, type SessionKeyGrant } from './sessionKeys'
import { encodeUserOpCallData } from './userOp'

// A UserOp is submitted from its stored userOpJson, not from (to, value, data):
// a grant is only claimed when the two describe the same call.
export const decodeUserOpSessionKeyGrant = ({
  multiSigAddress,
  request
}: Pick<MultiSigTransactionRequest, 'multiSigAddress' | 'request'>): SessionKeyGrant | null => {
  const grant = decodeSessionKeyGrant({ to: request.to, data: request.data })
  const stored = request.userOpJson?.callData
  if (grant == null || stored == null) return grant
  try {
    const expected = encodeUserOpCallData({
      wallet: multiSigAddress,
      to: request.to as `0x${string}`,
      value: BigInt(request.value),
      data: request.data as `0x${string}`
    })
    return stored.toLowerCase() === expected.toLowerCase() ? grant : null
  } catch {
    return null
  }
}
