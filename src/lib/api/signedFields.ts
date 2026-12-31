// The fields of `request` that stored signatures cover. Once a request holds a
// signature they are fixed until it is reset; everything else (the signature
// blob, scheduledNonce, the execution result) can still be written.
//
// - execTransaction signs to, value, data, txnGas (as `gas`), txnNonce (as
//   `nonce`, the wallet's own when unpinned), validUntil and operation (see
//   buildTransactionTypedData);
// - a UserOp signs userOpHash, the EntryPoint's hash of userOpJson without its
//   signature, and on-chain approvals name userOpSigningHash;
// - batchSteps describes `data`, and mode says which of the two is signed.
//
// Values are compared by meaning, so a different spelling is not a change.

import { isDeepStrictEqual } from 'node:util'

type Fields = Record<string, unknown>

const fieldsOf = (value: unknown): Fields =>
  value != null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {}

const isBlank = (value: unknown) => value == null || value === ''

// Addresses and bytes: letter case carries no meaning.
const hex = (value: unknown) => (typeof value === 'string' ? value.toLowerCase() : value)

const bytes = (value: unknown) => (isBlank(value) ? '0x' : hex(value))

// Decimal or 0x-prefixed, whatever the leading zeros. Anything else is kept as is.
const uint = (value: unknown, pattern: RegExp) =>
  (typeof value === 'string' || typeof value === 'number') && pattern.test(String(value)) ? BigInt(value) : value

const decimal = (value: unknown) => uint(value, /^\d+$/)

// Signing reads a missing amount as 0.
const amount = (value: unknown) => (isBlank(value) ? 0n : decimal(value))

const quantity = (value: unknown) => (isBlank(value) || value === '0x' ? 0n : uint(value, /^0x[0-9a-fA-F]+$/))

const batch = (value: unknown) => {
  if (isBlank(value)) return []
  if (!Array.isArray(value)) return value
  return value.map((step) => {
    const { to, value: sent, data, txnGas } = fieldsOf(step)
    return [hex(to), amount(sent), bytes(data), amount(txnGas)]
  })
}

const userOp = (value: unknown) => {
  if (isBlank(value)) return null
  const op = fieldsOf(value)
  return [
    hex(op.sender),
    quantity(op.nonce),
    bytes(op.initCode),
    bytes(op.callData),
    quantity(op.accountGasLimits),
    quantity(op.preVerificationGas),
    quantity(op.gasFees),
    bytes(op.paymasterAndData)
  ]
}

const optionalHex = (value: unknown) => (isBlank(value) ? null : hex(value))

const SIGNED_FIELDS: Record<string, (value: unknown) => unknown> = {
  to: hex,
  value: amount,
  data: bytes,
  txnGas: amount,
  // 0 is a pinned nonce, unlike a blank one.
  txnNonce: (value) => (isBlank(value) ? null : decimal(value)),
  // 0 means no expiry.
  validUntil: amount,
  // As signing reads it: anything but '1' is a CALL.
  operation: (value) => value === '1',
  batchSteps: batch,
  mode: (value) => (value === 'userop' ? 'userop' : 'standard'),
  userOpJson: userOp,
  userOpHash: optionalHex,
  userOpSigningHash: optionalHex
}

export const SIGNED_FIELD_NAMES = Object.keys(SIGNED_FIELDS)

// A signature is stored in the array, in the combined blob, or in both.
export const hasStoredSignatures = (row: { signatures?: string[] | null; request: unknown }): boolean => {
  const blob = fieldsOf(row.request).signatures
  return (row.signatures ?? []).length > 0 || (typeof blob === 'string' && blob !== '' && blob !== '0x')
}

// The first signed field `next` changes, or null.
export const changedSignedField = (stored: unknown, next: unknown): string | null => {
  const before = fieldsOf(stored)
  const after = fieldsOf(next)
  const changed = Object.entries(SIGNED_FIELDS).find(
    ([field, read]) => !isDeepStrictEqual(read(before[field]), read(after[field]))
  )
  return changed?.[0] ?? null
}

// `next` with the signed fields spelled as stored.
export const keepSignedFields = (stored: unknown, next: Fields): Fields => {
  const before = fieldsOf(stored)
  const kept = { ...next }
  for (const field of SIGNED_FIELD_NAMES) {
    if (field in before) kept[field] = before[field]
    else delete kept[field]
  }
  return kept
}

export const signedFieldMessage = (field: string) =>
  `request.${field} is covered by the stored signatures and cannot be changed. Reset the request first, then edit it.`
