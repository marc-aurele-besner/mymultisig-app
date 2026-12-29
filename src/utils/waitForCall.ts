import type { ReplacementReason, TransactionReceipt } from 'viem'
import { toast } from 'sonner'
import type { usePublicClient } from 'wagmi'

type Client = Pick<NonNullable<ReturnType<typeof usePublicClient>>, 'waitForTransactionReceipt'>

// Why a sent transaction did not do what it was sent for: its receipt says
// reverted, or the wallet mined a different call under the same nonce.
export type CallFailure = 'reverted' | 'cancelled' | 'replaced'

export const callFailureReason: Record<CallFailure, string> = {
  reverted: 'The transaction reverted on chain.',
  cancelled: 'The transaction was cancelled in your wallet.',
  replaced: 'The transaction was replaced by a different one in your wallet.'
}

export type CallResult =
  | { outcome: 'success' | CallFailure; receipt: TransactionReceipt }
  // Sent, but whether it ran is not known: the receipt could not be read, or
  // did not arrive in time.
  | { outcome: 'unknown'; error: unknown }

// viem returns normally for a reverted receipt and for a transaction the wallet
// replaced, so the receipt alone never says the call ran. Never throws.
export const waitForCall = async (client: Client, hash: `0x${string}`, timeout: number): Promise<CallResult> => {
  let replacement: ReplacementReason | undefined
  try {
    const receipt = await client.waitForTransactionReceipt({
      hash,
      confirmations: 1,
      timeout,
      onReplaced: ({ reason }) => {
        replacement = reason
      }
    })
    // 'repriced' is the same call under a new hash, e.g. a speed-up.
    if (replacement === 'cancelled' || replacement === 'replaced') return { outcome: replacement, receipt }
    return { outcome: receipt.status === 'success' ? 'success' : 'reverted', receipt }
  } catch (error) {
    console.error('Transaction receipt not read', error)
    return { outcome: 'unknown', error }
  }
}

// Neither success nor failure: says so, and where to look. Stays on screen.
export const toastUnknownResult = (title: string, hint: string, hash: `0x${string}`, explorerUrl?: string) => {
  toast.warning(title, {
    description: `${hint} Check transaction ${hash} in your wallet or block explorer.`,
    duration: Infinity,
    action:
      explorerUrl != null
        ? { label: 'View', onClick: () => window.open(`${explorerUrl}/tx/${hash}`, '_blank', 'noopener,noreferrer') }
        : undefined
  })
}
