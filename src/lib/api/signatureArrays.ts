// The `signatures` and `ownerSigners` arrays of a request: what a client may
// send to be stored, and how a stored value is read. Rows stored before the
// check can hold anything.

import { isAddress } from 'viem'

// No wallet needs this many.
export const MAX_STORED_SIGNATURES = 100

// A stored value that is not an array holds nothing.
export const listOf = <T = string>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

// Whole bytes. A contract owner's signature (EIP-1271) has no fixed length, and
// can be empty ('0x').
const isSignature = (value: unknown) => typeof value === 'string' && /^0x(?:[0-9a-fA-F]{2})*$/.test(value)

// In one case, or mixed with the right checksum.
export const isSignerAddress = (value: unknown): value is `0x${string}` => {
  if (typeof value !== 'string' || !isAddress(value, { strict: false })) return false
  const digits = value.slice(2)
  return digits === digits.toLowerCase() || digits === digits.toUpperCase() || isAddress(value)
}

const FIELDS = [
  ['signatures', isSignature, 'a hex string of whole bytes'],
  ['ownerSigners', isSignerAddress, 'an address with a valid checksum']
] as const

// The 400 message for what `sent` would store, or null. An absent field is not
// judged, nor is an entry sent back as it is `stored` at the same place.
export const signatureArraysError = (
  sent: Record<string, unknown>,
  stored: { signatures?: unknown; ownerSigners?: unknown } = {}
): string | null => {
  for (const [field, valid, expected] of FIELDS) {
    const next = sent[field]
    if (next === undefined) continue
    if (!Array.isArray(next)) return `${field} must be an array`
    const before = listOf<unknown>(stored[field])
    if (next.length > Math.max(MAX_STORED_SIGNATURES, before.length))
      return `${field} holds at most ${MAX_STORED_SIGNATURES} entries`
    const bad = next.findIndex((entry, i) => !(i < before.length && entry === before[i]) && !valid(entry))
    if (bad >= 0) return `${field}[${bad}] must be ${expected}`
  }
  return null
}
