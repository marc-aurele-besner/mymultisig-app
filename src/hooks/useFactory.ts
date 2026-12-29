import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAccount, useChainId, useChains, usePublicClient } from 'wagmi'

import multiSigFactories from '../constants/multiSigFactory'
import type { MultiSigFactory } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { checkedAddress, selectFactory, verifySavedFactory, type VerifiedFactory } from '../utils/factoryLookup'

export type FactoryState =
  | VerifiedFactory
  | { status: 'bundled'; factory: MultiSigFactory }
  | { status: 'checking' }
  | { status: 'none' }

export const OWN_FACTORY_QUERY_KEY = 'own-factory'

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
  const queryClient = useQueryClient()
  // A verdict belongs to one account, chain and address: none of the three
  // ever sees another's.
  const queryKey = [OWN_FACTORY_QUERY_KEY, address?.toLowerCase(), chain?.id, checkedAddress(candidates)]
  const { data, isFetching, refetch } = useQuery({
    queryKey,
    queryFn: async () => {
      const verdict = await verifySavedFactory(candidates, (target) => publicClient!.getCode({ address: target }))
      // A network that stops answering takes nothing from a check that passed,
      // so the form stays with what was typed in it.
      const previous = queryClient.getQueryData<VerifiedFactory>(queryKey)
      return verdict.status === 'refused' && verdict.unanswered && previous?.status === 'own' ? previous : verdict
    },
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
