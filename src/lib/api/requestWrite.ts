// What PATCH writes, and what has to be unchanged when it does. A PATCH is
// judged against the row as it was read, and another request can write the row
// before it is saved.

import { sql, type SQL } from 'drizzle-orm'
import { isDeepStrictEqual } from 'node:util'

import { multisigRequests, type MultisigRequestRow } from '../db/schema'
import { SIGNED_FIELD_NAMES } from './signedFields'

type Fields = Record<string, unknown>

// The txn_nonce column for a stored request. A blank request.txnNonce is
// unpinned, as signing reads it, and the column is then NULL.
export const txnNonceColumn = (request: unknown): string | null => {
  const nonce = (request as Fields | null | undefined)?.txnNonce
  return typeof nonce === 'string' && nonce !== '' ? nonce : null
}

// The keys of `next` to merge into the stored request, so that a key this patch
// leaves alone keeps what it holds by then. The combined signature blob goes
// with the `signatures` array: a patch without one never writes it.
export const requestChanges = (stored: unknown, next: Fields, writesSignatures: boolean): Fields => {
  const before = (stored ?? {}) as Fields
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) =>
        value !== undefined && !isDeepStrictEqual(before[key], value) && (writesSignatures || key !== 'signatures')
    )
  )
}

export const mergeIntoRequest = (changes: Fields): SQL =>
  sql`${multisigRequests.request} || ${JSON.stringify(changes)}::jsonb`

// The signatures, and what they cover, are still those of the row as read.
export const signaturesUnchanged = (read: Pick<MultisigRequestRow, 'signatures' | 'ownerSigners' | 'request'>): SQL => {
  const request = read.request as Fields
  const fields = [...SIGNED_FIELD_NAMES, 'signatures'].map((key) =>
    key in request
      ? sql`${multisigRequests.request}->${key}::text = ${JSON.stringify(request[key])}::jsonb`
      : sql`${multisigRequests.request}->${key}::text is null`
  )
  return sql.join(
    [
      sql`${multisigRequests.signatures} = ${JSON.stringify(read.signatures)}::jsonb`,
      sql`${multisigRequests.ownerSigners} = ${JSON.stringify(read.ownerSigners)}::jsonb`,
      ...fields
    ],
    sql` and `
  )
}
