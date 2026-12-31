import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useAccount, useChainId, useChains } from 'wagmi'

import { useNotificationSuccess } from './notifications'
import useMultiSigs from '../states/multiSigs'
import { resetMultiSigRequest } from '../utils'

const useResetMultiSigRequest = (
  multiSigRequestId: string,
  existingRequestId: string,
  isConfirmed: boolean,
  // Nothing was changed: lets the caller offer the reset again.
  onFailed?: () => void
) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { address } = useAccount()
  const { removeMultiSigTransactionRequest } = useMultiSigs()
  const [isDeleted, setIsDeleted] = useState(false)
  const notificationSuccess = useNotificationSuccess(
    'Successfully Deleted MultiSig Request',
    'You deleted the MultiSig request successfully.'
  )

  useEffect(() => {
    if (chain && isConfirmed) {
      resetMultiSigRequest(multiSigRequestId)
        .then(() => {
          removeMultiSigTransactionRequest(multiSigRequestId)
          notificationSuccess()
          setIsDeleted(true)
        })
        .catch((error) => {
          console.error(error)
          // The server says why, such as a chain it could not read.
          toast.error('The signatures were not reset', { description: (error as Error).message })
          onFailed?.()
        })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, chain, isConfirmed, multiSigRequestId, existingRequestId])

  return isDeleted
}

export default useResetMultiSigRequest
