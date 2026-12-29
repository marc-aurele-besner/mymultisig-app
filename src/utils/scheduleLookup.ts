import { recoverAddress } from 'viem'

// Finds the nonce a request's timelock schedule is keyed on. A schedule is
// keyed by the transaction hash, which binds the nonce, and scheduling
// consumes that nonce: for an unpinned request the wallet's current nonce no
// longer leads to it. The chain's scheduledReadyAt is the only authority here.
// The nonce stored on the request (`recorded`) is a hint that is checked
// against it, never believed on its own.

// 'current': the request's signatures are for the wallet's current nonce, so
// it was signed after any schedule at an older one.
export type ScheduleBinding = 'request' | 'current' | 'unknown'

// `confirmed` is false for a schedule of a call identical to the request that
// nothing ties to the request itself. scheduleTransaction prunes the on-chain
// approvals it consumed, so a request approved only that way (or one whose
// signatures were wiped or are not readable) leaves no evidence once the
// nonce was not recorded.
export type FoundSchedule = { nonce: bigint; hash: `0x${string}`; readyAt: bigint; confirmed: boolean }

// Sentinel scheduledReadyAt writes after executeScheduled to block replays.
export const SCHEDULE_EXECUTED_SENTINEL = 2n ** 256n - 1n

export type ScheduleLookupInput = {
  pinned?: bigint
  recorded?: string
  currentNonce: bigint
  hashAt: (nonce: bigint) => `0x${string}`
  readyAt: (hashes: `0x${string}`[]) => Promise<bigint[]>
  // Whether the request's own signatures or approvals are for this hash.
  approves: (hash: `0x${string}`) => Promise<boolean>
  // How many consumed nonces to walk back; all of them when unset.
  depth?: bigint
}

const CHUNK = 100n

export const findSchedule = async ({
  pinned,
  recorded,
  currentNonce,
  hashAt,
  readyAt,
  approves,
  depth
}: ScheduleLookupInput): Promise<FoundSchedule | null> => {
  const read = async (nonces: bigint[]) => {
    const hashes = nonces.map(hashAt)
    const values = await readyAt(hashes)
    return nonces.map((nonce, i) => ({ nonce, hash: hashes[i]!, readyAt: values[i]! }))
  }

  if (pinned != null) {
    const [entry] = await read([pinned])
    return entry!.readyAt > 0n ? { ...entry!, confirmed: true } : null
  }

  if (recorded != null && /^\d+$/.test(recorded) && BigInt(recorded) < currentNonce) {
    const [entry] = await read([BigInt(recorded)])
    // Identical requests share a hash, so a leftover record could point at
    // another request's schedule. Reject it only on evidence: the signatures
    // are not for that hash and are for the current nonce. Signatures that
    // were wiped (cascade, reset) or cannot be recovered (contract owners)
    // prove nothing.
    if (entry!.readyAt > 0n && ((await approves(entry!.hash)) || !(await approves(hashAt(currentNonce))))) {
      return { ...entry!, confirmed: true }
    }
  }

  // Never recorded: scheduled outside this page, or the record was not saved.
  // Walk back from the newest consumed nonce for a hash the request itself
  // approves. Failing that, remember the newest identical schedule, a live one
  // before an executed one.
  let unconfirmed: FoundSchedule | null = null
  const floor = depth != null && depth < currentNonce ? currentNonce - depth : 0n
  for (let end = currentNonce; end > floor; end -= CHUNK) {
    const start = end - floor > CHUNK ? end - CHUNK : floor
    const nonces = Array.from({ length: Number(end - start) }, (_, i) => end - 1n - BigInt(i))
    for (const entry of await read(nonces)) {
      if (entry.readyAt === 0n) continue
      if (await approves(entry.hash)) return { ...entry, confirmed: true }
      const better =
        unconfirmed == null ||
        (unconfirmed.readyAt === SCHEDULE_EXECUTED_SENTINEL && entry.readyAt !== SCHEDULE_EXECUTED_SENTINEL)
      if (better) unconfirmed = { ...entry, confirmed: false }
    }
  }
  // Approved for the current nonce: signed after that schedule, so not its own.
  return unconfirmed != null && !(await approves(hashAt(currentNonce))) ? unconfirmed : null
}

// True when one of the request's off-chain signatures recovers to its stored
// signer over `hash`.
export const signaturesApprove = async (
  hash: `0x${string}`,
  signatures: readonly string[],
  signers: readonly string[]
): Promise<boolean> => {
  for (let i = 0; i < signatures.length; i++) {
    try {
      const signer = await recoverAddress({ hash, signature: signatures[i] as `0x${string}` })
      if (signer.toLowerCase() === signers[i]?.toLowerCase()) return true
    } catch {
      // Not an ECDSA signature (a contract owner's EIP-1271 bytes).
    }
  }
  return false
}
