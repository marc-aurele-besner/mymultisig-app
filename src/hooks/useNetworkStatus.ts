import { useCallback, useMemo } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useAccount, useConfig } from 'wagmi'
import { getPublicClient } from 'wagmi/actions'

import multiSigFactories from '../constants/multiSigFactory'
import { getNetworkStatus, type NetworkStatus } from '../constants/networkStatus'
import useMultiSigs from '../states/multiSigs'
import { PREDICTED_FACTORY_ADDRESS } from '../utils/factoryDeploy'
import { hasOwnCandidate } from '../utils/factoryLookup'

export const FACTORY_CODE_QUERY_KEY = 'factory-code'

// The status of each network as the connected account sees it: a shipped
// factory, else one it deployed through the app. Only picks what the network
// pickers do; the pages that write verify the factory themselves (useFactory).
const useNetworkStatus = (chains: readonly { id: number }[]) => {
  const config = useConfig()
  const queryClient = useQueryClient()
  const { address } = useAccount()
  const saved = useMultiSigs((state) => state.multiSigFactory)
  const ownChainIds = useMemo(
    () =>
      chains
        .map((chain) => chain.id)
        .filter((chainId) => hasOwnCandidate({ chainId, account: address, bundled: multiSigFactories, saved })),
    [chains, address, saved]
  )
  const hasCode = useQueries({
    queries: ownChainIds.map((chainId) => ({
      queryKey: [FACTORY_CODE_QUERY_KEY, chainId],
      queryFn: async () => {
        const code = await getPublicClient(config, { chainId })!.getCode({ address: PREDICTED_FACTORY_ADDRESS })
        return code != null && code !== '0x'
      },
      retry: false
    })),
    combine: (results) => results.map((result) => result.data)
  })

  const getStatus = useCallback(
    (chainId: number): NetworkStatus => {
      const index = ownChainIds.indexOf(chainId)
      // Unanswered counts as usable: the pages say so if the check fails.
      // Confirmed empty does not, so the picker offers the deployment again.
      if (index !== -1 && hasCode[index] !== false) return 'own'
      return getNetworkStatus(chainId)
    },
    [ownChainIds, hasCode]
  )
  const recheck = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: [FACTORY_CODE_QUERY_KEY] }),
    [queryClient]
  )

  return { getStatus, recheck }
}

export default useNetworkStatus
