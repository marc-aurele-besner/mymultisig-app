import React from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

import useScheduledTransaction, { type RequestSchedule } from '../../hooks/useScheduledTransaction'
import useCancelSchedule from '../../hooks/useCancelSchedule'
import { SCHEDULE_EXECUTED_SENTINEL } from '../../utils/scheduleLookup'
import useWalletType from '../../hooks/useWalletType'
import { transactionFailureMessage } from '../../hooks/useFinalizeTransaction'
import WalletActionNotice from '../buttons/WalletActionNotice'
import { recordedChainId } from '../../utils/requestChain'
import { MultiSigTransactionRequest } from '../../models/MultiSigs'

interface ScheduledExecutionPanelProps {
  multiSigAddress: `0x${string}`
  request: MultiSigTransactionRequest
  scheduled: RequestSchedule
  thresholdReached: boolean
  // Past its validUntil: only a schedule of it is still worth showing.
  expired?: boolean
  // The request can no longer run (its owner change is out of date): nothing
  // can be scheduled or executed, but a schedule can still be cancelled.
  blocked?: boolean
}

// Timelock flow for 0.5.0 Extended wallets: when the wallet has a timelock
// delay configured, sensitive calls cannot run through the direct execute
// button — they must be scheduled with the collected signatures, wait out the
// delay, then be executed. Renders nothing when the wallet has no timelock and
// the request has no schedule.
const ScheduledExecutionPanel: React.FC<ScheduledExecutionPanelProps> = ({
  multiSigAddress,
  request,
  scheduled,
  thresholdReached,
  expired = false,
  blocked = false
}) => {
  const { walletType } = useWalletType(multiSigAddress)
  const { timelockEnabled, timelockDelay, looksSensitive, ready, schedule, sendSchedule, executeScheduled } =
    useScheduledTransaction(multiSigAddress, request, scheduled, walletType === 'extended')
  const cancellation = useCancelSchedule(multiSigAddress, scheduled.hash, recordedChainId(request))

  const { status, readyAt } = scheduled
  const isUnconfirmed = status === 'unconfirmed'
  // Live: on chain and not yet run. It may be run or cancelled from here even
  // when it cannot be tied to this request, since it is the same call.
  const isScheduled =
    (status === 'scheduled' || isUnconfirmed) && readyAt != null && readyAt !== SCHEDULE_EXECUTED_SENTINEL
  const isExecutedViaSchedule = status === 'executed'
  // A hash is out and nothing says it did not run.
  const scheduleSent = schedule.isSuccess && schedule.failure == null
  const executionSent = executeScheduled.isSuccess && executeScheduled.failure == null
  // What became of a transaction sent from here has to stay readable.
  const hasOutcome = [schedule, executeScheduled].some((tx) => tx.isError || tx.failure != null || tx.receiptUnread)
  if (walletType !== 'extended' || status === 'off') return null
  if (!hasOutcome && !timelockEnabled && !isScheduled && !isExecutedViaSchedule && !isUnconfirmed) return null
  if (!hasOutcome && expired && !isScheduled && !isExecutedViaSchedule && !isUnconfirmed) return null

  // The panel can outlast these to report a failure, but the wallet would
  // refuse another schedule.
  const canSchedule = timelockEnabled && !expired

  const nowSeconds = BigInt(Math.floor(Date.now() / 1000))
  const isReady = isScheduled && readyAt <= nowSeconds
  const formatDelay = (seconds: bigint) =>
    seconds >= 86400n ? `${Number(seconds / 86400n)} day${seconds >= 172800n ? 's' : ''}` : `${Number(seconds)} seconds`

  return (
    <div className='mt-2 flex flex-col gap-2 rounded-lg border border-border p-3'>
      <span className='text-xl font-bold text-foreground'>Timelock</span>
      {timelockEnabled && (
        <p className='text-sm text-muted-foreground'>
          This wallet enforces a {timelockDelay != null ? formatDelay(timelockDelay) : ''} timelock on sensitive calls
          (privileged self-calls and large transfers).{' '}
          {expired || isScheduled || isExecutedViaSchedule || isUnconfirmed
            ? ''
            : looksSensitive
              ? 'This request looks sensitive: a direct execution will revert — schedule it instead.'
              : 'If a direct execution reverts with SensitiveCallRequiresDelay, schedule it here.'}
        </p>
      )}

      {isUnconfirmed && (
        <p className='text-sm font-medium text-destructive'>
          A call identical to this one {isScheduled ? 'is already scheduled' : 'was already executed through the timelock'}{' '}
          (nonce {String(scheduled.nonce)}). It cannot be confirmed that it was scheduled from this request: nothing
          readable here ties the two together.{' '}
          {isScheduled
            ? 'Executing or cancelling it acts on that scheduled call, and no request in the queue will be marked as executed.'
            : 'Check the wallet history before signing or running it again.'}
        </p>
      )}

      {isUnconfirmed && !isScheduled ? null : isExecutedViaSchedule ? (
        <span className='text-sm font-semibold text-primary'>This request was executed through the timelock.</span>
      ) : status === 'checking' ? (
        <span className='text-sm text-muted-foreground'>Checking whether this request is already scheduled…</span>
      ) : status === 'failed' ? (
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-sm text-destructive'>Could not check whether this request is already scheduled.</span>
          <Button variant='outline' onClick={() => scheduled.refetch()}>
            Retry
          </Button>
        </div>
      ) : !isScheduled ? (
        canSchedule && (
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              disabled={blocked || scheduled.isStale || !thresholdReached || !ready || schedule.isPending || scheduleSent}
              onClick={() => {
                // Clear the previous attempt's notice before prompting the wallet again.
                if (schedule.isError || schedule.failure != null) schedule.reset()
                void sendSchedule()
              }}
            >
              {schedule.isPending
                ? 'Confirm in your wallet...'
                : schedule.isError || schedule.failure != null
                  ? 'Try again'
                  : 'Schedule with collected signatures'}
            </Button>
            {!thresholdReached && (
              <span className='text-xs text-muted-foreground'>
                Scheduling consumes the same {`owner signatures`} as a direct execution — reach the threshold first.
              </span>
            )}
          </div>
        )
      ) : (
        <div className='flex flex-wrap items-center gap-2'>
          <span className={`text-sm font-semibold ${isReady ? 'text-primary' : 'text-foreground'}`}>
            {blocked
              ? 'Scheduled, but it can no longer run — cancel the schedule.'
              : isReady
                ? 'The timelock has elapsed — this request can be executed.'
                : `Scheduled — executable after ${new Date(Number(readyAt) * 1000).toLocaleString()}.`}
          </span>
          {isReady && (
            <Button
              disabled={blocked || executeScheduled.isPending || executionSent}
              onClick={() => {
                if (executeScheduled.isError || executeScheduled.failure != null) executeScheduled.reset()
                executeScheduled.writeContract()
              }}
            >
              {executeScheduled.isPending
                ? 'Confirm in your wallet...'
                : executeScheduled.isError || executeScheduled.failure != null
                  ? 'Try again'
                  : 'Execute scheduled request'}
            </Button>
          )}
          {cancellation.requestId != null ? (
            <Button variant='outline' asChild>
              <Link href={`/request/${cancellation.requestId}`}>Open the cancellation request</Link>
            </Button>
          ) : (
            <Button
              variant='destructive'
              disabled={cancellation.isPending}
              onClick={() => void cancellation.queueCancellation()}
            >
              Request schedule cancellation
            </Button>
          )}
          <span className='w-full text-xs text-muted-foreground'>
            Cancelling needs the wallet&apos;s threshold: it is queued as a request for the owners to sign and execute.
          </span>
          {cancellation.error != null && <span className='text-xs text-destructive'>{cancellation.error}</span>}
        </div>
      )}

      {/* A failure the chain has since overtaken (someone else scheduled or executed) is not repeated. */}
      {schedule.failure != null && !isScheduled && !isExecutedViaSchedule && (
        <p role='alert' className='text-sm font-medium text-destructive'>
          {transactionFailureMessage[schedule.failure]} The request was not scheduled.
        </p>
      )}
      {executeScheduled.failure != null && !isExecutedViaSchedule && (
        <p role='alert' className='text-sm font-medium text-destructive'>
          {transactionFailureMessage[executeScheduled.failure]}
        </p>
      )}
      {(schedule.receiptUnread || executeScheduled.receiptUnread) && (
        <p role='status' className='text-sm text-muted-foreground'>
          The transaction was sent, but its receipt could not be read yet. It may still go through: this page keeps
          checking.
        </p>
      )}
      {schedule.isError && (
        <WalletActionNotice error={schedule.error} action='scheduling' onDismiss={() => schedule.reset()} />
      )}
      {executeScheduled.isError && (
        <WalletActionNotice error={executeScheduled.error} action='execution' onDismiss={() => executeScheduled.reset()} />
      )}
    </div>
  )
}

export default ScheduledExecutionPanel
