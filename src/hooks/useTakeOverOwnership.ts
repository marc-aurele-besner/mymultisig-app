import { useEffect } from 'react'
import type { Abi } from 'viem'
import { useChainId, useChains, useReadContract } from 'wagmi'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { JsonFragment } from '@ethersproject/abi'
import { takeOverOwnershipArgs, takesPrevOwner, withOwnerCalls } from '@mymultisig/protocol'

import { useNotification } from './notifications'
import useFinalizeTransaction from './useFinalizeTransaction'

// Extended wallets only: the delegatee claims an inactive owner's seat.
// This is a direct call from the delegatee's wallet, not a multisig request.
const useTakeOverOwnership = (multiSigAddress: `0x${string}`, inactiveOwner: `0x${string}`) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { notificationInfo, notificationError, notificationSuccess } = useNotification()
  const read = { chainId: chain?.id, address: multiSigAddress, abi: MyMultiSigExtended }
  const { data: version } = useReadContract({ ...read, functionName: 'version' })
  const { data: owners, refetch: refetchOwners } = useReadContract({ ...read, functionName: 'getOwners' })
  const walletVersion = version != null ? String(version) : undefined
  // prevOwner comes from the owner list, so 0.5.3 wallets wait for it.
  let args: readonly `0x${string}`[] | null = null
  if (walletVersion != null) {
    try {
      args = takeOverOwnershipArgs(walletVersion, owners as string[] | undefined, inactiveOwner)
    } catch {
      args = null
    }
  }
  const config = {
    chainId: chain?.id,
    address: multiSigAddress,
    abi: withOwnerCalls(
      MyMultiSigExtended as Abi,
      takesPrevOwner(walletVersion) ? 'prevOwner' : 'owner'
    ) as unknown as JsonFragment[],
    functionName: 'takeOverOwnership' as const,
    args: args ?? undefined
  }
  const transaction = useFinalizeTransaction(config, notificationInfo, notificationSuccess, notificationError)
  // The list may have moved since it was read: read it again for the retry.
  const { isError } = transaction
  useEffect(() => {
    if (isError) void refetchOwners()
  }, [isError, refetchOwners])
  return { ...transaction, isReady: args != null }
}

export default useTakeOverOwnership
