import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, isAddress, type Abi } from 'viem'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import type { WalletType } from '../models/MultiSigs'

// 'checking' and 'failed' both mean the type is unknown: nothing may be signed,
// approved or executed in either.
export type WalletTypeStatus = 'known' | 'checking' | 'failed'

export const WALLET_TYPE_RETRY_DELAY = 800
// Fetches in total before the probe is left to the user's retry button.
const WALLET_TYPE_ATTEMPTS = 3

interface Probe {
  status: 'success' | 'failure'
  result?: unknown
  error?: unknown
}

// True only when the contract itself refused the call. A transport error, or a
// failure of the multicall that carried the probe, says nothing about the wallet.
const isContractRevert = (error: unknown, functionName: string): boolean =>
  error instanceof BaseError &&
  (error as { functionName?: string }).functionName === functionName &&
  error.walk((e) => e instanceof ContractFunctionRevertedError || e instanceof ContractFunctionZeroDataError) != null

// version() exists on both variants, so it has to answer before anything is
// concluded. allowOnlyOwnerRequest() exists only on Extended: a revert there,
// and nothing else, means a simple wallet.
export const detectWalletType = (data: readonly Probe[] | undefined): WalletType | undefined => {
  const [version, extended] = data ?? []
  if (version?.status !== 'success' || extended == null) return undefined
  if (extended.status === 'success') return 'extended'
  return isContractRevert(extended.error, 'allowOnlyOwnerRequest') ? 'simple' : undefined
}

export const walletTypeQuery = (multiSigAddress: `0x${string}`, chainId: number | undefined) => ({
  contracts: [
    { chainId, address: multiSigAddress, abi: MyMultiSig as Abi, functionName: 'version' },
    { chainId, address: multiSigAddress, abi: MyMultiSigExtended as Abi, functionName: 'allowOnlyOwnerRequest' }
  ],
  allowFailure: true as const,
  query: {
    enabled: isAddress(multiSigAddress),
    staleTime: 30_000,
    // allowFailure resolves failed probes as data, so react-query's own retry
    // never sees them: poll a couple of times instead.
    refetchInterval: (query: { state: { data?: unknown; dataUpdateCount: number } }) => {
      const data = query.state.data as Probe[] | undefined
      return data != null && detectWalletType(data) == null && query.state.dataUpdateCount < WALLET_TYPE_ATTEMPTS
        ? WALLET_TYPE_RETRY_DELAY
        : false
    }
  }
})
