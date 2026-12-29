import { useQuery } from '@tanstack/react-query'
import { useChainId, usePublicClient } from 'wagmi'

import { waitForCall, type CallFailure } from '../utils/waitForCall'

// How long to wait before asking again after the receipt could not be read.
const RETRY_MS = 5_000

// The result of a sent transaction. `data` and `isSuccess` are set only for a
// successful receipt of the call that was sent.
const useConfirmation = (hash: `0x${string}`) => {
  const chainId = useChainId()
  const publicClient = usePublicClient({ chainId })
  const { data: result } = useQuery({
    queryKey: ['callResult', chainId, hash],
    enabled: publicClient != null,
    staleTime: Infinity,
    // The transaction may still be mined, so keep asking.
    refetchInterval: (query) => (query.state.data?.outcome === 'unknown' ? RETRY_MS : false),
    queryFn: () => waitForCall(publicClient!, hash, 120_000)
  })
  const failure: CallFailure | undefined =
    result != null && result.outcome !== 'success' && result.outcome !== 'unknown' ? result.outcome : undefined

  return {
    data: result?.outcome === 'success' ? result.receipt : undefined,
    failure,
    isUnknown: result?.outcome === 'unknown',
    isLoading: result == null,
    isSuccess: result?.outcome === 'success'
  }
}

export default useConfirmation
