import { useState } from 'react'
import { useChainId, useChains, usePublicClient } from 'wagmi'

import { EntryPointAbi } from '../constants/abi/entryPoint'
import { useNotification } from './notifications'
import { MultiSigTransactionRequest, UserOpReceipt } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { patchMultiSigRequest } from '../utils'
import {
  BundlerRpcError,
  estimateUserOperationGas,
  getUserOperationReceipt,
  sendUserOperation,
  type UserOpReceiptJson,
  waitForUserOperationReceipt
} from '../utils/bundler'
import decodeContractError from '../utils/decodeContractError'
import { PackedUserOp, packUserOpSignatures, unpackAccountGasLimits, userOpFromJson } from '../utils/userOp'
import { chainNameOf, isOnOtherChain, recordedChainId } from '../utils/requestChain'
import { toast } from 'sonner'

// Sends a fully-signed UserOp to the bundler. The threshold must already be
// reached (the caller enforces it). The op sent is the stored one the owners
// signed: their signatures cover every field of it, so the gas estimate can
// only stop the send, never change the op. The receipt is then polled and saved
// to Neon + Zustand so the request detail view shows it on reload. An op that
// already has a receipt is only recorded, never sent again.

const SIGN_AGAIN = 'Reset the request, then sign again.'

export const STALE_USEROP_MESSAGE = `Nothing was sent: the stored UserOp is not the one the signatures cover. ${SIGN_AGAIN}`

export const NO_PAYMASTER_MESSAGE =
  "A paymaster is configured, but the signed UserOp carries no paymaster data, so the wallet's EntryPoint deposit pays. Signing again will not add it: this app does not request paymaster data before signing yet."

const GAS_FIELDS = ['callGasLimit', 'verificationGasLimit', 'preVerificationGas'] as const

export const lowGasMessage = (fields: string[]) =>
  `Nothing was sent: the signed gas looks too low (${fields.join(', ')}). ${SIGN_AGAIN} This app signs default gas values for now, so if the same limit is reported again, run the call as a standard transaction.`

const unreadReceiptMessage = (error: string) =>
  `The bundler accepted the UserOp, but its receipt could not be read (${error}). It may still be mined, so do not reset the request. Reload later and press Send to bundler: a mined UserOp is then recorded without being sent again.`

// EntryPoint error codes that only a newly signed op can get past.
const rejectionMessage = (error: string) => {
  if (/\bAA3\d/.test(error))
    return `The bundler refused the signed paymaster data as missing, expired or invalid (${error}). ${SIGN_AGAIN}`
  if (/\bAA25\b/.test(error))
    return `The EntryPoint nonce no longer matches the signed UserOp (${error}). This UserOp may already have run: check the wallet's transactions first, and reset and sign again only if it did not.`
  return `Bundler rejected: ${error}`
}

type SendResult =
  | { status: 'idle' }
  | { status: 'estimating' }
  | { status: 'sending' }
  | { status: 'submitted'; userOpHash: `0x${string}` }
  | { status: 'polling'; userOpHash: `0x${string}` }
  | { status: 'unconfirmed'; reason: string; userOpHash: `0x${string}` }
  | { status: 'mined'; userOpHash: `0x${string}`; receipt: UserOpReceipt }
  | { status: 'failed'; reason: string; userOpHash?: `0x${string}`; receipt?: UserOpReceipt }

const useSendUserOp = ({
  request,
  entryPoint,
  bundlerUrl,
  paymasterUrl,
  walletVersion
}: {
  request: MultiSigTransactionRequest
  entryPoint: `0x${string}`
  bundlerUrl: string
  paymasterUrl?: string
  walletVersion: string | undefined
}): { state: SendResult; send: () => Promise<void>; notice: string | undefined } => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const publicClient = usePublicClient()
  const { updateMultiSigTransactionRequest } = useMultiSigs()
  const { notificationError } = useNotification()
  const [state, setState] = useState<SendResult>({ status: 'idle' })

  const persisted = (patch: Partial<MultiSigTransactionRequest>) => {
    if (chain == null) return
    const next: MultiSigTransactionRequest = { ...request, ...patch }
    patchMultiSigRequest(request.id, patch)
      .then(() => updateMultiSigTransactionRequest(request.id, next))
      .catch((e) => {
        toast.error('UserOp result not saved', { description: e instanceof Error ? e.message : String(e) })
      })
  }

  // The signed gas fields the bundler's estimate exceeds. No estimate, no
  // verdict: the bundler still judges the op when it is sent.
  const lowGasFields = async (op: PackedUserOp) => {
    const signed = { ...unpackAccountGasLimits(op.accountGasLimits), preVerificationGas: op.preVerificationGas }
    try {
      const estimate = await estimateUserOperationGas(bundlerUrl, op, entryPoint)
      return GAS_FIELDS.filter((field) => BigInt(estimate[field]) > signed[field])
    } catch (estimateError) {
      console.warn('Bundler gas estimation failed; sending the op as signed', estimateError)
      return []
    }
  }

  const record = (userOpHash: `0x${string}`, receipt: UserOpReceiptJson) => {
    const mapped: UserOpReceipt = {
      userOpHash: receipt.userOpHash,
      txHash: receipt.receipt.transactionHash,
      blockHash: receipt.receipt.blockHash,
      blockNumber: receipt.receipt.blockNumber,
      success: receipt.success,
      ...(receipt.reason != null ? { reason: receipt.reason } : {})
    }
    persisted({
      request: { ...request.request, userOpReceipt: mapped },
      isExecuted: true,
      isSuccessful: receipt.success,
      dateExecuted: new Date().toISOString()
    })

    if (receipt.success) {
      setState({ status: 'mined', userOpHash, receipt: mapped })
    } else {
      const reason = receipt.reason ?? 'The bundler mined the UserOp but the inner call reverted.'
      toast.error('Bundler rejected the UserOp', { description: reason })
      setState({ status: 'failed', reason, userOpHash, receipt: mapped })
    }
  }

  const send = async () => {
    // Before the paymaster or the bundler hears of it.
    if (isOnOtherChain(request, chainId)) {
      const name = chainNameOf(chains, recordedChainId(request)!)
      setState({ status: 'failed', reason: `This request belongs to ${name}. Switch to it to send the UserOp.` })
      return
    }
    if (request.request.userOpJson == null || request.request.userOpHash == null) {
      setState({ status: 'failed', reason: 'Request is missing the UserOp payload; rebuild and re-sign it.' })
      return
    }
    const baseOp = userOpFromJson(request.request.userOpJson)
    const signature = packUserOpSignatures(walletVersion, request.ownerSigners, request.signatures)
    const op: PackedUserOp = { ...baseOp, signature }

    try {
      setState({ status: 'estimating' })
      toast.info('Checking the signed UserOp...')

      // A receipt is looked up and recorded only under the hash of the stored op.
      if (publicClient == null) throw new Error('No RPC client for this chain.')
      const hash = await publicClient.readContract({
        address: entryPoint,
        abi: EntryPointAbi,
        functionName: 'getUserOpHash',
        args: [{ ...op, signature: '0x' }]
      })
      if (String(hash).toLowerCase() !== request.request.userOpHash.toLowerCase()) {
        setState({ status: 'failed', reason: STALE_USEROP_MESSAGE })
        return
      }

      // Before any check that could advise signing again: that would run a mined
      // call a second time.
      const signedUserOpHash = request.request.userOpHash
      const earlier = await getUserOperationReceipt(bundlerUrl, signedUserOpHash).catch((lookupError) => {
        console.warn('Could not look up an earlier receipt', lookupError)
        return null
      })
      if (earlier != null) {
        record(signedUserOpHash, earlier)
        return
      }

      const low = await lowGasFields(op)
      if (low.length > 0) {
        setState({ status: 'failed', reason: lowGasMessage(low) })
        return
      }
      setState({ status: 'sending' })
      toast.info('Sending UserOp to the bundler...')
      const userOpHash = await sendUserOperation(bundlerUrl, op, entryPoint)

      setState({ status: 'submitted', userOpHash })
      setState({ status: 'polling', userOpHash })
      toast.info('Waiting for the bundler to mine the UserOp...')
      let receipt: UserOpReceiptJson
      try {
        receipt = await waitForUserOperationReceipt(bundlerUrl, userOpHash, { timeout: 180_000 })
      } catch (receiptError) {
        console.warn('UserOp sent, receipt not read', receiptError)
        const error = receiptError instanceof Error ? receiptError.message : String(receiptError)
        setState({ status: 'unconfirmed', userOpHash, reason: unreadReceiptMessage(error) })
        return
      }
      record(userOpHash, receipt)
    } catch (err) {
      const decoded = err instanceof BundlerRpcError ? null : decodeContractError(err)
      const reason =
        decoded ??
        (err instanceof BundlerRpcError
          ? rejectionMessage(err.message)
          : err instanceof Error
            ? err.message
            : 'Send failed')
      console.error('UserOp send failed', err)
      notificationError()
      setState({ status: 'failed', reason })
    }
  }

  // Said before the send, since it changes who pays.
  const signedPaymaster = request.request.userOpJson?.paymasterAndData
  const unsponsored = (signedPaymaster || '0x') === '0x'
  const notice = paymasterUrl != null && paymasterUrl !== '' && unsponsored ? NO_PAYMASTER_MESSAGE : undefined

  return { state, send, notice }
}

// Make the unpacker available for callers that want to inspect the bundled
// gas fields (e.g. the receipt card).
export { unpackAccountGasLimits }

export default useSendUserOp
