import { useEffect, useRef, useState } from 'react'
import { useAccount, useChainId, useChains, useReadContract, useSignMessage } from 'wagmi'
import { toast } from 'sonner'
import { v4 } from 'uuid'

import { EntryPointAbi } from '../constants/abi/entryPoint'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { useNotificationError, useNotificationSuccess } from './notifications'
import useMultiSigDetails from './useMultiSigDetails'
import { MultiSigExecTransactionArgs, MultiSigTransactionRequest } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { isUserRejection } from '../utils/walletError'
import { REDACTED_SIGNATURES_MESSAGE } from '../utils/requestSignatures'
import { addMultiSigRequest, patchMultiSigRequest } from '../utils'
import {
  DEFAULT_USEROP_GAS,
  type PackedUserOp,
  buildPackedUserOp,
  encodeUserOpCallData,
  packUserOpSignatures,
  userOpToJson
} from '../utils/userOp'
import { chainNameOf, isOnOtherChain, recordedChainId } from '../utils/requestChain'

// UserOp signing: builds the PackedUserOperation from the request's
// (to, value, data, gas) triple, reads the EntryPoint nonce, computes
// userOpHash + userOpSigningHash, and exposes a `sign()` action that uses
// personal_sign over `userOpSigningHash` (the EIP-191 wrap the wallet's
// `validateUserOp` verifies). Each owner accumulates a vote in the same
// `request.signatures` / `request.ownerSigners` arrays the multisig path
// uses, and the combined signature is the same blob the contract consumes.

export const OUTDATED_USEROP_MESSAGE =
  'This UserOp no longer matches what the stored signatures cover (the EntryPoint nonce or gas settings changed). Reset the request, then sign again.'

const useUserOpSigning = ({
  wallet: walletAddress,
  entryPoint,
  args,
  description,
  existingRequest,
  existingRequestId,
  nonce,
  bundlerUrl,
  paymasterUrl,
  userOpGas = DEFAULT_USEROP_GAS
}: {
  wallet: `0x${string}`
  entryPoint: `0x${string}`
  args: MultiSigExecTransactionArgs
  description: string
  existingRequest?: MultiSigTransactionRequest
  existingRequestId?: string
  nonce: bigint | undefined
  bundlerUrl?: string
  paymasterUrl?: string
  userOpGas?: MultiSigExecTransactionArgs['userOpGas']
}) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { address } = useAccount()
  const { addMultiSigTransactionRequest, updateMultiSigTransactionRequest } = useMultiSigs()
  const { data: multiSigDetails } = useMultiSigDetails(walletAddress, address || '0x')
  const walletVersion = multiSigDetails != null ? String(multiSigDetails[1]) : undefined
  const [dataAdded, setDataAdded] = useState(false)
  // What the wallet was asked to sign. The nonce or the form may move while it
  // is open, and the vote must be stored with the op it was made for.
  const askedRef = useRef<{
    userOp: PackedUserOp
    userOpHash: `0x${string}`
    userOpSigningHash: `0x${string}`
    args: MultiSigExecTransactionArgs
    description: string
    gas: MultiSigExecTransactionArgs['userOpGas']
  }>(undefined)
  const notificationError = useNotificationError('Error signing UserOp', 'There was an error signing the UserOp.')
  const notificationSuccess = useNotificationSuccess('Signed UserOp', 'You signed the UserOp successfully.')

  const ready = nonce != null && entryPoint != null && walletAddress !== '0x'
  const value = isUintOrHex(args.value) ? BigInt(args.value) : 0n
  const callData = ready ? encodeUserOpCallData({ wallet: walletAddress, to: args.to, value, data: args.data }) : '0x'
  const userOp = ready
    ? buildPackedUserOp({
        sender: walletAddress,
        nonce: nonce as bigint,
        callData,
        gas: userOpGas as NonNullable<typeof userOpGas>,
        paymasterAndData: '0x'
      })
    : null

  // userOpHash is the EntryPoint's view-call result and binds the full op;
  // userOpSigningHash is the EIP-191 wrap the wallet returns so owners can
  // personal_sign it via any wallet.
  const { data: userOpHash } = useReadContract({
    chainId: chain?.id,
    address: entryPoint,
    abi: EntryPointAbi,
    functionName: 'getUserOpHash',
    args: [
      userOp
        ? {
            sender: userOp.sender,
            nonce: userOp.nonce,
            initCode: userOp.initCode,
            callData: userOp.callData,
            accountGasLimits: userOp.accountGasLimits,
            preVerificationGas: userOp.preVerificationGas,
            gasFees: userOp.gasFees,
            paymasterAndData: userOp.paymasterAndData,
            signature: userOp.signature
          }
        : {
            sender: '0x0000000000000000000000000000000000000000',
            nonce: 0n,
            initCode: '0x',
            callData: '0x',
            accountGasLimits: '0x0000000000000000000000000000000000000000000000000000000000000000',
            preVerificationGas: 0n,
            gasFees: '0x0000000000000000000000000000000000000000000000000000000000000000',
            paymasterAndData: '0x',
            signature: '0x'
          }
    ],
    query: { enabled: ready, retry: false }
  })
  const { data: userOpSigningHash } = useReadContract({
    chainId: chain?.id,
    address: walletAddress,
    abi: MyMultiSigExtended,
    functionName: 'userOpSigningHash',
    args: [((userOpHash as `0x${string}` | undefined) ?? '0x') as `0x${string}`],
    query: { enabled: userOpHash != null, retry: false }
  })

  const v = isUintOrHex(args.value) ? args.value : '0'
  const g = isUintOrHex(args.txnGas) ? args.txnGas : '0'
  const valueAndGasCheck = v !== '' && g !== ''

  const { data, isError, isPending, isSuccess, error, signMessage, reset } = useSignMessage()
  // A copy loaded without its raw signatures cannot be appended to: the
  // stored signatures would be lost (the API refuses such a PATCH with 409).
  const signaturesRedacted = existingRequest?.signaturesRedacted === true
  const otherChain = isOnOtherChain(existingRequest, chain?.id)
  // A signed request's hashes are fixed (the API refuses to change them with
  // 409), so a vote over other ones could not be saved next to the stored ones.
  const outdated =
    existingRequest != null &&
    existingRequest.signatures.length > 0 &&
    ((userOpHash != null && !sameHash(existingRequest.request.userOpHash, userOpHash)) ||
      (userOpSigningHash != null && !sameHash(existingRequest.request.userOpSigningHash, userOpSigningHash)))

  useEffect(() => {
    // The inline notice already says the prompt was dismissed; no red toast.
    if (error && !isUserRejection(error)) notificationError()
  }, [error, notificationError])

  useEffect(() => {
    const asked = askedRef.current
    if (isSuccess && data && chain && !dataAdded && asked && !otherChain) {
      setDataAdded(true)
      const allSigners = existingRequest ? [...existingRequest.ownerSigners, address || '0x'] : [address || '0x']
      const allSignatures = existingRequest ? [...existingRequest.signatures, data || '0x'] : [data || '0x']
      const combined = packUserOpSignatures(walletVersion, allSigners, allSignatures)
      // A signed request keeps the op its owners signed. Without signatures (a
      // reset leaves the old op behind) the op stored is the one just hashed.
      const signedUserOpJson = existingRequest?.signatures.length ? existingRequest.request.userOpJson : undefined
      const persistedUserOpJson = signedUserOpJson ?? userOpToJson(asked.userOp)
      const dataToAdd: MultiSigTransactionRequest = existingRequest
        ? {
            ...existingRequest,
            request: {
              ...existingRequest.request,
              signatures: combined,
              mode: 'userop',
              userOpHash: asked.userOpHash,
              userOpSigningHash: asked.userOpSigningHash,
              userOpJson: { ...persistedUserOpJson, signature: '0x' },
              userOpNonce: persistedUserOpJson.nonce,
              userOpGas: asked.gas,
              ...(bundlerUrl != null ? { bundlerUrl } : {}),
              ...(paymasterUrl != null ? { paymasterUrl } : {})
            },
            signatures: allSignatures,
            ownerSigners: allSigners as `0x${string}`[]
          }
        : {
            id: v4(),
            multiSigAddress: walletAddress,
            request: {
              ...asked.args,
              signatures: combined,
              chainId: chain.id,
              mode: 'userop',
              userOpHash: asked.userOpHash,
              userOpSigningHash: asked.userOpSigningHash,
              userOpJson: { ...persistedUserOpJson, signature: '0x' },
              userOpNonce: persistedUserOpJson.nonce,
              userOpGas: asked.gas,
              ...(bundlerUrl != null ? { bundlerUrl } : {}),
              ...(paymasterUrl != null ? { paymasterUrl } : {})
            },
            description: asked.description,
            submitter: address || '0x',
            signatures: [data || '0x'],
            ownerSigners: [address || '0x'],
            dateSubmitted: Date.now().toString(),
            dateExecuted: '',
            isActive: true,
            isExecuted: false,
            isCancelled: false,
            isConfirmed: false,
            isSuccessful: false,
            txnNonce: null,
            dateCancelled: '',
            cancelledBy: ''
          }
      const save =
        existingRequest && existingRequestId
          ? patchMultiSigRequest(existingRequestId, dataToAdd).then(() => {
              updateMultiSigTransactionRequest(existingRequest.id, dataToAdd)
            })
          : addMultiSigRequest(dataToAdd).then(() => {
              addMultiSigTransactionRequest(dataToAdd)
            })
      // Signed is only announced once the vote is stored.
      save.then(notificationSuccess).catch((e) => {
        toast.error('UserOp signature not saved', { description: e instanceof Error ? e.message : String(e) })
        reset()
        setDataAdded(false)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingRequest, dataAdded, isSuccess, data, walletAddress, address, chain, args, description])

  return {
    isPrepareError:
      !valueAndGasCheck || !ready || userOpHash == null || userOpSigningHash == null || signaturesRedacted || outdated || otherChain,
    prepareError: otherChain
      ? `This request belongs to ${chainNameOf(chains, recordedChainId(existingRequest)!)}. Switch to it to sign.`
      : signaturesRedacted
      ? REDACTED_SIGNATURES_MESSAGE
      : outdated
        ? OUTDATED_USEROP_MESSAGE
        : !valueAndGasCheck
        ? 'Invalid value or gas'
        : !ready
          ? 'EntryPoint nonce is not yet known'
          : userOpHash == null
            ? 'Could not derive the UserOp hash from the EntryPoint'
            : 'Could not derive the UserOp signing hash from the wallet',
    data,
    isError,
    isPending,
    isSuccess,
    error,
    signMessage: () => {
      // The owners sign the *inner* userOpHash (the 32-byte EntryPoint
      // digest) via personal_sign. The wallet's `userOpSigningHash` is the
      // EIP-191 wrap of that digest, so the resulting signature is over
      // exactly `userOpSigningHash` — which is what `_checkSignatures` in
      // `validateUserOp` recovers from.
      if (userOp == null || userOpHash == null || userOpSigningHash == null) return
      if (signaturesRedacted || outdated || otherChain) return
      askedRef.current = {
        userOp,
        userOpHash: userOpHash as `0x${string}`,
        userOpSigningHash: userOpSigningHash as `0x${string}`,
        args,
        description,
        gas: userOpGas
      }
      signMessage({ message: { raw: userOpHash as `0x${string}` } })
    },
    reset,
    // Surfacing the intermediate hashes so the UI can show progress.
    userOpHash: userOpHash as `0x${string}` | undefined,
    userOpSigningHash: userOpSigningHash as `0x${string}` | undefined,
    userOp
  }
}

const sameHash = (stored: string | undefined, computed: unknown) =>
  stored?.toLowerCase() === String(computed).toLowerCase()

const isUintOrHex = (value: string | undefined): boolean =>
  value != null && value !== '' && (/^\d+$/.test(value) || /^0x[0-9a-fA-F]+$/.test(value))

export default useUserOpSigning
