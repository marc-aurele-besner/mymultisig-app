import type { MultiSigTransactionRequest } from '../models/MultiSigs'
import { decodeSessionKeyGrant, type SessionKeyGrant } from './sessionKeys'
import { readStoredUserOp } from './storedUserOp'

// A UserOp is submitted from its stored userOpJson, not from (to, value, data):
// a grant is only claimed when this wallet's stored op is that call. The caller
// also checks the signing hash, which only the chain can derive.
export const decodeUserOpSessionKeyGrant = (
  request: Pick<MultiSigTransactionRequest, 'multiSigAddress' | 'request'>
): SessionKeyGrant | null =>
  readStoredUserOp(request).status === 'ok'
    ? decodeSessionKeyGrant({ to: request.request.to, data: request.request.data })
    : null
