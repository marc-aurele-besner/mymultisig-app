import React from 'react'
import { useChains } from 'wagmi'
import { ArrowRightLeftIcon, PenLineIcon, PlayIcon, RotateCcwIcon } from 'lucide-react'

import { cn } from '@/lib/utils'
import type { InboxItem } from '../../hooks/useInbox'
import useNavigateOnChain from '../../hooks/useNavigateOnChain'
import { isUserOp } from '../../lib/api/effectiveNonce'
import { formatRequestDate } from '../../utils/requestDate'
import { isOutdated, signatureCheckLabel, validSignatureCount } from '../../utils/requestSignatures'
import { CHAIN_NOT_RECORDED_LABEL, chainNameOf, recordedChainId } from '../../utils/requestChain'

export interface InboxSectionProps {
  title: string
  items: InboxItem[]
  emptyText: string
}

const ACTION = {
  sign: { label: 'Review & sign', icon: PenLineIcon },
  execute: { label: 'Review & execute', icon: PlayIcon },
  waiting: { label: 'Open', icon: null },
  scheduled: { label: 'Open', icon: null },
  outdated: { label: 'Review & reset', icon: RotateCcwIcon }
} as const
// A used pinned nonce is not something a reset mends.
const SPENT_ACTION = { label: 'Open', icon: null } as const

// One group of the inbox ("Needs your signature", ...). Each row opens the
// request page, where signing and executing happen with the on-chain checks.
const InboxSection: React.FC<InboxSectionProps> = ({ title, items, emptyText }) => {
  const navigate = useNavigateOnChain()
  const chains = useChains()
  return (
    <section className='overflow-hidden rounded-xl border border-border bg-card'>
      <div className='flex items-center justify-between gap-3 border-b border-border px-5 py-3'>
        <h2 className='text-base font-semibold text-foreground'>{title}</h2>
        <span
          className={cn(
            'rounded-full px-1.5 font-mono text-[10px] font-semibold leading-[18px]',
            items.length > 0 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
          )}
        >
          {items.length}
        </span>
      </div>
      {items.length === 0 ? (
        <p className='px-5 py-4 text-sm text-muted-foreground'>{emptyText}</p>
      ) : (
        <ul className='divide-y divide-border'>
          {items.map(({ request, wallet, walletOnChain, otherChainId, status, scheduleText, signatureCheck }) => {
            const requestChain = recordedChainId(request)
            const otherChainName = otherChainId != null ? chainNameOf(chains, otherChainId) : undefined
            // Another network's request is only offered as a switch to it.
            const action =
              otherChainName != null
                ? chains.some((c) => c.id === otherChainId)
                  ? { label: `Switch to ${otherChainName}`, icon: ArrowRightLeftIcon }
                  : SPENT_ACTION
                : signatureCheck?.status === 'spent'
                  ? SPENT_ACTION
                  : ACTION[status]
            const collected = validSignatureCount(request, signatureCheck)
            const signed = Math.min(collected, wallet.threshold)
            const submitted = formatRequestDate(request.dateSubmitted)
            const pinned = request.txnNonce ?? request.request?.txnNonce ?? null
            return (
              <li key={request.id}>
                <button
                  type='button'
                  onClick={() =>
                    navigate(
                      `/request/${request.id}`,
                      // Never switch to a network the app does not have.
                      chains.find((c) => c.id === (requestChain ?? wallet.chainId))?.id
                    )
                  }
                  className='flex w-full flex-wrap items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/40'
                >
                  {/* Only a pinned nonce or a UserOp says something the row order does not */}
                  {(isUserOp(request) || pinned != null) && (
                    <span
                      className='shrink-0 rounded-md bg-muted px-1.5 py-1 text-center font-mono text-xs text-muted-foreground'
                      title={isUserOp(request) ? 'ERC-4337 UserOp: uses the EntryPoint nonce' : 'Pinned to this nonce'}
                    >
                      {isUserOp(request) ? '4337' : `#${pinned}`}
                    </span>
                  )}
                  <span className='flex min-w-0 flex-1 basis-40 flex-col gap-0.5'>
                    <span className='truncate text-sm font-semibold text-foreground'>{request.description}</span>
                    <span className='truncate text-xs text-muted-foreground'>
                      {wallet.name || 'Multisig'} · {collected}
                      {walletOnChain && ` of ${wallet.threshold}`} signature
                      {(walletOnChain ? wallet.threshold : collected) === 1 ? '' : 's'} collected
                      {submitted != null && ` — submitted ${submitted}`}
                    </span>
                    {otherChainName != null && (
                      <span className='text-xs font-semibold text-primary'>On {otherChainName}</span>
                    )}
                    {requestChain == null && (
                      <span className='text-xs text-muted-foreground'>{CHAIN_NOT_RECORDED_LABEL}</span>
                    )}
                    {signatureCheck != null && (
                      <span
                        className={cn(
                          'text-xs font-semibold',
                          isOutdated(signatureCheck) ? 'text-destructive' : 'text-muted-foreground'
                        )}
                      >
                        {signatureCheckLabel(signatureCheck)}
                      </span>
                    )}
                    {scheduleText != null && <span className='text-xs font-semibold text-primary'>{scheduleText}</span>}
                  </span>
                  <span className='flex w-16 shrink-0 gap-1' aria-hidden>
                    {Array.from({ length: walletOnChain ? wallet.threshold : 0 }, (_, i) => (
                      <span key={i} className={cn('h-1 flex-1 rounded-full', i < signed ? 'bg-primary' : 'bg-muted')} />
                    ))}
                  </span>
                  <span
                    className={cn(
                      'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-semibold',
                      action.icon == null
                        ? 'border border-border text-foreground'
                        : 'bg-primary text-primary-foreground'
                    )}
                  >
                    {action.icon != null && <action.icon className='h-3.5 w-3.5' />}
                    {action.label}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export default InboxSection
