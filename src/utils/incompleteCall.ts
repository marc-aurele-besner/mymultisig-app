// Rows stored before the API checked the call (src/lib/api/storedCall.ts) can
// lack fields of it. Readers show what is missing and never fill it in.
export const isMissing = (value: unknown): boolean => typeof value !== 'string' || value === ''

// Whether a request, or one batch step, names its target, value and calldata.
export const isCallComplete = (call: unknown): boolean => {
  const { to, value, data } = (call ?? {}) as { to?: unknown; value?: unknown; data?: unknown }
  return ![to, value, data].some(isMissing)
}
