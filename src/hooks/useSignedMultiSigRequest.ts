import { useEffect, useState } from 'react'
import { useAccount, useChainId, useChains, useSignTypedData } from 'wagmi'
import { v4 } from 'uuid'

import { useNotificationSuccess, useNotificationError } from './notifications'
import useMultiSigDetails from './useMultiSigDetails'
import useWalletType from './useWalletType'
import { MultiSigExecTransactionArgs, MultiSigTransactionRequest } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { addMultiSigRequest, patchMultiSigRequest } from '../utils'
import { buildTransactionTypedData } from '../utils/transactionTypedData'
import { combineSignatures } from '../utils/signatureBlob'
import { isUserRejection } from '../utils/walletError'
import { REDACTED_SIGNATURES_MESSAGE } from '../utils/requestSignatures'
import { isOnOtherChain } from '../utils/requestChain'

export type RequestSaveState = 'idle' | 'saving' | 'saved' | 'failed'

const useSignedMultiSigRequest = (
  multiSigAddress: `0x${string}`,
  args: MultiSigExecTransactionArgs,
  description: string,
  existingRequest?: MultiSigTransactionRequest,
  existingRequestId?: string,
  options?: { onSaved?: (request: MultiSigTransactionRequest) => void }
) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { address } = useAccount()
  const { addMultiSigTransactionRequest, updateMultiSigTransactionRequest } = useMultiSigs()
  const { data: multiSigDetails } = useMultiSigDetails(multiSigAddress, address || '0x')
  const [dataAdded, setDataAdded] = useState(false)
  // A wallet signature is not a shared request until the API stores it. The
  // signed record is kept so a failed save can be retried without signing again.
  const [saveState, setSaveState] = useState<RequestSaveState>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pendingRecord, setPendingRecord] = useState<MultiSigTransactionRequest | null>(null)
  const notificationError = useNotificationError(
    'Error Signing MultiSig Request',
    'There was an error signing MultiSig request.'
  )
  const notificationSuccess = useNotificationSuccess(
    'Successfully Signing MultiSig Request',
    'You signed the MultiSig request successfully.'
  )
  const { walletType, status: walletTypeStatus, retry: retryWalletType } = useWalletType(multiSigAddress)
  const walletVersion = multiSigDetails ? String(multiSigDetails[1]) : undefined

  const isNumber = (value: string | number): boolean =>
    value != null && value !== '' && !isNaN(Number(value.toString()))

  const valueCheck = isNumber(args.value)
  const gasCheck = isNumber(args.txnGas)

  const valueAndGasCheck = valueCheck && gasCheck ? true : false

  // The struct the wallet's typehash binds depends on its deployed version
  // (0.5.0 adds validUntil, and operation on Extended), so signing must wait
  // until both the on-chain details and the wallet type probe have answered.
  const typedDataReady = multiSigDetails != null && walletType != null
  const typedData = buildTransactionTypedData({
    domain: {
      name: multiSigDetails ? String(multiSigDetails[0]) : 'MyMultiSigFactory',
      version: walletVersion ?? '0.0.7',
      chainId: chain?.id,
      verifyingContract: multiSigAddress
    },
    args,
    // Requests pinned to an explicit nonce (Extended wallets) must be signed
    // against that nonce; everything else signs the wallet's current nonce.
    nonce:
      args.txnNonce != null && args.txnNonce !== ''
        ? BigInt(args.txnNonce)
        : BigInt(multiSigDetails?.[4] != null ? String(multiSigDetails[4]) : 0),
    walletVersion,
    isExtended: walletType === 'extended'
  })

  const { data, variables, isError, isPending, isSuccess, error, signTypedData, reset } = useSignTypedData()

  useEffect(() => {
    if (error) {
      // The inline notice already says the prompt was dismissed; no red toast.
      if (isUserRejection(error)) return
      notificationError()
    }
  }, [error, notificationError])

  useEffect(() => {
    if (isSuccess && data) {
      notificationSuccess()
    }
  }, [isSuccess, data, notificationSuccess])

  // A copy loaded without its raw signatures cannot be appended to: the
  // stored signatures would be lost (the API refuses such a PATCH with 409).
  const signaturesRedacted = existingRequest?.signaturesRedacted === true

  const otherChain = isOnOtherChain(existingRequest, chain?.id)

  const persist = async (record: MultiSigTransactionRequest) => {
    setSaveState('saving')
    setSaveError(null)
    try {
      if (signaturesRedacted) throw new Error(REDACTED_SIGNATURES_MESSAGE)
      if (existingRequest && existingRequestId) {
        await patchMultiSigRequest(existingRequestId, record)
        updateMultiSigTransactionRequest(existingRequest.id, record)
      } else {
        await addMultiSigRequest(record)
        addMultiSigTransactionRequest(record)
      }
      setSaveState('saved')
      options?.onSaved?.(record)
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e))
      setSaveState('failed')
    }
  }

  useEffect(() => {
    if (isSuccess && data && chain && !dataAdded) {
      setDataAdded(true)
      // request.signatures always holds the combined blob the wallet consumes:
      // rebuilt from the parallel ownerSigners/signatures arrays so the
      // version-specific encoding (flat concat pre-0.5.0, ABI-encoded
      // (owner, sig)[] on 0.5.0) stays consistent as votes accumulate.
      const allSigners = existingRequest ? [...existingRequest.ownerSigners, address || '0x'] : [address || '0x']
      const allSignatures = existingRequest ? [...existingRequest.signatures, data || '0x'] : [data || '0x']
      const combined = combineSignatures(walletVersion, allSigners, allSignatures)
      const dataToAdd: MultiSigTransactionRequest = existingRequest
        ? {
            ...existingRequest,
            request: {
              ...existingRequest.request,
              signatures: combined
            },
            signatures: allSignatures,
            ownerSigners: allSigners as `0x${string}`[]
          }
        : {
            id: v4(),
            multiSigAddress: multiSigAddress,
            request: {
              ...args,
              signatures: combined,
              // The chain that was signed for, should the app have moved since.
              chainId: Number(variables?.domain?.chainId ?? chain.id)
            },
            description,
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
            txnNonce: args.txnNonce && args.txnNonce !== '' ? args.txnNonce : null,
            dateCancelled: '',
            cancelledBy: ''
          }
      setPendingRecord(dataToAdd)
      void persist(dataToAdd)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    existingRequest,
    dataAdded,
    isSuccess,
    data,
    multiSigAddress,
    address,
    chain,
    args,
    description,
    addMultiSigTransactionRequest
  ])

  return {
    isPrepareError: !valueAndGasCheck,
    data,
    isError,
    isPending,
    isSuccess,
    prepareError: !valueAndGasCheck ? null : 'Invalid value or gas',
    error,
    walletTypeStatus,
    retryWalletType,
    isReady: typedDataReady && !otherChain,
    // No-op until the wallet's version/type are known — signing the wrong
    // struct shape would produce a signature the wallet rejects.
    signTypedData: () => {
      if (typedDataReady && !signaturesRedacted && !otherChain) signTypedData(typedData)
    },
    saveState,
    saveError,
    // Re-sends the already-signed record; no second wallet signature needed.
    retrySave: () => {
      if (pendingRecord != null) void persist(pendingRecord)
    },
    reset
  }
}

export default useSignedMultiSigRequest
