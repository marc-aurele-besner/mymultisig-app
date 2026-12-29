import React, { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { MultiSigExecTransactionArgs, MultiSigTransactionRequest } from '../../models/MultiSigs'
import useExecTransaction from '../../hooks/useExecTransaction'
import type { TransactionFailure } from '../../hooks/useFinalizeTransaction'
import WalletActionNotice from './WalletActionNotice'
import WalletTypeNotice from '../common/WalletTypeNotice'

interface ExecuteRequestProps {
  multiSigAddress: `0x${string}`
  args: MultiSigExecTransactionArgs
  requestDetails: MultiSigTransactionRequest
  existingRequestId: string
  // False where the surrounding view already explains an unknown wallet type.
  showWalletTypeNotice?: boolean
  // True from the wallet prompt until the transaction is known not to have run.
  // This component records the execution from the receipt, so its parent must
  // keep it mounted while this is true.
  onSendingChange?: (sending: boolean) => void
  // The transaction reverted, or was replaced by another call. The parent says
  // so: it may no longer render this component afterwards.
  onFailure?: (failure: TransactionFailure) => void
}

const ExecuteRequest: React.FC<ExecuteRequestProps> = ({
  multiSigAddress,
  args,
  requestDetails,
  existingRequestId,
  showWalletTypeNotice = true,
  onSendingChange,
  onFailure
}) => {
  const {
    preparationError,
    preparationIsError,
    error,
    isError,
    isPending,
    isSuccess,
    writeContract,
    reset,
    isReady,
    walletTypeStatus,
    retryWalletType,
    failure,
    receiptUnread
  } = useExecTransaction(
    args,
    multiSigAddress,
    requestDetails,
    existingRequestId
  )

  // A hash is out and nothing says it did not run.
  const sent = isSuccess && failure == null
  const sending = isPending || sent
  useEffect(() => {
    onSendingChange?.(sending)
    // The parent's callback is recreated per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending])
  useEffect(() => {
    if (failure != null) onFailure?.(failure)
    // As above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failure])

  const errorReason =
    preparationError != null && typeof preparationError === 'object' && 'reason' in preparationError
      ? String((preparationError as { reason?: string }).reason)
      : String(preparationError)

  if (preparationIsError) {
    return (
      <div className="flex w-full flex-col gap-2">
        <p className="pt-2 text-lg font-bold text-foreground">There was an error preparing the transaction.</p>
        <Textarea readOnly value={errorReason} className="w-full text-destructive" />
        <Button variant="default" className="mr-8 mt-4" onClick={() => reset()}>
          Reset
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <Button
        variant="default"
        onClick={() => {
          // Clear the previous attempt's notice before prompting the wallet again.
          if (isError || failure != null) reset()
          writeContract()
        }}
        disabled={!isReady || isPending || sent}
      >
        {isPending ? 'Confirm in your wallet…' : isError || failure != null ? 'Try again' : 'Execute transaction request'}
      </Button>
      {receiptUnread && (
        <p role='status' className='max-w-sm text-sm text-muted-foreground'>
          The transaction was sent, but its receipt could not be read yet. It may still go through: this page keeps
          checking.
        </p>
      )}
      {showWalletTypeNotice && <WalletTypeNotice status={walletTypeStatus} onRetry={retryWalletType} />}
      {isError && <WalletActionNotice error={error} action="execution" onDismiss={() => reset()} />}
    </div>
  )
}

export default ExecuteRequest
