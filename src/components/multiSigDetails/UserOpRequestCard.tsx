import React, { Fragment } from 'react'
import Link from 'next/link'
import { useAccount, useChainId, useChains } from 'wagmi'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

import SubmitUserOpRequest from '../buttons/SubmitUserOpRequest'
import SignUserOp from '../buttons/SignUserOp'
import ApproveUserOpRequest from '../buttons/ApproveUserOpRequest'
import RevokeUserOpApproval from '../buttons/RevokeUserOpApproval'
import CancelRequestButton from './CancelRequestButton'
import SignaturesLockedNotice from './SignaturesLockedNotice'
import SessionKeyGrantDetails from './SessionKeyGrantDetails'
import { decodeUserOpSessionKeyGrant } from '../../utils/userOpSessionKeyGrant'
import { readStoredUserOp } from '../../utils/storedUserOp'
import useMultiSigDetails from '../../hooks/useMultiSigDetails'
import useAdvancedFeatures from '../../hooks/useAdvancedFeatures'
import useEntryPointNonce from '../../hooks/useEntryPointNonce'
import useUserOpApprovalState from '../../hooks/useUserOpApprovalState'
import useUserOpDigest from '../../hooks/useUserOpDigest'
import useBundlerConfig from '../../states/bundlerConfig'
import { MultiSigTransactionRequest } from '../../models/MultiSigs'
import { formatRequestDate } from '../../utils/requestDate'
import { useAddressLabels } from '../../states/addressBook'
import { recordedChainId } from '../../utils/requestChain'
import { isCallComplete, isMissing, isMissingValue } from '../../utils/incompleteCall'

interface UserOpRequestCardProps {
  request: MultiSigTransactionRequest
  threshold: number
  onDelete: () => void
  onReset: () => void
  // The request can no longer run (its owner change is out of date), so it
  // must not reach the bundler: the op would revert and still cost gas.
  blocked?: boolean
  // Part of the stored call is missing: it must not be signed, approved or sent.
  incomplete?: boolean
}

// Dedicated card for a UserOp request. The standard request detail view
// already covers the multisig path; this card mirrors its layout but uses
// personal_sign votes, on-chain approveHash(userOpSigningHash), and the
// bundler-submit flow. The page approves the operation it shows: only a hash
// derived on chain from a stored op that is that call can be approved, counted
// or sent. The stored hashes are compared with the derived ones; a stored hash
// that differs can only be withdrawn.
const UserOpRequestCard: React.FC<UserOpRequestCardProps> = ({
  request,
  threshold,
  onDelete,
  onReset,
  blocked = false,
  incomplete = false
}) => {
  const { address } = useAccount()
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const explorerUrl = chain?.blockExplorers?.default?.url
  const { labelFor } = useAddressLabels(chain?.id)
  const targetName = isMissing(request.request.to) ? undefined : labelFor(request.request.to)
  const { multiSigDetails } = useMultiSigDetails(request.multiSigAddress, address || '0x')
  const { supportsAdvanced, entryPoint } = useAdvancedFeatures(request.multiSigAddress)
  const { nonce: entryPointNonce } = useEntryPointNonce(entryPoint, request.multiSigAddress)
  const stored = readStoredUserOp(request)
  const digest = useUserOpDigest(request.multiSigAddress, entryPoint, stored.status === 'ok' ? stored.op : undefined)
  const storedHash = request.request.userOpSigningHash
  const differs = (kept: string | undefined, derived: string | undefined) =>
    kept != null && derived != null && kept.toLowerCase() !== derived.toLowerCase()
  const opHashDiffers = differs(request.request.userOpHash, digest.userOpHash)
  const signingHashDiffers = differs(storedHash, digest.signingHash)
  const hashDiffers = opHashDiffers || signingHashDiffers
  const verifiedHash = hashDiffers ? undefined : digest.signingHash
  const mismatch = hashDiffers || (stored.status !== 'ok' && stored.status !== 'missing')
  const derivedApprovals = useUserOpApprovalState(request.multiSigAddress, digest.signingHash)
  const storedApprovals = useUserOpApprovalState(request.multiSigAddress, storedHash)
  const refetchApprovals = () => {
    void derivedApprovals.refetchApprovals()
    void storedApprovals.refetchApprovals()
  }
  const getBundlerUrl = useBundlerConfig((s) => s.getBundlerUrl)
  const getPaymasterUrl = useBundlerConfig((s) => s.getPaymasterUrl)
  const cfgBundlerUrl = chainId != null ? getBundlerUrl(chainId) : undefined
  const cfgPaymasterUrl = chainId != null ? getPaymasterUrl(chainId) : undefined
  const bundlerUrl = request.request.bundlerUrl ?? cfgBundlerUrl
  const paymasterUrl = request.request.paymasterUrl ?? cfgPaymasterUrl

  // Stored signatures cover the stored hash, so they count only once it is the
  // derived one.
  const signaturesCount = verifiedHash != null && storedHash != null
  const signerSet = new Set(signaturesCount ? request.ownerSigners.map((s) => s.toLowerCase()) : [])
  const approverSet = new Set(verifiedHash != null ? derivedApprovals.approvedOwners.map((s) => s.toLowerCase()) : [])
  const combined = new Set([...signerSet, ...approverSet])
  const hasSigned = address != null && signerSet.has(address.toLowerCase())
  const hasApproved = address != null && approverSet.has(address.toLowerCase())
  const thresholdReached = verifiedHash != null && combined.size >= threshold
  const approvedByMe = (owners: string[]) =>
    address != null && owners.some((o) => o.toLowerCase() === address.toLowerCase())
  // Hashes the connected owner has approved, whether or not they still match.
  const revocable = [
    ...new Set(
      [
        approvedByMe(derivedApprovals.approvedOwners) ? digest.signingHash : undefined,
        approvedByMe(storedApprovals.approvedOwners) ? storedHash : undefined
      ].flatMap((hash) => (hash != null ? [hash.toLowerCase() as `0x${string}`] : []))
    )
  ]
  // A first signature is over a UserOp built from what is shown. Adding to
  // stored ones needs them to be for this op.
  const canSign = !incomplete && !mismatch && (request.signatures.length === 0 || verifiedHash != null)
  const receipt = request.request.userOpReceipt
  // Loaded without raw signatures (viewer is not a signed-in owner): the
  // UserOp can be neither signed nor sent from this copy.
  const signaturesRedacted = request.signaturesRedacted === true
  const isOwner =
    address != null && (multiSigDetails?.owners ?? []).some((o) => o.toLowerCase() === address.toLowerCase())

  const row = (label: string, value: React.ReactNode) => (
    <div key={label} className='flex flex-wrap items-center gap-2'>
      <span className='px-2 pt-2 text-xl font-bold text-foreground'>{label}</span>
      <span className='px-2 pt-2 text-lg font-bold text-foreground'>{value}</span>
    </div>
  )

  const hashRow = (label: string, hash: string | undefined) =>
    hash != null && (
      <div className='flex flex-wrap items-start gap-2 px-2 pt-2'>
        <span className='text-xl font-bold text-foreground'>{label}</span>
        <span className='break-all font-mono text-sm text-foreground'>{hash}</span>
      </div>
    )

  if (multiSigDetails == null) return null

  const grant = verifiedHash != null && isCallComplete(request.request) ? decodeUserOpSessionKeyGrant(request) : null
  // Where what the op runs is not evident from the rows above, show it raw.
  const storedCallData = request.request.userOpJson?.callData
  const showStoredCallData =
    storedCallData != null &&
    (stored.status !== 'ok' || (grant == null && decodeUserOpSessionKeyGrant(request) != null))

  const problem = mismatch
    ? {
        sender: 'The stored UserOp is for another account than this multisig.',
        call: 'The stored UserOp does not make the call shown here (target, value and data).',
        unreadable: 'The stored UserOp cannot be read.',
        missing: '',
        ok: `The stored ${opHashDiffers ? 'UserOp' : 'signing'} hash differs from the hash of this UserOp.`
      }[stored.status] + ' It cannot be signed, approved or sent. Cancel or delete it and build a new one.'
    : stored.status === 'missing'
      ? 'This request stores no UserOp, so there is nothing to approve on-chain or send.' +
        (request.signatures.length > 0 ? ' Reset the signatures, then sign again.' : '')
      : verifiedHash != null
        ? null
        : entryPoint == null
          ? 'No on-chain approval yet: the EntryPoint of this wallet is not known.'
          : digest.failed === 'entryPoint'
            ? 'Could not read the UserOp hash from the EntryPoint (no contract there on this network, or the RPC call failed), so it cannot be approved or sent.'
            : digest.failed === 'wallet'
              ? 'Could not read the signing hash from the wallet, so this UserOp cannot be approved or sent.'
              : 'Checking the signing hash of this UserOp…'

  return (
    <Fragment>
      <div className='mt-4 rounded-lg border border-border p-4'>
        {row('Description', request.description)}
        {row('Submitted date', formatRequestDate(request.dateSubmitted) ?? '—')}
        {row(
          'Target',
          targetName != null ? (
            <span>
              <span className='font-semibold'>{targetName}</span>{' '}
              <span className='break-all font-mono text-muted-foreground'>{request.request.to}</span>
            </span>
          ) : isMissing(request.request.to) ? (
            'Missing'
          ) : (
            request.request.to
          )
        )}
        {grant == null ? (
          <div className='flex flex-wrap items-start gap-2'>
            <span className='px-2 pt-2 text-xl font-bold text-foreground'>Data</span>
            <Textarea
              readOnly
              value={isMissing(request.request.data) ? 'Missing' : request.request.data}
              className='min-h-[80px] flex-1'
            />
          </div>
        ) : (
          <div className='px-2 pt-4'>
            <SessionKeyGrantDetails
              grant={grant}
              multiSigAddress={request.multiSigAddress}
              value={request.request.value}
              data={request.request.data}
              executed={request.isExecuted}
            />
          </div>
        )}
        {row('Value', isMissingValue(request.request.value) ? 'Missing' : request.request.value)}
        {row('Tx. Gas', request.request.txnGas)}
        {row('Mode', 'UserOp via bundler (ERC-4337)')}
        {supportsAdvanced && entryPoint != null && row('EntryPoint', entryPoint)}
        {entryPointNonce != null && row('EntryPoint nonce', entryPointNonce.toString())}
        {showStoredCallData && (
          <div className='flex flex-wrap items-start gap-2'>
            <span className='px-2 pt-2 text-xl font-bold text-foreground'>Stored UserOp calldata</span>
            <Textarea readOnly value={storedCallData} className='min-h-[80px] flex-1' />
          </div>
        )}
        {digest.userOpHash != null
          ? hashRow('UserOp hash', digest.userOpHash)
          : hashRow('Stored UserOp hash', request.request.userOpHash)}
        {opHashDiffers && hashRow('Stored UserOp hash', request.request.userOpHash)}
        {hashRow('UserOp signing hash', digest.signingHash)}
        {(digest.signingHash == null || signingHashDiffers) && hashRow('Stored signing hash', storedHash)}
        {row(
          'Approvals / Threshold',
          verifiedHash != null
            ? `${combined.size} / ${threshold} (${signerSet.size} personal_sign, ${approverSet.size} on-chain)`
            : `Not counted / ${threshold}`
        )}
        {bundlerUrl != null && bundlerUrl !== '' && row('Bundler', bundlerUrl)}
        {paymasterUrl != null && paymasterUrl !== '' && row('Paymaster', paymasterUrl)}
        {receipt != null && (
          <Fragment>
            {row(
              'Bundled tx',
              <span>
                {explorerUrl != null ? (
                  <a
                    href={`${explorerUrl}/tx/${receipt.txHash}`}
                    target='_blank'
                    rel='noopener noreferrer'
                    className='break-all font-mono text-sm text-foreground underline'
                  >
                    {receipt.txHash}
                  </a>
                ) : (
                  <span className='break-all font-mono text-sm text-foreground'>{receipt.txHash}</span>
                )}
              </span>
            )}
            {row(
              'Status',
              receipt.success ? 'success' : `failed${receipt.reason != null ? ` (${receipt.reason})` : ''}`
            )}
            {row('Block', receipt.blockNumber)}
          </Fragment>
        )}
        {!request.isExecuted && problem != null && (
          <p className={`px-2 pt-2 text-lg font-bold ${mismatch ? 'text-destructive' : 'text-muted-foreground'}`}>
            {problem}
          </p>
        )}
        {request.isExecuted ? (
          <div className='px-2 pt-2 text-xl font-bold text-primary'>
            This UserOp request has been executed
            {formatRequestDate(request.dateExecuted) != null && ` on ${formatRequestDate(request.dateExecuted)}`}.
          </div>
        ) : signaturesRedacted ? (
          <div className='px-2 pt-2'>
            <SignaturesLockedNotice
              isOwner={isOwner}
              requestId={request.id}
              unverified={request.signaturesUnverified}
            />
          </div>
        ) : (
          <Fragment>
            {thresholdReached &&
              !blocked &&
              !incomplete &&
              bundlerUrl != null &&
              bundlerUrl !== '' &&
              entryPoint != null && (
                <div className='flex flex-wrap items-center gap-2'>
                  <span className='px-2 pt-2 text-xl font-bold text-foreground'>Send to bundler</span>
                  <SubmitUserOpRequest
                    wallet={request.multiSigAddress}
                    entryPoint={entryPoint}
                    bundlerUrl={bundlerUrl}
                    paymasterUrl={paymasterUrl}
                    walletVersion={multiSigDetails.version}
                    requestDetails={request}
                    existingRequestId={request.id}
                  />
                </div>
              )}
            {!thresholdReached && canSign && (
              <div className='flex flex-wrap items-center gap-2'>
                <span className='px-2 pt-2 text-xl font-bold text-foreground'>Sign this UserOp</span>
                {hasSigned ? (
                  <span className='px-2 pt-2 text-xl font-bold text-primary'>You already signed this UserOp</span>
                ) : hasApproved ? (
                  <span className='px-2 pt-2 text-lg font-bold text-muted-foreground'>
                    You approved on-chain; a signature would be a duplicate vote
                  </span>
                ) : entryPoint != null ? (
                  <SignUserOp
                    wallet={request.multiSigAddress}
                    entryPoint={entryPoint}
                    nonce={entryPointNonce}
                    bundlerUrl={bundlerUrl}
                    paymasterUrl={paymasterUrl}
                    description={request.description}
                    args={request.request}
                    requestDetails={request}
                    existingRequestId={request.id}
                  />
                ) : (
                  <span className='px-2 pt-2 text-lg text-muted-foreground'>
                    EntryPoint is unknown for this wallet — re-sync the wallet.
                  </span>
                )}
              </div>
            )}
            {verifiedHash != null && !incomplete && !hasApproved && !hasSigned && (
              <div className='flex flex-wrap items-center gap-2'>
                <span className='px-2 pt-2 text-xl font-bold text-foreground'>Or approve on-chain</span>
                <ApproveUserOpRequest
                  key={verifiedHash}
                  multiSigAddress={request.multiSigAddress}
                  userOpSigningHash={verifiedHash}
                  requestChainId={recordedChainId(request)}
                  onApproved={refetchApprovals}
                />
              </div>
            )}
            {revocable.map((hash) => (
              <div key={hash} className='flex flex-wrap items-center gap-2'>
                <span className='px-2 pt-2 text-xl font-bold text-foreground'>
                  {hash === verifiedHash?.toLowerCase()
                    ? 'Withdraw your approval'
                    : `Withdraw your approval of ${hash.slice(0, 10)}…`}
                </span>
                <RevokeUserOpApproval
                  multiSigAddress={request.multiSigAddress}
                  userOpSigningHash={hash}
                  requestChainId={recordedChainId(request)}
                  onRevoked={refetchApprovals}
                />
              </div>
            ))}
            <div className='flex flex-wrap items-center gap-2'>
              <span className='px-2 pt-2 text-xl font-bold text-foreground'>Reset signatures</span>
              <Button variant='outline' className='mx-2 mt-2' onClick={onReset}>
                Reset
              </Button>
            </div>
            {!request.isCancelled && (
              <div className='flex flex-wrap items-center gap-2'>
                <span className='px-2 pt-2 text-xl font-bold text-foreground'>Cancel this request</span>
                <CancelRequestButton
                  multiSigRequestId={request.id}
                  existingRequestId={request.id}
                  description={request.description}
                />
              </div>
            )}
            <div className='flex flex-wrap items-center gap-2'>
              <span className='px-2 pt-2 text-xl font-bold text-foreground'>Delete this request</span>
              <Button variant='destructive' className='mx-2 mt-2' onClick={onDelete}>
                Delete
              </Button>
            </div>
          </Fragment>
        )}
      </div>
      <div className='flex justify-center'>
        <Button asChild className='m-4'>
          <Link href={`/multisig/${request.multiSigAddress}/requests`}>View a different request</Link>
        </Button>
      </div>
    </Fragment>
  )
}

export default UserOpRequestCard
