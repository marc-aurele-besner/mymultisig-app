// What a stored request's call must look like to be hashed, signed and
// executed: the JSON in `multisig_requests.request`. POST checks every new
// request; PATCH checks the merged one only when it changes the call, so a row
// stored before these rules can still be signed, recorded and cancelled.

import { isDeepStrictEqual } from 'node:util'
import { isAddress } from 'viem'

const MAX_UINT96 = 2n ** 96n - 1n
const MAX_UINT256 = 2n ** 256n - 1n

// The fields of `request` these rules cover.
const CALL_FIELDS = ['to', 'value', 'data', 'txnGas', 'txnNonce', 'validUntil', 'batchSteps', 'userOpGas'] as const

const USER_OP_GAS_FIELDS = [
  'verificationGasLimit',
  'callGasLimit',
  'preVerificationGas',
  'maxFeePerGas',
  'maxPriorityFeePerGas'
] as const

type Fields = Record<string, unknown>

const isObject = (value: unknown): value is Fields =>
  value != null && typeof value === 'object' && !Array.isArray(value)

// Decimal only: that is what signing reads, and execution must read the same.
const isUint = (value: unknown, max = MAX_UINT256) =>
  typeof value === 'string' && /^\d+$/.test(value) && BigInt(value) <= max

// A mixed-case address must carry a valid checksum, or viem will not hash it.
const isTarget = (value: unknown) => typeof value === 'string' && isAddress(value)

const isBytes = (value: unknown) => typeof value === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(value)

const isBlank = (value: unknown) => value == null || value === ''

export const isPinnedNonce = (value: unknown) => isBlank(value) || isUint(value, MAX_UINT96)

const UINT = 'must be a uint256 as a decimal string'

const targetValueData = (call: Fields, path: string): string | null => {
  if (!isTarget(call.to)) return `${path}.to must be an address`
  if (!isUint(call.value)) return `${path}.value ${UINT}`
  if (!isBytes(call.data)) return `${path}.data must be 0x-prefixed hex of whole bytes`
  return null
}

// The first thing wrong with the call, naming its field, or null.
export const storedCallError = (request: unknown): string | null => {
  if (!isObject(request)) return 'request must be an object'
  const error = targetValueData(request, 'request')
  if (error != null) return error
  if (!isUint(request.txnGas)) return `request.txnGas ${UINT}`
  if (!isPinnedNonce(request.txnNonce)) return 'request.txnNonce must be a uint96 as a decimal string'
  if (!isBlank(request.validUntil) && !isUint(request.validUntil)) return `request.validUntil ${UINT}`

  const { userOpGas, batchSteps } = request
  if (userOpGas != null) {
    if (!isObject(userOpGas)) return 'request.userOpGas must be an object'
    const bad = USER_OP_GAS_FIELDS.find((field) => !isUint(userOpGas[field]))
    if (bad != null) return `request.userOpGas.${bad} ${UINT}`
  }
  if (batchSteps != null) {
    if (!Array.isArray(batchSteps)) return 'request.batchSteps must be an array'
    for (const [i, step] of batchSteps.entries()) {
      const path = `request.batchSteps[${i}]`
      if (!isObject(step)) return `${path} must be an object`
      const stepError = targetValueData(step, path)
      if (stepError != null) return stepError
      if (step.txnGas != null && !isUint(step.txnGas)) return `${path}.txnGas ${UINT}`
    }
  }
  return null
}

export const changesStoredCall = (stored: unknown, next: Fields): boolean => {
  const before = isObject(stored) ? stored : {}
  return CALL_FIELDS.some((field) => !isDeepStrictEqual(before[field], next[field]))
}
