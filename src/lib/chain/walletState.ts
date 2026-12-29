// The fields of a saved wallet row, as the wallet reports them on its chain.

import { isAddress, type Address } from 'viem'

import { isServerChainId } from './rpc'
import { filterOwners, hasCode, readWalletFields } from './walletChain'

// Candidates checked one by one on wallets that cannot list their owners.
const MAX_CANDIDATES = 100

export class WalletReadError extends Error {
  constructor(
    readonly status: 400 | 503,
    message: string
  ) {
    super(message)
  }
}

// `candidates` only matters for wallets without getOwners() (before 0.5.0):
// those of them the wallet confirms become the owner list.
export const readWalletState = async (chainId: number, address: string, candidates: unknown[]) => {
  if (!isServerChainId(chainId)) throw new WalletReadError(400, 'Unsupported chain')
  if (!isAddress(address, { strict: false })) throw new WalletReadError(400, 'Invalid wallet address')
  const wallet = address.toLowerCase() as Address
  const retry = 'Could not read this wallet on chain; try again in a moment.'
  try {
    // A wallet deployed a moment ago may not be visible to this RPC yet.
    if (!(await hasCode(chainId, wallet))) throw new WalletReadError(503, retry)
    const fields = await readWalletFields(chainId, wallet, [
      'version',
      'threshold',
      'ownerCount',
      'nonce',
      'getOwners',
      'allowOnlyOwnerRequest'
    ])
    if (fields.version == null || fields.threshold == null || fields.ownerCount == null || fields.nonce == null)
      throw new WalletReadError(400, 'Not a MyMultiSig wallet on this chain')
    let owners: string[] = fields.getOwners == null ? [] : [...(fields.getOwners as string[])]
    if (fields.getOwners == null) {
      const unique = new Map<string, string>()
      for (const candidate of candidates)
        if (typeof candidate === 'string' && isAddress(candidate, { strict: false }))
          unique.set(candidate.toLowerCase(), candidate)
      owners = await filterOwners(chainId, wallet, Array.from(unique.values()).slice(0, MAX_CANDIDATES))
    }
    return {
      version: String(fields.version),
      threshold: Number(fields.threshold),
      ownerCount: Number(fields.ownerCount),
      nonce: Number(fields.nonce),
      owners,
      walletType: fields.allowOnlyOwnerRequest == null ? 'simple' : 'extended',
      allowOnlyOwnerRequest: Boolean(fields.allowOnlyOwnerRequest)
    }
  } catch (error) {
    if (error instanceof WalletReadError) throw error
    throw new WalletReadError(503, retry)
  }
}
