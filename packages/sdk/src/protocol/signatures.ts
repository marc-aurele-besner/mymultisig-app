import { encodeAbiParameters } from 'viem'

import { isModernWallet } from './versions'

// Pre-0.5.0 wallets consume signatures as flat 65-byte r||s||v chunks
// concatenated in signing order. 0.5.0 wallets consume an ABI-encoded
// (address owner, bytes sig)[] instead — the owner is explicit per entry, and
// `sig` may be a 65-byte ECDSA signature (EOA owner) or an EIP-1271 blob the
// wallet staticcalls the owner contract with (nested-wallet owner).
//
// Ordering rule (mymultisig-contract#346): the 0.5.0+ blob MUST list its votes
// strictly ascending by owner address, compared as numbers (never as strings:
// addresses arrive in mixed checksum case). A duplicate owner or a misordered
// pair makes the wallet's whole signature check fail. combineSignatures is the
// only place that builds the blob, so it does the sorting; callers keep their
// parallel ownerSigners/signatures arrays in collection order.

const OWNER_SIG_TUPLE = [
  {
    type: 'tuple[]',
    components: [
      { name: 'owner', type: 'address' },
      { name: 'sig', type: 'bytes' }
    ]
  }
] as const

// Legacy (pre-0.5.0) wallets: flat chunks in the order given, untouched.
// Modern wallets: votes are paired with their owner, de-duplicated by owner
// (case-insensitive; the first entry wins, later ones are dropped so the blob
// never holds a duplicate) and sorted strictly ascending by BigInt(owner).
// Throws when ownerSigners and signatures differ in length on the modern path.
export const combineSignatures = (
  walletVersion: string | undefined,
  ownerSigners: string[],
  signatures: string[]
): `0x${string}` => {
  if (signatures.length === 0) return '0x'
  if (!isModernWallet(walletVersion))
    return signatures.reduce((blob, sig) => blob + sig.replace(/^0x/, ''), '0x') as `0x${string}`
  if (ownerSigners.length !== signatures.length)
    throw new Error(
      `combineSignatures: ${ownerSigners.length} owners for ${signatures.length} signatures; each signature needs its owner`
    )
  const seen = new Set<string>()
  const votes = signatures
    .map((sig, i) => ({ owner: ownerSigners[i] as `0x${string}`, sig: sig as `0x${string}` }))
    .filter(({ owner }) => {
      const key = owner.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => {
      const x = BigInt(a.owner)
      const y = BigInt(b.owner)
      return x < y ? -1 : x > y ? 1 : 0
    })
  return encodeAbiParameters(OWNER_SIG_TUPLE, [votes])
}
