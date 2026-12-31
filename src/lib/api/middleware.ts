import { eq } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../db/neon'
import { multisigRequests, MultisigRequestRow } from '../db/schema'
import { getVerifiedAddress } from '../auth/siwe'
import { ApiKeyScope, readBearerToken, resolveApiKey } from '../auth/apiKey'
import { RequestAccess, resolveRequestAccess, UNVERIFIED_MESSAGE } from './requestAccess'

type Handler<T extends unknown[] = []> = (req: NextApiRequest, res: NextApiResponse, ...rest: T) => Promise<unknown> | unknown
type SessionHandler<T extends unknown[] = []> = (
  req: NextApiRequest,
  res: NextApiResponse,
  address: string,
  ...rest: T
) => Promise<unknown> | unknown

// Per-endpoint auth options.
//
// apiKeyScope: opt this endpoint in to `Authorization: Bearer mms_…` API
//   keys (AI agents, CLI, SDK) and name the scope a key needs. Endpoints that
//   don't set it stay SIWE-only — a Bearer token there is a 401, so a leaked
//   key can't reach integrations, email, admin or key management.
// wallet: the multisig address the call acts on, for keys restricted to a
//   wallet allowlist. withVerifiedAsOwner derives it from the request row.
export type AuthOptions = {
  apiKeyScope?: ApiKeyScope
  wallet?: (req: NextApiRequest) => string | null | undefined
}

export type Caller = {
  address: string
  via: 'siwe' | 'apikey'
  // SIWE sessions carry every scope.
  scopes: ApiKeyScope[] | 'all'
  walletAllowlist: string[]
}

type CallerResult = { ok: true; caller: Caller } | { ok: false; status: number; message: string }

// What an owner-only route knows about its caller. `readsSignatures`: a
// session, or a key with the `read` scope.
export type OwnerAccess = RequestAccess & { readsSignatures: boolean }

const NOT_VERIFIED = 'Wallet not verified: sign in with your wallet first'

// Who is calling: a Bearer API key (when present it always wins, and an
// invalid one is a hard 401 rather than a fall-back to the cookie), else the
// SIWE session cookie.
export const resolveCaller = async (req: NextApiRequest, options: AuthOptions = {}): Promise<CallerResult> => {
  const token = readBearerToken(req)
  if (token != null) {
    if (options.apiKeyScope == null)
      return { ok: false, status: 401, message: 'API keys are not accepted on this endpoint; sign in with your wallet' }
    const key = await resolveApiKey(token)
    if (key == null) return { ok: false, status: 401, message: 'Invalid, expired or revoked API key' }
    if (!key.scopes.includes(options.apiKeyScope))
      return { ok: false, status: 403, message: `API key is missing the '${options.apiKeyScope}' scope` }
    return {
      ok: true,
      caller: { address: key.address, via: 'apikey', scopes: key.scopes, walletAllowlist: key.walletAllowlist }
    }
  }
  const address = getVerifiedAddress(req)
  if (address == null) return { ok: false, status: 401, message: NOT_VERIFIED }
  return { ok: true, caller: { address, via: 'siwe', scopes: 'all', walletAllowlist: [] } }
}

// True when an allowlisted API key may act on `wallet`. SIWE callers and
// keys without an allowlist are unrestricted; a restricted key acting on an
// unknown wallet is refused.
export const callerMayActOn = (caller: Caller, wallet: string | null | undefined): boolean => {
  if (caller.via !== 'apikey' || caller.walletAllowlist.length === 0) return true
  return wallet != null && caller.walletAllowlist.includes(String(wallet).toLowerCase())
}

const WALLET_NOT_ALLOWED = 'This API key is not allowed to act on this wallet'

// Reject the request when the caller has no SIWE session cookie, then hand
// the verified address to the handler. Every dedicated write endpoint rides
// on this so the 401 message + status stay consistent. Extra trailing args
// are forwarded unchanged so routes like /api/.../[id] can keep carrying the
// captured id through the wrapper.
export const withSession = <T extends unknown[] = []>(
  handler: SessionHandler<T>,
  options: AuthOptions = {}
): Handler<T> => async (req, res, ...rest) => {
  const result = await resolveCaller(req, options)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  if (options.wallet && !callerMayActOn(result.caller, options.wallet(req)))
    return res.status(403).json({ message: WALLET_NOT_ALLOWED })
  return handler(req, res, result.caller.address, ...rest)
}

// Session + identity match: extract the address a payload claims to act as
// (from query, body, or wherever), reject when it is missing or doesn't equal
// the verified wallet. Used by every route that stores data per-owner.
export const withVerifiedAs = <T extends unknown[] = []>(
  extractClaimed: (req: NextApiRequest) => string | null | undefined,
  handler: (
    req: NextApiRequest,
    res: NextApiResponse,
    claimed: string,
    ...rest: T
  ) => Promise<unknown> | unknown,
  options: AuthOptions = {}
): Handler<T> => async (req, res, ...rest) => {
  const result = await resolveCaller(req, options)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  const claimed = extractClaimed(req)
  if (claimed == null || result.caller.address !== String(claimed).toLowerCase()) {
    return res.status(401).json({ message: 'Identity does not match the verified wallet' })
  }
  if (options.wallet && !callerMayActOn(result.caller, options.wallet(req)))
    return res.status(403).json({ message: WALLET_NOT_ALLOWED })
  return handler(req, res, claimed, ...rest)
}

// Session + owner-of-this-wallet: looks up the request row and asks the chain
// whether the verified wallet owns the wallet it acts on (see requestAccess.ts).
// Used by every mutation that affects the request's lifecycle
// (PATCH/DELETE/cancel/reset/cascade).
//
// 401: no session. 400: missing id. 404: row not found. 403: not an owner.
// 503: the chain could not be read, so nothing is allowed; retryable.
//
// `alsoAllow` lets one route accept a narrow write from a wallet that is not
// (or no longer) an owner, and says what it learnt from the chain. It is never
// asked when the answer is unknown.
export const withVerifiedAsOwner = <T extends unknown[] = []>(
  extractId: (req: NextApiRequest) => string | null,
  handler: (
    req: NextApiRequest,
    res: NextApiResponse,
    address: string,
    requestId: string,
    access: OwnerAccess,
    ...rest: T
  ) => Promise<unknown> | unknown,
  options: Omit<AuthOptions, 'wallet'> & {
    alsoAllow?: (
      req: NextApiRequest,
      row: MultisigRequestRow,
      address: string
    ) => Promise<Pick<RequestAccess, 'chainId' | 'soleDeployment' | 'execution'> | null>
  } = {}
): Handler<T> => async (req, res, ...rest) => {
  const result = await resolveCaller(req, options)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  const verified = result.caller.address
  const id = extractId(req)
  if (id == null) return res.status(400).json({ message: 'Missing request id' })
  const db = getDb()
  const rows = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  if (rows.length === 0) return res.status(404).json({ message: 'Data not found' })
  if (!callerMayActOn(result.caller, rows[0].multiSigAddress))
    return res.status(403).json({ message: WALLET_NOT_ALLOWED })
  let access = await resolveRequestAccess(rows[0], verified)
  if (access.verdict === 'unknown') return res.status(503).json({ message: UNVERIFIED_MESSAGE, retryable: true })
  if (access.verdict === 'not-owner') {
    const allowed = await options.alsoAllow?.(req, rows[0], verified)
    if (!allowed) return res.status(403).json({ message: 'Only an owner of this wallet can modify this request' })
    access = { ...access, ...allowed }
  }
  const readsSignatures = result.caller.scopes === 'all' || result.caller.scopes.includes('read')
  return handler(req, res, verified, id, { ...access, readsSignatures }, ...rest)
}

// Next.js usually pre-parses JSON bodies, but the legacy {action, data}
// envelope arrived as a string in some hot paths. Tolerate both shapes so
// new endpoints don't have to repeat the dance.
export const parseBody = <T = Record<string, unknown>>(req: NextApiRequest): T => {
  const body = req.body as unknown
  if (typeof body === 'string') return JSON.parse(body) as T
  if (body == null) return {} as T
  return body as T
}

// Path-captured id from /api/.../[id] routes. Returns null when missing or
// an array (Next.js widens repeated keys) so callers can decide their own
// 400 contract instead of throwing a 500.
export const parseIdParam = (req: NextApiRequest): string | null => {
  const id = req.query.id
  if (typeof id !== 'string') return null
  if (id.length === 0) return null
  return id
}

// Coerce req.query into a flat {string: string} map. Next.js types every
// value as `string | string[] | undefined`; most dedicated endpoints only
// care about single-value keys, so collapse the rest into empty strings.
export const parseQueryString = (req: NextApiRequest): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === 'string') out[key] = value
  }
  return out
}

export type { Handler, SessionHandler }
