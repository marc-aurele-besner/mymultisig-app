import type { NextApiRequest } from 'next'

import type { MultiSigTransactionRequest, SignatureCheck } from '../../models/MultiSigs'
import { Caller, callerMayActOn, OwnerAccess, resolveCaller } from './middleware'
import { readBearerToken } from '../auth/apiKey'
import type { Verdict } from './requestAccess'
import { listOf } from './signatureArrays'

// Raw off-chain signatures are bearer credentials: anyone holding a
// threshold of them can submit the transaction on-chain, and on Extended
// wallets surplus or cancelled signatures can be replayed. The public request
// reads therefore serve them only to the wallet's own owners (SIWE session or
// an API key with the `read` scope), as the chain reports them (see
// requestAccess.ts). The answers to writes follow the same rule. Everyone else gets the request with `signatures: []`, an
// empty combined blob and `signaturesRedacted: true`; `ownerSigners` stays so
// the UI can still show who signed and how many. When the chain could not be
// read, `signaturesUnverified: true` says that trying again may help.

export type ReaderResult = { ok: true; caller: Caller | null } | { ok: false; status: number; message: string }

// Who is reading. No credentials at all is an anonymous reader, not an
// error. A Bearer key that fails to resolve is an error, so an agent with a
// broken key is told so instead of silently getting redacted data.
export const resolveReader = async (req: NextApiRequest): Promise<ReaderResult> => {
  const hasToken = readBearerToken(req) != null
  const result = await resolveCaller(req, { apiKeyScope: 'read' })
  if (result.ok) return { ok: true, caller: result.caller }
  if (hasToken) return result
  return { ok: true, caller: null }
}

// Whether `caller` may be told anything about this wallet's signatures at all:
// anonymous readers and API keys restricted to other wallets never, so no
// chain is read for them.
export const mayAskFor = (caller: Caller | null, multiSigAddress: string): caller is Caller =>
  caller != null && callerMayActOn(caller, multiSigAddress)

export const redactSignatures = (request: MultiSigTransactionRequest): MultiSigTransactionRequest => ({
  ...request,
  signatures: [],
  request: {
    ...request.request,
    signatures: '',
    // The app stores 0x here, but nothing makes another client do so.
    ...(request.request.userOpJson ? { userOpJson: { ...request.request.userOpJson, signature: '0x' as const } } : {})
  },
  signaturesRedacted: true
})

export const withSignatureAccess = (
  request: MultiSigTransactionRequest,
  verdict: Verdict,
  check?: SignatureCheck
): MultiSigTransactionRequest => {
  if (verdict === 'owner') return check == null ? request : { ...request, signatureCheck: check }
  const redacted = redactSignatures(request)
  return verdict === 'unknown' ? { ...redacted, signaturesUnverified: true } : redacted
}

// The request in the answer to a write. Being allowed to write is not being
// allowed to read: an API key also needs the `read` scope.
export const withWriterAccess = (
  request: MultiSigTransactionRequest,
  access: OwnerAccess
): MultiSigTransactionRequest => withSignatureAccess(request, access.readsSignatures ? access.verdict : 'not-owner')

type StoredSignatures = {
  signatures: string[]
  ownerSigners: string[]
  request: unknown
}

// A stored entry that is not a string is kept only as it is.
const sameEntry = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase())

const keepsPrefix = (stored: readonly string[], next: readonly unknown[]) =>
  stored.every((value, i) => sameEntry(next[i], value))

const SIGNATURES_CONFLICT =
  'Stored signatures can only be added to, or cleared by a reset. Reload the request as a signed-in owner and try again.'

// PATCH guard: `signatures` / `ownerSigners`, when sent, must keep every
// stored entry in place and only append, or be [] (a reset). Returns the
// 409 message, or null when the patch is acceptable.
export const checkSignaturesPatch = (existing: StoredSignatures, patch: Record<string, unknown>): string | null => {
  for (const field of ['signatures', 'ownerSigners'] as const) {
    const next = patch[field]
    if (next === undefined) continue
    if (!Array.isArray(next)) return `${field} must be an array`
    if (next.length > 0 && !keepsPrefix(listOf(existing[field]), next)) return SIGNATURES_CONFLICT
  }
  return null
}

const blobOf = (request: unknown): string => {
  const value = (request as { signatures?: unknown } | null | undefined)?.signatures
  return typeof value === 'string' ? value : ''
}

// The `request` JSON to store for a PATCH: the patch's fields over the stored
// ones, so a client can send only what it changes, and one holding an older copy
// does not drop a field recorded since (scheduledNonce). A patch without the
// combined signature blob (or with an empty one, from a redacted read) keeps the
// stored blob, unless the patch is a reset (`signatures: []`), which clears it.
export const keepSignatureBlob = (
  existing: StoredSignatures,
  patch: Record<string, unknown>
): Record<string, unknown> => {
  const stored = (existing.request ?? {}) as Record<string, unknown>
  const isReset = Array.isArray(patch.signatures) && patch.signatures.length === 0
  if (patch.request == null || typeof patch.request !== 'object')
    return isReset ? { ...stored, signatures: '' } : stored
  const changed = patch.request as Record<string, unknown>
  const next: Record<string, unknown> = { ...stored, ...changed }
  if (isReset) return { ...next, signatures: blobOf(changed) }
  if (blobOf(changed) === '' && blobOf(stored) !== '') return { ...next, signatures: blobOf(stored) }
  return next
}
