import { useCallback, useEffect, useState } from 'react'
import { useChainId, useChains } from 'wagmi'

import { MultiSigTransactionRequest } from '../models/MultiSigs'
import { listMultiSigRequests } from '../utils'
import useOnSiweSession from './useOnSiweSession'

const useMultiSigRequests = (multiSigAddress: `0x${string}`) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const [requests, setRequests] = useState<MultiSigTransactionRequest[] | null>(null)
  // The wallet's current nonce, joined server-side on GET. Used by
  // useRequestQueue to mark the request at the wallet's current nonce as
  // "Next" in the queue.
  const [walletNonce, setWalletNonce] = useState<number | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isError, setIsError] = useState(false)

  const fetchRequests = useCallback(async () => {
    if (!chain) return
    setIsLoading(true)
    setIsError(false)
    try {
      const data = (await listMultiSigRequests(multiSigAddress, chain.id)) as {
        content?: MultiSigTransactionRequest[]
        walletNonce?: number | null
      }
      if (data != null && Array.isArray(data.content)) {
        setRequests(data.content)
        setWalletNonce(data.walletNonce ?? null)
      } else {
        setIsError(true)
      }
    } catch {
      setIsError(true)
    } finally {
      setIsLoading(false)
    }
  }, [chain, multiSigAddress])

  useEffect(() => {
    setRequests(null)
    setWalletNonce(null)
    void fetchRequests()
  }, [fetchRequests])

  // Rows loaded before sign-in have their signatures redacted.
  useOnSiweSession(() => void fetchRequests())

  return { requests, walletNonce, isLoading, isError, refetch: fetchRequests }
}

export default useMultiSigRequests
