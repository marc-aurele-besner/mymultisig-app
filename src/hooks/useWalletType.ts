import { useEffect } from 'react'
import { useChainId, useChains, useReadContracts } from 'wagmi'

import { isExtendedWallet, WalletType } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { detectWalletType, walletTypeQuery, WalletTypeStatus } from '../utils/walletType'

// Detects whether a deployed wallet is a MyMultiSig or MyMultiSigExtended (see
// utils/walletType). A confident live detection wins and is written back to the
// multiSigs store. Without one, only a stored Extended type is used ('advanced'
// is the same bytecode). A stored 'simple' is not evidence: it is also what a
// missing type defaults to in the API and database. Otherwise the type is
// unknown: walletType is undefined and status says whether it is still being
// checked or the check failed. Callers must never read unknown as simple.
const useWalletType = (multiSigAddress: `0x${string}`) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { multiSigs, updateMultiSig } = useMultiSigs()
  const stored = multiSigs.find((m) => m.address.toLowerCase() === multiSigAddress.toLowerCase())
  const storedType = stored?.walletType

  const { data, isFetching, isError, refetch } = useReadContracts(walletTypeQuery(multiSigAddress, chain?.id))
  const liveType = detectWalletType(data)

  // Mirror a confident live detection into the store so the next page load
  // starts from the right answer. Skipped when the stored value already matches
  // to avoid an extra re-render.
  useEffect(() => {
    if (liveType != null && liveType !== storedType) {
      updateMultiSig(multiSigAddress, { walletType: liveType })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveType, storedType, multiSigAddress])

  const walletType: WalletType | undefined = liveType ?? (isExtendedWallet(storedType) ? 'extended' : undefined)
  const status: WalletTypeStatus =
    walletType != null ? 'known' : (data != null || isError) && !isFetching ? 'failed' : 'checking'

  return {
    walletType,
    status,
    allowOnlyOwnerRequest: walletType === 'extended' ? Boolean(data?.[1]?.result) : false,
    retry: () => void refetch()
  }
}

export default useWalletType
