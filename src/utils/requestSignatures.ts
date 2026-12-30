import type { MultiSigTransactionRequest, SignatureCheck } from '../models/MultiSigs'

// The request reads only return raw signatures to the wallet's signed-in
// owners (src/lib/api/signatureAccess.ts). For everyone else `signatures`
// is [] and `signaturesRedacted` is set, while `ownerSigners` still lists
// every signer, so counts read from it.
export const signatureCount = (
  request: Pick<MultiSigTransactionRequest, 'signatures' | 'ownerSigners' | 'signaturesRedacted'>
) => (request.signaturesRedacted === true ? (request.ownerSigners ?? []).length : request.signatures.length)

type Checked = Pick<MultiSigTransactionRequest, 'request' | 'ownerSigners' | 'signatureCheck' | 'signaturesUnverified'>

// What the server said about the stored signatures (lib/api/signatureCheck.ts).
// When it could not even read who owns the wallet, it could not check them
// either. A confirmed timelock schedule comes first: callers drop this then.
export const signatureCheckOf = (request: Checked): SignatureCheck | undefined => {
  if (request.signatureCheck != null) return request.signatureCheck
  const unread = request.signaturesUnverified === true && request.request?.mode !== 'userop'
  return unread && (request.ownerSigners ?? []).length > 0 ? { status: 'unknown' } : undefined
}

// The chain refuses the request as it stands: it is not ready, whatever it holds.
export const isOutdated = (check: SignatureCheck | undefined): boolean =>
  check?.status === 'stale' || check?.status === 'spent'

// Signatures stored with no signer beside them, which only a malformed write
// leaves. A redacted read has no signatures to compare.
export const unpairedSignatures = (request: Parameters<typeof signatureCount>[0]) =>
  request.signaturesRedacted === true ? 0 : Math.max(request.signatures.length - (request.ownerSigners ?? []).length, 0)

// signatureCount() without the signatures the wallet no longer accepts.
export const validSignatureCount = (
  request: Parameters<typeof signatureCount>[0],
  check: SignatureCheck | undefined
) => {
  if (check?.status === 'spent') return 0
  if (check?.status !== 'stale') return signatureCount(request)
  return signatureCount(request) - check.staleSigners.length - unpairedSignatures(request)
}

const CHECK_LABELS: Record<SignatureCheck['status'], string> = {
  stale: 'Needs signing again',
  spent: 'Nonce already used — cannot run',
  unknown: 'Could not tell if signatures still verify'
}

export const signatureCheckLabel = (check: SignatureCheck): string => CHECK_LABELS[check.status]

export const REDACTED_SIGNATURES_MESSAGE =
  'The collected signatures are only shared with signed-in owners. Sign in with an owner wallet and reload the request first.'
