import React from 'react'
import { erc20Abi } from 'viem'
import { useChainId, useChains, usePublicClient, useSendTransaction, useWriteContract } from 'wagmi'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import decodeContractError from '../utils/decodeContractError'
import { reportMultiSigFunded } from '../utils/api'
import { useNotification } from './notifications'
import { callFailureReason, toastUnknownResult, waitForCall } from '../utils/waitForCall'

// How long to wait before asking again after the receipt could not be read.
const RETRY_MS = 5_000

// Direct deposit into the multisig from the connected wallet: a plain native
// transfer or an ERC-20 `transfer`. Receiving funds needs no signature flow,
// so this bypasses the request/approval machinery entirely.
const useFundMultiSig = (multiSigAddress: `0x${string}`) => {
  const chainId = useChainId()
  const queryClient = useQueryClient()
  const { notificationInfo, notificationError, notificationSuccess } = useNotification()
  const native = useSendTransaction()
  const token = useWriteContract()
  // What the in-flight deposit was, so the confirmed receipt can be reported
  // to analytics with the right asset and amount.
  const pendingDeposit = React.useRef<{ asset: 'native' | 'erc20'; tokenAddress?: string; amount: string } | null>(null)
  const reportedHash = React.useRef<string | null>(null)

  const hash = native.data ?? token.data
  const error = native.error ?? token.error

  React.useEffect(() => {
    if (error) {
      console.error('Error', error)
      const reason = decodeContractError(error)
      if (reason) toast.error(reason)
      notificationError()
    }
  }, [error, notificationError])

  React.useEffect(() => {
    if (hash) {
      notificationInfo()
    }
  }, [hash, notificationInfo])

  const chains = useChains()
  const publicClient = usePublicClient({ chainId })
  const { data: result } = useQuery({
    queryKey: ['callResult', chainId, hash],
    enabled: !!hash && publicClient != null,
    staleTime: Infinity,
    // The transaction may still be mined, so keep asking.
    refetchInterval: (query) => (query.state.data?.outcome === 'unknown' ? RETRY_MS : false),
    queryFn: () => waitForCall(publicClient!, hash!, 120_000)
  })
  const outcome = hash != null ? result?.outcome : undefined
  // Only a successful receipt of the deposit that was sent.
  const receipt = hash != null && result?.outcome === 'success' ? result.receipt : undefined
  const isFinal = receipt != null

  React.useEffect(() => {
    if (receipt) {
      const deposit = pendingDeposit.current
      if (deposit && reportedHash.current !== receipt.transactionHash) {
        reportedHash.current = receipt.transactionHash
        reportMultiSigFunded({
          multiSigAddress,
          chainId,
          txHash: receipt.transactionHash,
          ...deposit
        })
      }
      notificationSuccess()
      // The pages under the modal read balances through cached wagmi queries
      // (the multisig's native balance tile, ERC-20 reads); invalidate them so
      // the new funds show up without a hard refresh.
      queryClient.invalidateQueries({ queryKey: ['balance'] })
      queryClient.invalidateQueries({ queryKey: ['readContract'] })
      queryClient.invalidateQueries({ queryKey: ['readContracts'] })
    }
    // queryClient is stable; the receipt is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt, notificationSuccess])

  React.useEffect(() => {
    if (hash == null || outcome == null || outcome === 'success') return
    if (outcome === 'unknown') {
      toastUnknownResult(
        'Deposit result unknown',
        'Check before sending again: it may still go through.',
        hash,
        chains.find((c) => c.id === chainId)?.blockExplorers?.default?.url
      )
      return
    }
    toast.error('Nothing was sent', { description: callFailureReason[outcome] })
    // Nothing moved: clear the hash so the deposit can be sent again.
    native.reset()
    token.reset()
    // One message per result: the other values change on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, outcome])

  const fundNative = (amount: bigint) => {
    pendingDeposit.current = { asset: 'native', amount: amount.toString() }
    return native.sendTransaction({ chainId, to: multiSigAddress, value: amount })
  }

  const fundToken = (tokenAddress: `0x${string}`, amount: bigint) => {
    pendingDeposit.current = { asset: 'erc20', tokenAddress, amount: amount.toString() }
    return token.writeContract({
      chainId,
      address: tokenAddress,
      abi: erc20Abi,
      functionName: 'transfer',
      args: [multiSigAddress, amount]
    })
  }

  const reset = () => {
    native.reset()
    token.reset()
  }

  return {
    fundNative,
    fundToken,
    // A speed-up mines under a new hash.
    hash: receipt?.transactionHash ?? hash,
    receipt,
    isFinal,
    isUnknown: outcome === 'unknown',
    isPending: native.isPending || token.isPending,
    error,
    reset
  }
}

export default useFundMultiSig
