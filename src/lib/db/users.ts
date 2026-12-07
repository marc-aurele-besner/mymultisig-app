import { eq, sql } from 'drizzle-orm'

import { getDb } from './neon'
import { requestSignatures, users } from './schema'

// Helpers for the users table: one row per wallet that connected to the app,
// keyed by the lowercased address. Writers elsewhere link their rows to a
// user through these helpers. Every helper is best-effort: a failure is
// logged and swallowed (or returns null) so user bookkeeping never blocks
// the sign-in, wallet or request write it rides along with.

// Called on every successful SIWE sign-in: creates the user on first
// connect, otherwise bumps last_seen_at and the sign-in counter.
export const recordUserSignIn = async (address: string): Promise<string | null> => {
  try {
    const rows = await getDb()
      .insert(users)
      .values({ address: address.toLowerCase(), signInCount: 1 })
      .onConflictDoUpdate({
        target: users.address,
        set: { lastSeenAt: sql`NOW()`, signInCount: sql`${users.signInCount} + 1` }
      })
      .returning({ id: users.id })
    return rows[0]?.id ?? null
  } catch (e) {
    console.error('recordUserSignIn failed', (e as Error).message)
    return null
  }
}

// The user id for an address, creating the row when it is missing (callers
// authenticated by an API key, or sessions that predate the users table).
// Does not count as a sign-in.
export const ensureUserId = async (address: string): Promise<string | null> => {
  try {
    const rows = await getDb()
      .insert(users)
      .values({ address: address.toLowerCase() })
      .onConflictDoUpdate({ target: users.address, set: { lastSeenAt: sql`NOW()` } })
      .returning({ id: users.id })
    return rows[0]?.id ?? null
  } catch (e) {
    console.error('ensureUserId failed', (e as Error).message)
    return null
  }
}

// Links a user to a request they signed. Idempotent per (request, user).
export const recordRequestSignature = async (requestId: string, userId: string): Promise<void> => {
  try {
    await getDb()
      .insert(requestSignatures)
      .values({ requestId, userId })
      .onConflictDoNothing({ target: [requestSignatures.requestId, requestSignatures.userId] })
  } catch (e) {
    console.error('recordRequestSignature failed', (e as Error).message)
  }
}

// A signature reset invalidates every collected signature on the request.
export const clearRequestSignatures = async (requestId: string): Promise<void> => {
  try {
    await getDb().delete(requestSignatures).where(eq(requestSignatures.requestId, requestId))
  } catch (e) {
    console.error('clearRequestSignatures failed', (e as Error).message)
  }
}
