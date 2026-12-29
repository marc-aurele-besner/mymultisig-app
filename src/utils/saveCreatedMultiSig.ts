import { MultiSig } from '../models/MultiSigs'

// How long a wallet's save may wait for its version() before falling back.
export const VERSION_READ_TIMEOUT_MS = 3_000

interface SaveCreatedMultiSigArgs {
  wallet: Omit<MultiSig, 'version'>
  // Set only when the creation event itself settles the version (legacy shape).
  eventVersion?: string
  // version() of the new wallet.
  readVersion: () => Promise<unknown>
  fallbackVersion: string
  // Lower-cased addresses already being saved this session.
  claimed: Set<string>
  save: (wallet: MultiSig) => Promise<unknown>
  add: (wallet: MultiSig) => void
  timeoutMs?: number
}

// Never rejects and never hangs: the fallback stands in for a failed or slow read.
const readWithFallback = async (read: () => Promise<unknown>, fallback: string, timeoutMs: number) => {
  let cancelTimeout: (() => void) | undefined
  try {
    const version = await Promise.race([
      read(),
      new Promise<undefined>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs)
        cancelTimeout = () => clearTimeout(timer)
      })
    ])
    return typeof version === 'string' && version !== '' ? version : fallback
  } catch (error) {
    console.warn('Could not read the new wallet version', error)
    return fallback
  } finally {
    cancelTimeout?.()
  }
}

// Saves a newly created wallet once, with the version its contract reports.
export const saveCreatedMultiSig = async ({
  wallet,
  eventVersion,
  readVersion,
  fallbackVersion,
  claimed,
  save,
  add,
  timeoutMs = VERSION_READ_TIMEOUT_MS
}: SaveCreatedMultiSigArgs) => {
  const key = wallet.address.toLowerCase()
  // Claimed before the first await, so a second call cannot slip in during the read.
  if (claimed.has(key)) return
  claimed.add(key)
  const version = eventVersion ?? (await readWithFallback(readVersion, fallbackVersion, timeoutMs))
  const saved: MultiSig = { ...wallet, version }
  await save(saved)
  add(saved)
}
