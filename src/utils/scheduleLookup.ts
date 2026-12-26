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

export type FoundSchedule = { nonce: bigint; hash: `0x${string}`; readyAt: bigint }

export type ScheduleLookupInput = {
  pinned?: bigint
  recorded?: string
  currentNonce: bigint
  hashAt: (nonce: bigint) => `0x${string}`
  readyAt: (hashes: `0x${string}`[]) => Promise<bigint[]>
  // Whether the request's own signatures or approvals are for this hash.
  approves: (hash: `0x${string}`) => Promise<boolean>
}

const CHUNK = 100n

export const findSchedule = async ({
  pinned,
  recorded,
  currentNonce,
  hashAt,
  readyAt,
  approves
}: ScheduleLookupInput): Promise<FoundSchedule | null> => {
  const read = async (nonces: bigint[]) => {
    const hashes = nonces.map(hashAt)
    const values = await readyAt(hashes)
    return nonces.map((nonce, i) => ({ nonce, hash: hashes[i]!, readyAt: values[i]! }))
  }

  if (pinned != null) {
    const [entry] = await read([pinned])
    return entry!.readyAt > 0n ? entry! : null
  }

  if (recorded != null && /^\d+$/.test(recorded) && BigInt(recorded) < currentNonce) {
    const [entry] = await read([BigInt(recorded)])
    // Identical requests share a hash, so a leftover record could point at
    // another request's schedule. Reject it only on evidence: the signatures
    // are not for that hash and are for the current nonce. Signatures that
    // were wiped (cascade, reset) or cannot be recovered (contract owners)
    // prove nothing.
    if (entry!.readyAt > 0n && ((await approves(entry!.hash)) || !(await approves(hashAt(currentNonce))))) {
      return entry!
    }
  }

  // Never recorded: scheduled outside this page, or the record was not saved.
  // Walk back from the newest consumed nonce, keeping only a hash the request
  // itself approves.
  for (let end = currentNonce; end > 0n; end -= CHUNK) {
    const start = end > CHUNK ? end - CHUNK : 0n
    const nonces = Array.from({ length: Number(end - start) }, (_, i) => end - 1n - BigInt(i))
    for (const entry of await read(nonces)) {
      if (entry.readyAt > 0n && (await approves(entry.hash))) return entry
    }
  }
  return null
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
