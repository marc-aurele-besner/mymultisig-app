// Rows stored before the API checked the call (src/lib/api/storedCall.ts) can
// lack fields of it. Readers show what is missing and never fill it in.
// For `to` and `data`, which are read as strings.
export const isMissing = (value: unknown): boolean => typeof value !== 'string' || value === ''

// An older row may hold the amount as a number, which signs and runs as is.
export const isMissingValue = (value: unknown): boolean => value == null || value === ''

// Whether a request, or one batch step, names its target, value and calldata.
export const isCallComplete = (call: unknown): boolean => {
  const { to, value, data } = (call ?? {}) as { to?: unknown; value?: unknown; data?: unknown }
  return !(isMissing(to) || isMissingValue(value) || isMissing(data))
}
