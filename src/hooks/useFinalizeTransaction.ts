import React from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ReplacementReason } from 'viem'
import { useAccount, usePublicClient, useSwitchChain, useWriteContract } from 'wagmi'
import { toast } from 'sonner'
import { JsonFragment } from '@ethersproject/abi'

import decodeContractError from '../utils/decodeContractError'
import { isUserRejection } from '../utils/walletError'

// Why a sent transaction did not do what it was sent for: its receipt says
// reverted, or the wallet mined a different call under the same nonce.
export type TransactionFailure = 'reverted' | 'cancelled' | 'replaced'

export const transactionFailureMessage: Record<TransactionFailure, string> = {
  reverted: 'The transaction reverted on chain: nothing was executed.',
  cancelled: 'The transaction was cancelled in your wallet: nothing was executed.',
  replaced: 'The transaction was replaced by a different one in your wallet: the call it was sent for did not run.'
}

// How long to wait before asking for a receipt again after a failed read.
const RECEIPT_RETRY_MS = 3_000

const useFinalizeTransaction = <TFunctionName extends string>(
  config: {
    chainId?: number
    address: `0x${string}`
    abi: JsonFragment[]
    functionName: TFunctionName
    args?: readonly unknown[]
  },
  notificationInfo: () => void,
  notificationSuccess: () => void,
  notificationError: () => void,
  // The call belongs to another chain than the connected one: nothing is asked
  // of the wallet, not even to switch.
  refused = false
) => {
  const { data, error, isPending, isSuccess, isError, writeContract: writeContractFn, writeContractAsync, reset, status } = useWriteContract()
  const { chainId: walletChainId } = useAccount()
  const { switchChainAsync } = useSwitchChain()

  // The wallet can sit on a different chain than the app (the header selector
  // only moves the app state when the connector will not follow), and wagmi's
  // writeContract hard-errors on the mismatch instead of prompting. Ask the
  // wallet to switch to the target chain first, and only then submit.
  const ensureWalletChain = async (): Promise<boolean> => {
    if (config.chainId == null || walletChainId === config.chainId) return true
    try {
      await switchChainAsync({ chainId: config.chainId })
      return true
    } catch (switchError) {
      console.error('Chain switch rejected', switchError)
      if (isUserRejection(switchError)) {
        toast('Network switch cancelled', { description: 'Switch your wallet to the selected network to continue.' })
        return false
      }
      toast.error('Switch your wallet to the selected network to continue.')
      notificationError()
      return false
    }
  }

  // Handle errors and success via useEffect or mutation callbacks
  React.useEffect(() => {
    if (error) {
      // Dismissing the wallet prompt is a choice, not a failure: no red toast.
      if (isUserRejection(error)) {
        toast('Transaction cancelled', { description: 'You rejected the request in your wallet.' })
        return
      }
      console.error('Error', error)
      // Surface the wallet's decoded custom error (NotOwner, NonceAlreadyUsed,
      // ...) next to the generic failure toast when one is available.
      const reason = decodeContractError(error)
      if (reason) toast.error(reason)
      notificationError()
    }
  }, [error, notificationError])
  
  React.useEffect(() => {
    if (data) {
      notificationInfo()
    }
  }, [data, notificationInfo])
  // Not wagmi's useWaitForTransactionReceipt: it throws on a reverted receipt,
  // which leaves no way to tell a revert from a receipt that could not be read,
  // and it does not say that the wallet replaced the transaction.
  const publicClient = usePublicClient({ chainId: config.chainId })
  const receipt = useQuery({
    queryKey: ['transactionReceipt', publicClient?.chain.id, data],
    enabled: data != null && publicClient != null,
    staleTime: Infinity,
    // The transaction may still be mined, so keep asking.
    refetchInterval: (query) =>
      query.state.data === undefined && query.state.errorUpdateCount > 0 ? RECEIPT_RETRY_MS : false,
    queryFn: async () => {
      let replacement: ReplacementReason | undefined
      const mined = await publicClient!.waitForTransactionReceipt({
        hash: data!,
        confirmations: 1,
        timeout: 120_000,
        onReplaced: ({ reason }) => {
          replacement = reason
        }
      })
      // 'repriced' is the same call under a new hash, e.g. a speed-up.
      const failure: TransactionFailure | undefined =
        replacement === 'cancelled' || replacement === 'replaced'
          ? replacement
          : mined.status === 'reverted'
            ? 'reverted'
            : undefined
      return { mined, failure }
    }
  })
  const failure = data != null ? receipt.data?.failure : undefined
  // Only a receipt of the call that was sent, and only a successful one.
  const dataFinal = data != null && failure == null ? receipt.data?.mined : undefined
  const isFinal = dataFinal != null
  // Sent, but whether it ran is not known.
  const receiptUnread = data != null && receipt.data === undefined && receipt.errorUpdateCount > 0

  React.useEffect(() => {
    if (isFinal) notificationSuccess()
  }, [isFinal, notificationSuccess])

  React.useEffect(() => {
    if (failure != null) notificationError()
  }, [failure, notificationError])

  return {
    data,
    error,
    isError,
    isPending,
    isSuccess,
    writeContract: () => {
      if (refused) return
      ensureWalletChain().then((ok) => {
        if (ok) writeContractFn(config)
      })
    },
    writeContractAsync: async () => {
      if (refused) throw new Error('This request belongs to another network.')
      if (!(await ensureWalletChain())) throw new Error('The wallet is not on the selected network.')
      return writeContractAsync(config)
    },
    reset,
    status,
    dataFinal,
    isFinal,
    failure,
    receiptUnread
  }
}

export default useFinalizeTransaction
