// Whether an account owns the wallet a request acts on, decided from the chain.
//
// A request created with `request.chainId` is checked on that chain. Older rows
// (and clients that do not send it) carry none:
//   - if a stored ECDSA signature recovers to an owner on exactly one chain,
//     that is the request's chain (the EIP-712 domain binds chain and wallet);
//   - otherwise the account must own the wallet on every supported chain where
//     the address has code.
// Nothing here trusts a stored owner list or the request's ownerSigners.

import { isAddress, recoverTypedDataAddress, type Address } from 'viem'

import { buildTransactionTypedData } from '@mymultisig/protocol'
import { isServerChainId, SERVER_CHAINS } from '../chain/rpc'
import type { ExecutionResult } from './executionResult'
import { filterOwners, hasCode, isOwnerOnChain, readWalletFields } from '../chain/walletChain'

// 'unknown': an RPC did not answer and the answer depends on it.
export type Verdict = 'owner' | 'not-owner' | 'unknown'

export type RequestChainFields = {
  multiSigAddress: string
  request: unknown
  signatures?: string[] | null
  txnNonce?: string | null
}

export type RequestAccess = {
  verdict: Verdict
  // The chain the request belongs to, when it is known.
  chainId: number | null
  // The request was seen to execute on chainId and no other supported chain has
  // the wallet, so its rows without a chain can only belong there.
  soleDeployment?: boolean
  // What the logs say about the execution a non-owner is allowed to record.
  execution?: ExecutionResult
}

export const UNVERIFIED_MESSAGE =
  'Could not check on chain who owns this wallet. Nothing was granted or changed; try again in a moment.'

export const requestChainId = (request: unknown): number | null => {
  const chainId = (request as { chainId?: unknown } | null | undefined)?.chainId
  return isServerChainId(chainId) ? chainId : null
}

export const ownerOn = async (chainId: number, wallet: Address, account: string): Promise<Verdict> => {
  try {
    return (await isOwnerOnChain(chainId, wallet, account)) ? 'owner' : 'not-owner'
  } catch {
    return 'unknown'
  }
}

// `ownsNowhere`: every chain answered, and none lists the account.
const checkEverywhere = async (
  wallet: Address,
  account: string
): Promise<{ verdict: Verdict; ownsNowhere: boolean }> => {
  let unknown = false
  const answers = await Promise.all(
    SERVER_CHAINS.map(async ({ id }) => {
      try {
        if (!(await hasCode(id, wallet))) return null
        return await isOwnerOnChain(id, wallet, account)
      } catch {
        unknown = true
        return null
      }
    })
  )
  const ownsNowhere = !unknown && !answers.includes(true)
  // One "no" settles it, whatever the unanswered chains would say.
  if (answers.includes(false)) return { verdict: 'not-owner', ownsNowhere }
  if (unknown) return { verdict: 'unknown', ownsNowhere }
  return { verdict: answers.includes(true) ? 'owner' : 'not-owner', ownsNowhere }
}

// Not cached as a whole: each chain's answer already is, and caching one built
// from those would make it outlive them.
export const ownerEverywhere = async (wallet: Address, account: string): Promise<Verdict> =>
  (await checkEverywhere(wallet, account)).verdict

export const ECDSA_SIGNATURE = /^0x[0-9a-fA-F]{130}$/
const MAX_SIGNATURES = 10
// An unpinned request was signed at the wallet's nonce of the time, which is
// not stored: look this far back from the current one.
const NONCE_LOOKBACK = 32

export type StoredArgs = {
  to: `0x${string}`
  value: string
  data: `0x${string}`
  txnGas: string
  signatures: string
  txnNonce?: string
  scheduledNonce?: string
  validUntil?: string
  operation?: string
  mode?: string
}

const DIGITS = /^\d+$/

export const candidateNonces = (row: RequestChainFields, args: StoredArgs, current: bigint): bigint[] => {
  const pinned = row.txnNonce || args.txnNonce
  if (pinned && DIGITS.test(pinned)) return [BigInt(pinned)]
  const nonces = new Set<bigint>()
  for (let back = 0n; back <= BigInt(NONCE_LOOKBACK) && back <= current; back++) nonces.add(current - back)
  if (args.scheduledNonce && DIGITS.test(args.scheduledNonce)) nonces.add(BigInt(args.scheduledNonce))
  return Array.from(nonces)
}

const signedOn = async (
  chainId: number,
  wallet: Address,
  row: RequestChainFields,
  signatures: `0x${string}`[]
): Promise<boolean> => {
  if (!(await hasCode(chainId, wallet))) return false
  const fields = await readWalletFields(chainId, wallet, ['name', 'version', 'nonce', 'allowOnlyOwnerRequest'])
  if (fields.name == null || fields.version == null || fields.nonce == null) return false
  const args = row.request as StoredArgs
  const signers = new Set<string>()
  for (const nonce of candidateNonces(row, args, BigInt(fields.nonce))) {
    for (const signature of signatures) {
      try {
        const typedData = buildTransactionTypedData({
          domain: { name: fields.name, version: fields.version, chainId, verifyingContract: wallet },
          args,
          nonce,
          walletVersion: fields.version,
          isExtended: fields.allowOnlyOwnerRequest != null
        })
        signers.add(await recoverTypedDataAddress({ ...typedData, signature } as any))
      } catch {
        // A stored value that is not a signature of this shape matches nothing.
      }
    }
  }
  return (await filterOwners(chainId, wallet, Array.from(signers))).length > 0
}

// UserOp votes sign a hash the client supplied, so they prove no chain.
const ecdsaSignatures = (row: RequestChainFields) =>
  ((row.request as StoredArgs | null)?.mode === 'userop' ? [] : (row.signatures ?? []))
    .filter((s): s is `0x${string}` => typeof s === 'string' && ECDSA_SIGNATURE.test(s))
    .slice(0, MAX_SIGNATURES)

// Whether a stored signature recovers to an owner of the wallet on this chain.
export const signedOnChain = async (chainId: number, row: RequestChainFields): Promise<boolean> => {
  const signatures = ecdsaSignatures(row)
  const wallet = row.multiSigAddress.toLowerCase() as Address
  return signatures.length > 0 && signedOn(chainId, wallet, row, signatures)
}

// Chains on which a stored signature recovers to an owner of the wallet.
const signatureChains = async (wallet: Address, row: RequestChainFields) => {
  const signatures = ecdsaSignatures(row)
  const matches: number[] = []
  let unanswered = false
  if (signatures.length > 0) {
    await Promise.all(
      SERVER_CHAINS.map(async ({ id }) => {
        try {
          if (await signedOn(id, wallet, row, signatures)) matches.push(id)
        } catch {
          unanswered = true
        }
      })
    )
  }
  return { matches, unanswered }
}

const untaggedAccess = async (row: RequestChainFields, wallet: Address, account: string): Promise<RequestAccess> => {
  const { verdict: everywhere, ownsNowhere } = await checkEverywhere(wallet, account)
  // Owning it everywhere covers whichever chain the signatures would name.
  if (everywhere === 'owner') return { verdict: 'owner', chainId: null }
  // Nor can they help an account that owns it on none of them.
  if (ownsNowhere) return { verdict: 'not-owner', chainId: null }
  const { matches, unanswered } = await signatureChains(wallet, row)
  if (matches.length > 1) return { verdict: everywhere, chainId: null }
  if (matches.length === 1) {
    const onMatch = await ownerOn(matches[0], wallet, account)
    if (!unanswered) return { verdict: onMatch, chainId: matches[0] }
    // An unanswered chain could be a second match, which only tightens the rule.
    return { verdict: onMatch === 'not-owner' ? 'not-owner' : 'unknown', chainId: null }
  }
  return { verdict: unanswered ? 'unknown' : everywhere, chainId: null }
}

export const resolveRequestAccess = async (row: RequestChainFields, account: string): Promise<RequestAccess> => {
  if (!isAddress(row.multiSigAddress, { strict: false })) return { verdict: 'not-owner', chainId: null }
  const wallet = row.multiSigAddress.toLowerCase() as Address
  const chainId = requestChainId(row.request)
  if (chainId == null) return untaggedAccess(row, wallet, account)
  const verdict = await ownerOn(chainId, wallet, account)
  if (verdict === 'not-owner') {
    // A chain without the wallet says nothing about who owns it.
    try {
      if (!(await hasCode(chainId, wallet))) return untaggedAccess(row, wallet, account)
    } catch {
      return { verdict: 'unknown', chainId }
    }
  }
  return { verdict, chainId }
}

// What a cascade started by `account` from this request may reach.
export const cascadeScope = async (row: RequestChainFields, access: RequestAccess, account: string) => {
  const chainId = access.chainId ?? requestChainId(row.request)
  const wallet = row.multiSigAddress.toLowerCase() as Address
  const includeUntagged =
    chainId != null && (access.soleDeployment === true || (await ownerEverywhere(wallet, account)) === 'owner')
  return { chainId, includeUntagged }
}
