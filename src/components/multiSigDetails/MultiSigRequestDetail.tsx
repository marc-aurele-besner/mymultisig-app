import React, { Fragment, useState } from 'react'
import Link from 'next/link'
import { useAccount, useChainId, useChains } from 'wagmi'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { checkOwnerCalls } from '@mymultisig/protocol'
import { formatNativeAmount } from '../../utils/formatNativeAmount'
import { formatRequestDate } from '../../utils/requestDate'
import truncateAddress from '../../utils/truncateAddress'
import { useAddressLabels } from '../../states/addressBook'
import SignRequest from '../buttons/SignRequest'
import ExecuteRequest from '../buttons/ExecuteRequest'
import SignaturesLockedNotice from './SignaturesLockedNotice'
import { isOutdated, signatureCheckOf, unpairedSignatures, validSignatureCount } from '../../utils/requestSignatures'
import ApproveRequest from '../buttons/ApproveRequest'
import RevokeApproval from '../buttons/RevokeApproval'
import CancelRequestButton from './CancelRequestButton'
import ScheduledExecutionPanel from './ScheduledExecutionPanel'
import { transactionFailureMessage, type TransactionFailure } from '../../hooks/useFinalizeTransaction'
import UserOpRequestCard from './UserOpRequestCard'
import ShareRequestLink from './ShareRequestLink'
import SessionKeyGrantDetails from './SessionKeyGrantDetails'
import { decodeSessionKeyGrant } from '../../utils/sessionKeys'
import { decodeBatchSessionKeyGrants, signedBatchMode } from '../../utils/batchSessionKeyGrant'
import { isCallComplete, isMissing, isMissingValue } from '../../utils/incompleteCall'
import WalletTypeNotice from '../common/WalletTypeNotice'
import ExecutionOutcome, { ExecutionOutcomeKind } from './ExecutionOutcome'
import { isModernWallet } from '../../utils/contractVersions'
import useMultiSigRequestDetails from '../../hooks/useMultiSigRequestDetails'
import useDeleteMultiSigRequest from '../../hooks/useDeleteMultiSigRequest'
import useResetMultiSigRequest from '../../hooks/useResetMultiSigRequest'
import useMultiSigDetails from '../../hooks/useMultiSigDetails'
import useRequestApprovalState from '../../hooks/useRequestApprovalState'
import useRequestSchedule, { SCHEDULE_EXECUTED_SENTINEL } from '../../hooks/useRequestSchedule'
import useMultiSigs from '../../states/multiSigs'
import OtherChainRequest from './OtherChainRequest'
import RequestChainNotice from './RequestChainNotice'
import { isOnOtherChain, recordedChainId } from '../../utils/requestChain'

interface MultiSigRequestDetailProps {
  address: `0x${string}`
  multiSigRequestId: string
}

// Label above a value in the details grid. Hoisted so it is not re-created on
// every render of the parent.
const Detail: React.FC<{ label: string; mono?: boolean; wide?: boolean; children: React.ReactNode }> = ({
  label,
  mono = false,
  wide = false,
  children
}) => (
  <div className={cn('min-w-0', wide && 'md:col-span-2')}>
    <dt className='text-xs font-medium uppercase tracking-wider text-muted-foreground'>{label}</dt>
    <dd className={cn('mt-1 break-all text-sm text-foreground', mono && 'font-mono')}>{children}</dd>
  </div>
)

// One action: title and hint on the left, the control on the right. The
// shared buttons carry legacy `mr-8 mt-4` offsets for the old stacked layout;
// the wrapper zeroes them so the controls line up.
const ActionRow: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({
  title,
  hint,
  children
}) => (
  <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6'>
    <div className='min-w-0'>
      <p className='font-semibold text-foreground'>{title}</p>
      {hint != null && <p className='mt-0.5 text-sm text-muted-foreground'>{hint}</p>}
    </div>
    <div className='flex flex-wrap items-center gap-2 [&_button]:m-0'>{children}</div>
  </div>
)

const Callout: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className='rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm font-medium text-destructive'>
    {children}
  </div>
)

// Stands where a stored call lacks a field: nothing is filled in for it.
const Missing: React.FC<{ children?: React.ReactNode }> = ({ children = 'Missing' }) => (
  <span className='font-semibold text-destructive'>{children}</span>
)

const MultiSigRequestDetail: React.FC<MultiSigRequestDetailProps> = ({ address, multiSigRequestId }) => {
  const [isDeleted, setIsDeleted] = useState(false)
  const [isReset, setIsReset] = useState(false)
  // Amounts are shown in friendly native units by default; this flips them to raw wei.
  const [showRawAmount, setShowRawAmount] = useState(false)
  // The request whose execution is in the wallet or on its way.
  const [sendingId, setSendingId] = useState<string | null>(null)
  // The last execution sent from here that did not run.
  const [failed, setFailed] = useState<{ id: string; failure: TransactionFailure } | null>(null)
  const chainId = useChainId()
  const chain = useChains().find((c) => c.id === chainId)
  const nativeSymbol = chain?.nativeCurrency.symbol ?? 'ETH'
  const explorerUrl = chain?.blockExplorers?.default.url
  const { labelFor } = useAddressLabels(chain?.id)
  const requestDetails = useMultiSigRequestDetails(multiSigRequestId)
  const { multiSigDetails, onChainOwners } = useMultiSigDetails(
    requestDetails != null ? requestDetails.multiSigAddress : '0x',
    address
  )
  // A scheduled request's approvals are for the nonce scheduling consumed.
  const scheduled = useRequestSchedule(requestDetails != null ? requestDetails.multiSigAddress : '0x', requestDetails)
  const {
    supportsHybrid,
    txHash,
    approvedOwners,
    isValid,
    walletVersion,
    walletTypeStatus,
    retryWalletType,
    refetchApprovals
  } = useRequestApprovalState(
    requestDetails != null ? requestDetails.multiSigAddress : '0x',
    requestDetails,
    // An unconfirmed schedule may be another request's: this one is still
    // signed and approved at the current nonce.
    scheduled.status === 'unconfirmed' ? undefined : scheduled.nonce
  )

  const deleted = useDeleteMultiSigRequest(multiSigRequestId, multiSigRequestId, isDeleted)
  const { setSelectedMultiSigTransactionRequest } = useMultiSigs()
  // Owner check: prefer on-chain owners (0.5.0); fall back to address
  // being the only listed owner when the contract doesn't expose
  // getOwners (legacy wallets).
  const { address: connectedAddress } = useAccount()
  const isOwner =
    onChainOwners != null
      ? onChainOwners.map((o) => o.toLowerCase()).includes((connectedAddress ?? address).toLowerCase())
      : (connectedAddress ?? address).toLowerCase() !== '0x'

  useResetMultiSigRequest(multiSigRequestId, multiSigRequestId, isReset, () => setIsReset(false))
  if (deleted) setSelectedMultiSigTransactionRequest(null)

  if (requestDetails == null) return null

  // Everything below is read from the connected chain. An execution sent from
  // here stays mounted so that it can still be recorded.
  if (isOnOtherChain(requestDetails, chain?.id) && sendingId !== requestDetails.id)
    return <OtherChainRequest request={requestDetails} onDelete={() => setIsDeleted(true)} />

  if (multiSigDetails == null) return null
  const requestChainId = recordedChainId(requestDetails)

  // Rows stored before the API checked the call can lack parts of it. Such a
  // request is shown, but not offered for signing or running: what it does
  // cannot be shown in full.
  const callComplete = isCallComplete(requestDetails.request)
  // Older rows may hold something else than a list here.
  const storedSteps: unknown = requestDetails.request.batchSteps
  const batchSteps = Array.isArray(storedSteps) ? requestDetails.request.batchSteps : undefined
  const incomplete =
    !callComplete ||
    (storedSteps != null && (!Array.isArray(storedSteps) || storedSteps.some((step) => !isCallComplete(step))))
  // Unless the chain says nothing is scheduled, the call may be waiting in the
  // timelock or have run through it: building it again could run it twice, and
  // this row may be what the schedule is run from.
  const unscheduled = scheduled.status === 'off' || (scheduled.status === 'none' && !scheduled.isStale)
  const incompleteCallout =
    !incomplete || requestDetails.isExecuted ? null : (
      <Callout>
        Part of this request&apos;s stored call is missing, so what it does cannot be shown in full.
        {unscheduled &&
          ' It cannot be signed, approved, executed or scheduled from here. Cancel or delete it and build a new one.'}
      </Callout>
    )

  // 0.5.3 wallets: removeOwner / replaceOwner name a neighbour in the owner
  // list, so a queued request stops matching once the owners change.
  const staleOwners =
    requestDetails.isExecuted || requestDetails.isCancelled || isMissing(requestDetails.request.to)
      ? null
      : checkOwnerCalls({
          version: multiSigDetails.version,
          wallet: requestDetails.multiSigAddress,
          owners: onChainOwners,
          call: requestDetails.request
        })
  const staleCallout =
    staleOwners == null ? null : (
      <Callout>
        {staleOwners.blocking ? staleOwners.message : `One step of this batch would fail. ${staleOwners.message}`}
      </Callout>
    )

  // UserOp requests render a dedicated card (personal_sign votes, on-chain
  // approveHash(userOpSigningHash), bundler submit). The classic multisig
  // card below is skipped entirely so the two flows don't conflate.
  if (requestDetails.request.mode === 'userop') {
    return (
      <Fragment>
        <ShareRequestLink requestId={multiSigRequestId} />
        {requestChainId == null && !requestDetails.isExecuted && (
          <div className='mt-4'>
            <RequestChainNotice requestChainId={requestChainId} />
          </div>
        )}
        {staleCallout != null && <div className='mt-4'>{staleCallout}</div>}
        {incompleteCallout != null && <div className='mt-4'>{incompleteCallout}</div>}
        <UserOpRequestCard
          request={requestDetails}
          threshold={multiSigDetails.threshold}
          onDelete={() => setIsDeleted(true)}
          onReset={() => setIsReset(true)}
          blocked={staleOwners?.blocking}
          incomplete={incomplete}
        />
      </Fragment>
    )
  }

  // Off-chain ECDSA signers and on-chain approvers both count toward the
  // threshold (the contract counts approvals first, then signatures, and
  // refuses double votes).
  // A confirmed schedule used these signatures itself.
  const closed = requestDetails.isExecuted || requestDetails.isCancelled
  const signatureCheck =
    closed || scheduled.status === 'scheduled' || scheduled.status === 'executed'
      ? undefined
      : signatureCheckOf(requestDetails)
  const outdated = isOutdated(signatureCheck)
  const staleSigners = new Set(
    (signatureCheck?.status === 'stale'
      ? signatureCheck.staleSigners
      : signatureCheck?.status === 'spent'
        ? requestDetails.ownerSigners
        : []
    ).map((s) => s.toLowerCase())
  )
  const signerSet = new Set(requestDetails.ownerSigners.map((s) => s.toLowerCase()).filter((s) => !staleSigners.has(s)))
  const approverSet = new Set(approvedOwners.map((s) => s.toLowerCase()))
  const combined = new Set([...signerSet, ...approverSet])
  const hasSigned = signerSet.has(address.toLowerCase())
  const hasApproved = approverSet.has(address.toLowerCase())
  // A stale request with a signature nobody signed for is reset before it runs.
  const thresholdReached =
    combined.size >= multiSigDetails.threshold && !(outdated && unpairedSignatures(requestDetails) > 0)
  // isValidSignature preflight: only block execution on an explicit false from
  // a wallet that supports it (older wallets can't answer).
  const preflightBlocked = supportsHybrid && thresholdReached && isValid === false
  const batchResults = requestDetails.request.batchResults
  const modern = isModernWallet(walletVersion)
  // 0.5.0 request metadata: signatures die past validUntil (SignatureExpired),
  // and operation 1 runs the payload as a DELEGATECALL on the wallet itself.
  const validUntil = requestDetails.request.validUntil
  const hasExpiry = validUntil != null && validUntil !== '' && validUntil !== '0'
  const isExpired = hasExpiry && Number(validUntil) * 1000 < Date.now()
  const isDelegateCall = requestDetails.request.operation === '1'
  const txnNonce = requestDetails.request.txnNonce
  const hasPinnedNonce = txnNonce != null && txnNonce !== ''

  // Loaded without its raw signatures (the viewer is not a signed-in owner):
  // counts still come from ownerSigners, but nothing can be signed, executed
  // or scheduled from this copy.
  const signaturesRedacted = requestDetails.signaturesRedacted === true
  const offChainCount = validSignatureCount(requestDetails, signatureCheck)
  const approvalCount = supportsHybrid ? combined.size : offChainCount
  const approvalsNeeded = multiSigDetails.threshold
  const approvalsFilled = Math.min(approvalCount, approvalsNeeded)
  const breakdown = supportsHybrid
    ? `${signerSet.size} off-chain signature${signerSet.size === 1 ? '' : 's'} · ${approverSet.size} on-chain approval${
        approverSet.size === 1 ? '' : 's'
      }`
    : `${offChainCount} signature${offChainCount === 1 ? '' : 's'}`

  // Address-book label for an address, or "This multisig" for self-calls.
  const nameFor = (addr: string): string | undefined =>
    isMissing(addr)
      ? undefined
      : (labelFor(addr) ??
        (addr.toLowerCase() === requestDetails.multiSigAddress.toLowerCase() ? 'This multisig' : undefined))
  const targetName = nameFor(requestDetails.request.to)
  const targetLabel = isMissing(requestDetails.request.to)
    ? 'a missing target'
    : targetName != null
      ? `${targetName} (${truncateAddress(requestDetails.request.to)})`
      : truncateAddress(requestDetails.request.to)

  // Executed requests split three ways: the wallet's inner call reverted
  // (TxFailure — nonce used, nothing sent), a best-effort batch with some
  // failed steps, or a clean success.
  const failedSteps = batchResults?.filter((r) => !r.success).length ?? 0
  const executionOutcome: ExecutionOutcomeKind = !requestDetails.isSuccessful
    ? 'failed'
    : failedSteps > 0
      ? 'partial'
      : 'success'
  // A grant is read against the call's value too, so an incomplete call stays raw.
  const grant = callComplete ? decodeSessionKeyGrant(requestDetails.request) : null
  const batchGrants = decodeBatchSessionKeyGrants(requestDetails)
  const batchMode = signedBatchMode(requestDetails)
  const grantDetails = (stepGrant: (typeof batchGrants)[number]) => (
    <SessionKeyGrantDetails
      grant={stepGrant.grant}
      multiSigAddress={requestDetails.multiSigAddress}
      value={stepGrant.value}
      data={stepGrant.data}
      executed={requestDetails.isExecuted}
    />
  )
  const hasValue = !isMissingValue(requestDetails.request.value) && String(requestDetails.request.value) !== '0'
  const submittedOn = formatRequestDate(requestDetails.dateSubmitted)

  // The chain has the schedule: nothing left to sign or to execute directly,
  // whatever the queue says about the request (a cascade can cancel it).
  const isScheduled = scheduled.status === 'scheduled'
  const isSpent = isScheduled || scheduled.status === 'executed'
  // Whether it is scheduled is not known (yet): a reset could throw away what
  // ties the request to its schedule, so it is neither advised nor offered.
  const scheduleUnknown =
    scheduled.status === 'failed' ||
    scheduled.status === 'checking' ||
    (scheduled.status === 'none' && scheduled.isStale)
  const isUnconfirmed = scheduled.status === 'unconfirmed'
  const unconfirmedLabel = scheduled.readyAt === SCHEDULE_EXECUTED_SENTINEL ? 'May be executed' : 'May be scheduled'
  // ExecuteRequest records the execution from the receipt. The nonce (and with
  // an admin call the owners or threshold) changes on chain before that, so
  // nothing read from the chain may unmount it once it has sent.
  const isSending = sendingId === requestDetails.id

  const statusLabel = requestDetails.isExecuted
    ? executionOutcome === 'failed'
      ? 'Failed'
      : executionOutcome === 'partial'
        ? 'Partially failed'
        : 'Executed'
    : isScheduled
      ? 'Scheduled'
      : scheduled.status === 'executed'
        ? 'Executed'
        : requestDetails.isCancelled
          ? 'Cancelled'
          : isUnconfirmed
            ? unconfirmedLabel
            : isExpired
              ? 'Expired'
              : staleOwners?.blocking
                ? 'Out of date'
                : incomplete
                  ? 'Incomplete'
                  : outdated && !thresholdReached
                    ? signatureCheck?.status === 'spent'
                      ? 'Nonce already used'
                      : 'Needs signing again'
                    : thresholdReached
                      ? 'Ready to execute'
                      : 'Collecting signatures'
  const statusClass =
    requestDetails.isExecuted && executionOutcome === 'failed'
      ? 'bg-destructive/15 text-destructive'
      : requestDetails.isExecuted && executionOutcome === 'partial'
        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
        : requestDetails.isExecuted ||
            isSpent ||
            (thresholdReached && !isExpired && !requestDetails.isCancelled && !staleOwners?.blocking && !incomplete)
          ? 'bg-primary text-primary-foreground'
          : isExpired
            ? 'bg-destructive/15 text-destructive'
            : 'border border-border text-muted-foreground'

  return (
    <Fragment>
      <ShareRequestLink requestId={multiSigRequestId} />

      <section className='mt-4 w-full overflow-hidden rounded-xl border border-border bg-card'>
        <header className='flex flex-wrap items-start justify-between gap-4 p-5 md:p-6'>
          <div className='min-w-0'>
            {submittedOn != null && (
              <p className='font-mono text-xs uppercase tracking-wider text-muted-foreground'>
                Submitted {submittedOn}
              </p>
            )}
            <h3 className='mt-1 break-words font-display text-2xl font-bold text-foreground'>
              {requestDetails.description}
            </h3>
          </div>
          <span className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-semibold', statusClass)}>
            {statusLabel}
          </span>
        </header>

        <div className='border-t border-border p-5 md:p-6'>
          <div className='flex flex-wrap items-baseline justify-between gap-2'>
            <p className='text-sm font-semibold text-foreground'>Approvals</p>
            <p className='font-mono text-sm text-foreground'>
              {approvalCount} / {approvalsNeeded}
            </p>
          </div>
          <div className='mt-3 flex gap-1.5' aria-hidden>
            {Array.from({ length: Math.max(approvalsNeeded, 1) }, (_, i) => (
              <span
                key={i}
                className={cn(
                  'h-2 flex-1 rounded-full transition-colors duration-500',
                  i < approvalsFilled ? 'bg-primary' : 'bg-muted'
                )}
              />
            ))}
          </div>
          <p className='mt-2 text-sm text-muted-foreground'>{breakdown}</p>
        </div>

        <dl className='grid gap-x-8 gap-y-5 border-t border-border p-5 md:grid-cols-2 md:p-6'>
          <Detail label='Target'>
            {targetName != null && <span className='block font-semibold'>{targetName}</span>}
            <span className={cn('block font-mono', targetName != null && 'mt-0.5 text-xs text-muted-foreground')}>
              {isMissing(requestDetails.request.to) ? <Missing /> : requestDetails.request.to}
            </span>
          </Detail>
          <Detail label='Value' mono={showRawAmount}>
            <span className='block'>
              {isMissingValue(requestDetails.request.value) ? (
                <Missing />
              ) : showRawAmount ? (
                `${requestDetails.request.value} wei`
              ) : (
                formatNativeAmount(requestDetails.request.value, nativeSymbol)
              )}
            </span>
            <button
              type='button'
              className='mt-1 text-xs font-medium text-primary hover:underline'
              onClick={() => setShowRawAmount((raw) => !raw)}
            >
              {showRawAmount ? 'Back to friendly view' : 'Show raw amount (wei)'}
            </button>
          </Detail>
          <Detail label='Tx. gas' mono>
            {requestDetails.request.txnGas}
          </Detail>
          {hasPinnedNonce && (
            <Detail label='Pinned nonce' mono>
              {txnNonce}
            </Detail>
          )}
          {hasExpiry && (
            <Detail label='Signatures expire'>
              <span className={cn(isExpired && 'font-semibold text-destructive')}>
                {new Date(Number(validUntil) * 1000).toLocaleString()}
                {isExpired ? ' — expired' : ''}
              </span>
            </Detail>
          )}
          {isDelegateCall && (
            <Detail label='Operation' wide>
              DELEGATECALL (runs in the wallet’s own storage context)
            </Detail>
          )}
          {batchSteps != null && batchSteps.length > 0 && batchMode === 'atomic' && (
            <Detail label='Batch mode' wide>
              Atomic — the first failing step reverts every step
            </Detail>
          )}
          {grant == null && (
            <Detail label='Data' mono wide>
              <span className='block max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3'>
                {isMissing(requestDetails.request.data) ? <Missing /> : requestDetails.request.data}
              </span>
            </Detail>
          )}
        </dl>

        {grant != null && (
          <div className='border-t border-border p-5 md:p-6'>
            <SessionKeyGrantDetails
              grant={grant}
              multiSigAddress={requestDetails.multiSigAddress}
              value={requestDetails.request.value}
              data={requestDetails.request.data}
              executed={requestDetails.isExecuted}
            />
          </div>
        )}

        {batchSteps != null && batchSteps.length > 0 && (
          <div className='border-t border-border p-5 md:p-6'>
            <p className='text-sm font-semibold text-foreground'>Batch steps</p>
            {batchMode != null && (
              <p className='mt-0.5 text-sm text-muted-foreground'>
                {batchMode === 'atomic'
                  ? 'Steps run in order; a failed step reverts every step.'
                  : 'Steps run in order; a failed step does not revert the others.'}
              </p>
            )}
            <ol className='mt-3 flex flex-col gap-2'>
              {batchSteps.map((stored, i) => {
                // A stored step can be empty altogether.
                const step = stored ?? ({} as Partial<typeof stored>)
                const name = isMissing(step.to) ? undefined : nameFor(step.to!)
                const result = batchResults?.[i]
                const stepGrant = batchGrants.find((g) => g.listed && g.index === i)
                return (
                  <li
                    key={i}
                    className='flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border px-3 py-2 text-sm'
                  >
                    <span className='font-mono text-muted-foreground'>#{i + 1}</span>
                    {name != null && <span className='font-semibold text-foreground'>{name}</span>}
                    {isMissing(step.to) ? (
                      <Missing>Target missing</Missing>
                    ) : (
                      <span className='break-all font-mono text-foreground'>{step.to}</span>
                    )}
                    {isMissingValue(step.value) ? (
                      <Missing>value missing</Missing>
                    ) : (
                      <span className='text-muted-foreground'>
                        value {showRawAmount ? `${step.value} wei` : formatNativeAmount(step.value!, nativeSymbol)}
                      </span>
                    )}
                    {isMissing(step.data) && <Missing>data missing</Missing>}
                    {result != null && (
                      <span className={cn('font-semibold', result.success ? 'text-primary' : 'text-destructive')}>
                        {result.success
                          ? 'succeeded'
                          : `failed${result.returnData !== '0x' ? ` (${result.returnData})` : ''}`}
                      </span>
                    )}
                    {stepGrant != null && (
                      <div className='mt-2 w-full border-t border-border pt-3'>{grantDetails(stepGrant)}</div>
                    )}
                  </li>
                )
              })}
            </ol>
          </div>
        )}

        {/* Grants the step list does not show: the request stores no steps, or others than it signs. */}
        {batchGrants
          .filter((g) => !g.listed)
          .map((g) => (
            <div key={g.index} className='border-t border-border p-5 md:p-6'>
              <p className='mb-2 font-mono text-xs uppercase tracking-wider text-muted-foreground'>
                Batch step #{g.index + 1}, read from the signed calldata
              </p>
              {grantDetails(g)}
            </div>
          ))}

        {requestDetails.isExecuted ? (
          <div className='border-t border-border p-5 md:p-6'>
            <ExecutionOutcome
              outcome={executionOutcome}
              dateExecuted={requestDetails.dateExecuted}
              valueLabel={hasValue ? formatNativeAmount(requestDetails.request.value, nativeSymbol) : undefined}
              targetLabel={targetLabel}
              multiSigAddress={requestDetails.multiSigAddress}
              executionTxHash={requestDetails.request.executionTxHash}
              explorerUrl={explorerUrl}
              failedSteps={failedSteps}
              totalSteps={batchSteps?.length}
            />
          </div>
        ) : (
          <Fragment>
            <div className='flex flex-col gap-6 border-t border-border p-5 md:p-6'>
              {requestChainId == null && <RequestChainNotice requestChainId={requestChainId} />}
              {isExpired && !isSpent && !isSending && (
                <Callout>
                  This request&apos;s signatures expired on {new Date(Number(validUntil) * 1000).toLocaleString()}. The
                  wallet refuses them (SignatureExpired).
                  {!scheduleUnknown &&
                    !isUnconfirmed &&
                    !incomplete &&
                    ' Reset the signatures and collect them again with a new deadline.'}
                </Callout>
              )}
              {!isSending && staleCallout}
              {!isSending && incompleteCallout}
              {!isSending && signatureCheck?.status === 'stale' && (
                <Callout>
                  The wallet nonce has moved since this request was signed, for example because another request was
                  scheduled. The wallet no longer accepts {staleSigners.size === 1 ? 'a signature' : 'signatures'}{' '}
                  collected here: it needs signing again.
                  {!scheduleUnknown &&
                    !isUnconfirmed &&
                    !incomplete &&
                    ' Reset the signatures, then collect them again.'}
                </Callout>
              )}
              {!isSending && signatureCheck?.status === 'spent' && (
                <Callout>
                  This request is pinned to nonce {txnNonce}, which the wallet has already used, so it cannot run.
                  Signing again will not help: delete it and build a new one.
                </Callout>
              )}
              {!isSending && signatureCheck?.status === 'unknown' && (
                <Callout>
                  Could not tell whether the collected signatures still verify on chain. Nothing was changed; reload to
                  try again.
                </Callout>
              )}
              {failed?.id === requestDetails.id && (
                <Callout>{transactionFailureMessage[failed.failure]} The request is still open.</Callout>
              )}
              {/* On-chain approvals and the timelock stay hidden until the type is known. */}
              <WalletTypeNotice status={walletTypeStatus} onRetry={retryWalletType} />
              {/* Waits for the schedule lookup: a scheduled request's approvals fail at the current nonce. */}
              {(isSending ||
                (thresholdReached &&
                  !isExpired &&
                  !isSpent &&
                  scheduled.status !== 'checking' &&
                  !staleOwners?.blocking &&
                  !incomplete)) && (
                <ActionRow
                  title='Execute this request'
                  hint={preflightBlocked || isSending ? undefined : 'Enough approvals are collected.'}
                >
                  {signaturesRedacted ? (
                    <SignaturesLockedNotice
                      isOwner={isOwner}
                      requestId={requestDetails.id}
                      unverified={requestDetails.signaturesUnverified}
                    />
                  ) : preflightBlocked && !isSending ? (
                    scheduleUnknown ? (
                      <Fragment>
                        <Callout>
                          The wallet rejects the collected approvals at its current nonce, and whether this request is
                          already scheduled could not be checked yet. Keep the signatures until it is.
                        </Callout>
                        <Button variant='outline' onClick={() => scheduled.refetch()}>
                          Retry
                        </Button>
                      </Fragment>
                    ) : (
                      <Callout>
                        {isUnconfirmed
                          ? 'The wallet rejects the collected approvals at its current nonce. Read the timelock notice below before collecting new ones.'
                          : 'The wallet rejects the collected approvals (owners may have changed or the nonce moved). Reset the signatures and collect them again.'}
                      </Callout>
                    )
                  ) : (
                    <ExecuteRequest
                      key={requestDetails.id}
                      multiSigAddress={requestDetails.multiSigAddress}
                      args={requestDetails.request}
                      requestDetails={requestDetails}
                      existingRequestId={requestDetails.id}
                      showWalletTypeNotice={false}
                      onSendingChange={(sending) => {
                        setSendingId(sending ? requestDetails.id : null)
                        if (sending) setFailed(null)
                      }}
                      onFailure={(failure) => setFailed({ id: requestDetails.id, failure })}
                    />
                  )}
                </ActionRow>
              )}
              {/* Stays mounted for the same reason: it records executeScheduled. */}
              {modern && (
                <ScheduledExecutionPanel
                  key={requestDetails.id}
                  multiSigAddress={requestDetails.multiSigAddress}
                  request={requestDetails}
                  scheduled={scheduled}
                  expired={isExpired}
                  thresholdReached={thresholdReached && !signaturesRedacted}
                  // Stale signatures (another schedule or execution took their nonce)
                  // cannot be scheduled either. A scheduled request's own are spent.
                  // A call already scheduled can still be run or cancelled.
                  blocked={staleOwners?.blocking || (!isSpent && !isUnconfirmed && (preflightBlocked || incomplete))}
                />
              )}
              {!isSpent && (
                <Fragment>
                  <ActionRow
                    title='Sign this request'
                    hint={
                      hasSigned || hasApproved || outdated || incomplete
                        ? undefined
                        : 'Off-chain signature, no gas. Saved for the other owners.'
                    }
                  >
                    {hasSigned ? (
                      <span className='text-sm font-semibold text-primary'>You already signed this request</span>
                    ) : hasApproved ? (
                      <span className='text-sm text-muted-foreground'>
                        You approved on-chain; a signature would be a duplicate vote
                      </span>
                    ) : incomplete ? (
                      <span className='text-sm text-muted-foreground'>Part of its stored call is missing</span>
                    ) : outdated ? (
                      // A new signature would be stored beside the refused ones.
                      <span className='text-sm text-muted-foreground'>
                        {signatureCheck?.status === 'spent'
                          ? 'Its nonce is already used'
                          : 'Reset the signatures before signing again'}
                      </span>
                    ) : signaturesRedacted ? (
                      <SignaturesLockedNotice
                        isOwner={isOwner}
                        requestId={requestDetails.id}
                        unverified={requestDetails.signaturesUnverified}
                      />
                    ) : (
                      <SignRequest
                        multiSigAddress={requestDetails.multiSigAddress}
                        args={requestDetails.request}
                        description={requestDetails.description}
                        requestDetails={requestDetails}
                        existingRequestId={requestDetails.id}
                        showWalletTypeNotice={false}
                      />
                    )}
                  </ActionRow>
                  {supportsHybrid &&
                    txHash != null &&
                    !incomplete &&
                    !hasApproved &&
                    !hasSigned &&
                    signatureCheck?.status !== 'spent' && (
                      <ActionRow
                        title='Or approve on-chain'
                        hint='Sends a transaction from your wallet, so it costs gas.'
                      >
                        <ApproveRequest
                          multiSigAddress={requestDetails.multiSigAddress}
                          txHash={txHash}
                          requestChainId={requestChainId}
                          onApproved={() => refetchApprovals()}
                        />
                      </ActionRow>
                    )}
                  {modern && txHash != null && hasApproved && (
                    <ActionRow title='Withdraw your approval'>
                      <RevokeApproval
                        multiSigAddress={requestDetails.multiSigAddress}
                        txHash={txHash}
                        requestChainId={requestChainId}
                        onRevoked={() => refetchApprovals()}
                      />
                    </ActionRow>
                  )}
                </Fragment>
              )}
            </div>

            <div className='flex flex-col gap-6 border-t border-border bg-muted/20 p-5 md:p-6'>
              <p className='text-xs font-medium uppercase tracking-wider text-muted-foreground'>Manage</p>
              {!isSpent && !scheduleUnknown && !isSending && (
                <ActionRow title='Clear signatures' hint='Removes every collected signature so owners sign again.'>
                  <Button variant='outline' onClick={() => setIsReset(true)}>
                    Reset signatures
                  </Button>
                </ActionRow>
              )}
              {isOwner && !requestDetails.isCancelled && (
                <ActionRow
                  title='Cancel this request'
                  hint={
                    isScheduled
                      ? 'Only changes the queue: the schedule stays on-chain until it is executed or cancelled above.'
                      : 'Marks it inactive and wipes signatures on later-nonce requests in the queue.'
                  }
                >
                  <CancelRequestButton
                    multiSigRequestId={multiSigRequestId}
                    existingRequestId={multiSigRequestId}
                    description={requestDetails.description}
                  />
                </ActionRow>
              )}
              {!isOwner && (
                <p className='text-sm text-muted-foreground'>Only owners of this wallet can cancel this request.</p>
              )}
              <ActionRow
                title='Delete this request'
                hint={
                  isScheduled
                    ? 'Removes it for every owner. The on-chain schedule stays, but it can no longer be run from here.'
                    : 'Removes it from the queue for every owner.'
                }
              >
                <Button variant='destructive' onClick={() => setIsDeleted(true)}>
                  Delete
                </Button>
              </ActionRow>
            </div>
          </Fragment>
        )}
      </section>
    </Fragment>
  )
}

export default MultiSigRequestDetail
