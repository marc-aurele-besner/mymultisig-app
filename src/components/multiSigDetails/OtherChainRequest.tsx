import React from 'react'
import { useChains } from 'wagmi'
import { Button } from '@/components/ui/button'

import RequestChainNotice from './RequestChainNotice'
import ShareRequestLink from './ShareRequestLink'
import { MultiSigTransactionRequest } from '../../models/MultiSigs'
import { formatNativeAmount } from '../../utils/formatNativeAmount'
import { formatRequestDate } from '../../utils/requestDate'
import { signatureCount } from '../../utils/requestSignatures'
import { isMissing, isMissingValue } from '../../utils/incompleteCall'
import { chainNameOf, recordedChainId } from '../../utils/requestChain'
import { batchStepsNotice, signedBatchCalls } from '../../utils/batchSessionKeyGrant'

interface OtherChainRequestProps {
  request: MultiSigTransactionRequest
  onDelete: () => void
}

// A request of another network than the connected one: its stored content only.
// Owners, threshold, approvals and schedules would be read from the connected
// chain, so none is shown and nothing can be done with it before switching.
const OtherChainRequest: React.FC<OtherChainRequestProps> = ({ request, onDelete }) => {
  const chains = useChains()
  const requestChainId = recordedChainId(request)!
  const chain = chains.find((c) => c.id === requestChainId)
  const { to, value, data, executionTxHash, operation } = request.request
  const explorerUrl = chain?.blockExplorers?.default.url
  const submittedOn = formatRequestDate(request.dateSubmitted)
  const collected = signatureCount(request)
  // From the signed calldata, as on the request page: nothing is read from a chain.
  const steps = signedBatchCalls(request)?.length ?? 0
  const stepsNotice = batchStepsNotice(request)

  const rows: [string, React.ReactNode][] = [
    ['Network', chainNameOf(chains, requestChainId)],
    [
      'Status',
      request.isExecuted
        ? request.isSuccessful
          ? 'Executed'
          : 'Executed — call failed, nothing sent'
        : request.isCancelled
          ? 'Cancelled'
          : 'Open'
    ],
    ['Target', isMissing(to) ? 'Missing' : to],
    [
      'Value',
      isMissingValue(value)
        ? 'Missing'
        : chain != null
          ? formatNativeAmount(value, chain.nativeCurrency.symbol)
          : `${value} wei`
    ],
    ['Data', isMissing(data) ? 'Missing' : data],
    ['Signatures collected', collected],
    ...(steps > 0 ? [['Batch steps', steps] as [string, React.ReactNode]] : []),
    ...(operation === '1' ? [['Operation', 'DELEGATECALL'] as [string, React.ReactNode]] : [])
  ]

  return (
    <div className='flex flex-col gap-4'>
      <ShareRequestLink requestId={request.id} />
      <RequestChainNotice requestChainId={requestChainId} />
      <section className='w-full rounded-xl border border-border bg-card p-5 md:p-6'>
        {submittedOn != null && (
          <p className='font-mono text-xs uppercase tracking-wider text-muted-foreground'>Submitted {submittedOn}</p>
        )}
        <h3 className='mt-1 break-words font-display text-2xl font-bold text-foreground'>{request.description}</h3>
        <dl className='mt-4 grid gap-y-4'>
          {rows.map(([label, content]) => (
            <div key={label} className='min-w-0'>
              <dt className='text-xs font-medium uppercase tracking-wider text-muted-foreground'>{label}</dt>
              <dd className='mt-1 max-h-40 overflow-auto break-all text-sm text-foreground'>{content}</dd>
            </div>
          ))}
        </dl>
        {stepsNotice != null && (
          <p className='mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm font-medium text-destructive'>
            {stepsNotice}
          </p>
        )}
        {executionTxHash != null && explorerUrl != null && (
          <a
            href={`${explorerUrl}/tx/${executionTxHash}`}
            target='_blank'
            rel='noopener noreferrer'
            className='mt-4 inline-block text-sm text-primary underline-offset-4 hover:underline'
          >
            View the transaction
          </a>
        )}
        {/* A network the app cannot switch to: it can still be cleared out. */}
        {chain == null && !request.isExecuted && (
          <Button variant='destructive' className='mt-4 block' onClick={onDelete}>
            Delete
          </Button>
        )}
      </section>
    </div>
  )
}

export default OtherChainRequest
