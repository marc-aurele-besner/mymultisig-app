import { useChainId, useChains, useReadContract } from 'wagmi'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { EntryPointAbi } from '../constants/abi/entryPoint'
import type { PackedUserOp } from '../utils/userOp'

// The hashes of an existing op, both read on chain: the EntryPoint's
// userOpHash, then the wallet's userOpSigningHash of it (what approveHash
// binds). Nothing here comes from a stored hash.
const useUserOpDigest = (
  wallet: `0x${string}`,
  entryPoint: `0x${string}` | undefined,
  op: PackedUserOp | undefined
) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const enabled = entryPoint != null && op != null
  const hashRead = useReadContract({
    chainId: chain?.id,
    address: entryPoint,
    abi: EntryPointAbi,
    functionName: 'getUserOpHash',
    args: op != null ? [op] : undefined,
    query: { enabled, retry: false }
  })
  const userOpHash = hashRead.data as `0x${string}` | undefined
  const signingRead = useReadContract({
    chainId: chain?.id,
    address: wallet,
    abi: MyMultiSigExtended,
    functionName: 'userOpSigningHash',
    args: [userOpHash ?? '0x'],
    query: { enabled: enabled && userOpHash != null, retry: false }
  })
  return {
    userOpHash: enabled ? userOpHash : undefined,
    signingHash: enabled && userOpHash != null ? (signingRead.data as `0x${string}` | undefined) : undefined,
    failed: hashRead.isError ? ('entryPoint' as const) : signingRead.isError ? ('wallet' as const) : undefined
  }
}

export default useUserOpDigest
