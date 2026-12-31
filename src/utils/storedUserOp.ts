import { padHex } from 'viem'

import type { MultiSigTransactionRequest } from '../models/MultiSigs'
import { ZERO_BYTES32, encodeUserOpCallData, userOpFromJson, type PackedUserOp } from './userOp'

// A UserOp is approved and submitted as its stored userOpJson, while the page
// shows (to, value, data). The page only approves an op that is that call.
export type StoredUserOp =
  | { status: 'ok'; op: PackedUserOp }
  | { status: 'missing' }
  // Not this wallet's op, not the call shown, or not readable as an op.
  | { status: 'sender' | 'call' | 'unreadable' }

export const readStoredUserOp = ({
  multiSigAddress,
  request
}: Pick<MultiSigTransactionRequest, 'multiSigAddress' | 'request'>): StoredUserOp => {
  const json = request.userOpJson
  if (json == null) return { status: 'missing' }
  try {
    const stored = userOpFromJson(json)
    if (stored.sender.toLowerCase() !== multiSigAddress.toLowerCase()) return { status: 'sender' }
    // Older rows can lack a field; an absent value is not zero.
    if (String(request.value ?? '') === '' || !request.data) return { status: 'call' }
    const shown = encodeUserOpCallData({
      wallet: multiSigAddress,
      to: request.to as `0x${string}`,
      value: BigInt(request.value),
      data: request.data as `0x${string}`
    })
    if (stored.callData.toLowerCase() !== shown.toLowerCase()) return { status: 'call' }
    // userOpToJson trims leading zeros; the packed gas words are 32 bytes.
    const word = (hex: `0x${string}`) => padHex(hex === '0x' ? ZERO_BYTES32 : hex, { size: 32 })
    return {
      status: 'ok',
      op: { ...stored, accountGasLimits: word(stored.accountGasLimits), gasFees: word(stored.gasFees), signature: '0x' }
    }
  } catch {
    return { status: 'unreadable' }
  }
}
