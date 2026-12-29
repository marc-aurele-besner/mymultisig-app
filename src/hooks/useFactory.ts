import { useQuery } from '@tanstack/react-query'
import { useAccount, useChainId, useChains, usePublicClient } from 'wagmi'

import multiSigFactories from '../constants/multiSigFactory'
import type { MultiSigFactory } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { selectFactory, verifySavedFactory, type VerifiedFactory } from '../utils/factoryLookup'

export type FactoryState =
  | VerifiedFactory
  | { status: 'bundled'; factory: MultiSigFactory }
  | { status: 'checking' }
  | { status: 'none' }

// The factory of the current chain, shared by the Create and Import pages.
const useFactory = (): FactoryState & { recheck: () => void } => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { address } = useAccount()
  const saved = useMultiSigs((state) => state.multiSigFactory)
  const publicClient = usePublicClient({ chainId: chain?.id })
  const { bundled, candidates } = selectFactory({
    chainId: chain?.id,
    account: address,
    bundled: multiSigFactories,
    saved
  })
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['own-factory', chain?.id, candidates.map((f) => f.address.toLowerCase())],
    queryFn: () => verifySavedFactory(candidates, (target) => publicClient!.getCode({ address: target })),
    enabled: candidates.length > 0 && publicClient != null,
    retry: false,
    // A verdict is never reused once the page is left.
    gcTime: 0
  })
  const recheck = () => void refetch()

  if (bundled != null) return { status: 'bundled', factory: bundled, recheck }
  if (candidates.length === 0) return { status: 'none', recheck }
  if (data == null || (isFetching && data.status === 'refused')) return { status: 'checking', recheck }
  return { ...data, recheck }
}

export default useFactory
