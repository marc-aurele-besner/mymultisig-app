import React from 'react'
import { useBalance, useChainId, useChains } from 'wagmi'
import { AlertTriangleIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

import AddressRow from '../common/AddressRow'
import { useAddressLabels } from '../../states/addressBook'
import { formatNativeAmount } from '../../utils/formatNativeAmount'
import {
  PLAIN_TRANSFER_SELECTOR,
  TOKEN_MOVING_SELECTORS,
  grantBreadth,
  grantRejections,
  type SessionKeyGrant
} from '../../utils/sessionKeys'

export interface SessionKeyGrantDetailsProps {
  // Decoded with decodeSessionKeyGrant: never pass anything else.
  grant: SessionKeyGrant
  multiSigAddress: `0x${string}`
  // The request's native value and calldata.
  value: string
  data: string
  executed?: boolean
}

// uint48 timestamps can lie far past what a Date holds.
const formatTime = (seconds: number) => {
  const date = new Date(seconds * 1000)
  return Number.isNaN(date.getTime()) ? `timestamp ${seconds} (effectively never)` : date.toLocaleString()
}

const selectorName = (selector: string) => {
  if (selector.toLowerCase() === PLAIN_TRANSFER_SELECTOR) return 'plain native transfer'
  return TOKEN_MOVING_SELECTORS.find((t) => t.selector === selector.toLowerCase())?.label
}

const Label: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <dt className='text-xs font-medium uppercase tracking-wider text-muted-foreground'>{children}</dt>
)

const Warning: React.FC<{ title: string; lines: string[]; severe?: boolean }> = ({ title, lines, severe = false }) => (
  <div
    className={cn(
      'flex items-start gap-2 rounded-lg border p-3 text-sm text-foreground',
      severe ? 'border-destructive/40 bg-destructive/10' : 'border-amber-500/40 bg-amber-500/10'
    )}
  >
    <AlertTriangleIcon className={cn('mt-0.5 h-4 w-4 shrink-0', severe ? 'text-destructive' : 'text-amber-500')} />
    <div>
      <p className='font-semibold'>{title}</p>
      <ul className='mt-1 list-disc pl-4'>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  </div>
)

// What a grantSessionKey request gives away, in words, so co-signers know what
// they approve. The raw calldata stays one click away.
const SessionKeyGrantDetails: React.FC<SessionKeyGrantDetailsProps> = ({
  grant,
  multiSigAddress,
  value,
  data,
  executed = false
}) => {
  const chainId = useChainId()
  const chain = useChains().find((c) => c.id === chainId)
  const nativeSymbol = chain?.nativeCurrency.symbol ?? 'ETH'
  const { labelFor } = useAddressLabels(chain?.id)
  const { data: balance } = useBalance({ chainId: chain?.id, address: multiSigAddress, query: { enabled: !executed } })

  const nowSeconds = Math.floor(Date.now() / 1000)
  const expired = grant.validUntil <= nowSeconds
  // Once executed the warnings about a pending grant no longer apply.
  const rejections = executed ? [] : grantRejections(grant, { wallet: multiSigAddress, value }, nowSeconds)
  const breadth = executed ? [] : grantBreadth(grant, nowSeconds, balance?.value)
  const nameFor = (address: string) =>
    labelFor(address) ?? (address.toLowerCase() === multiSigAddress.toLowerCase() ? 'This multisig' : undefined)

  return (
    <div className='flex min-w-0 flex-col gap-4'>
      <div>
        <p className='text-sm font-semibold text-foreground'>Session-key grant</p>
        <p className='mt-0.5 text-sm text-muted-foreground'>
          Lets the key below act for this wallet on its own, without further owner signatures. It replaces any earlier
          grant to the same key.
        </p>
      </div>

      {rejections.length > 0 && <Warning severe title='The module will refuse this grant' lines={rejections} />}
      {breadth.length > 0 && <Warning title='Unusually wide grant' lines={breadth} />}

      <dl className='grid gap-x-8 gap-y-5 md:grid-cols-2'>
        <div className='min-w-0 md:col-span-2'>
          <Label>Session key</Label>
          <dd className='mt-1'>
            <AddressRow address={grant.key} label={nameFor(grant.key)} full />
          </dd>
        </div>
        <div className='min-w-0'>
          <Label>Time window</Label>
          <dd className='mt-1 text-sm text-foreground'>
            <span className='block'>
              From {grant.validAfter === 0 ? 'the moment the grant executes' : formatTime(grant.validAfter)}
            </span>
            <span className={cn('block', expired && 'font-semibold text-destructive')}>
              Until {formatTime(grant.validUntil)}
              {expired ? ' — expired' : ''}
            </span>
          </dd>
        </div>
        <div className='min-w-0'>
          <Label>{nativeSymbol} budget</Label>
          <dd className='mt-1 text-sm text-foreground'>
            <span className='block break-all font-semibold'>{formatNativeAmount(grant.ethBudget.toString(), nativeSymbol)}</span>
            <span className='mt-1 block text-muted-foreground'>
              The budget covers {nativeSymbol} only. ERC-20 transfers and approvals on a token target are not counted or
              capped.
            </span>
          </dd>
        </div>
        <div className='min-w-0 md:col-span-2'>
          <Label>Targets ({grant.targets.length})</Label>
          {grant.targets.map((target, i) => (
            <dd key={i} className='mt-1'>
              <AddressRow address={target} label={nameFor(target)} full />
            </dd>
          ))}
        </div>
        <div className='min-w-0 md:col-span-2'>
          <Label>Functions (every target)</Label>
          {grant.selectors.length === 0 ? (
            <dd className='mt-1 text-sm font-semibold text-foreground'>Any function</dd>
          ) : (
            grant.selectors.map((selector, i) => {
              const name = selectorName(selector)
              return (
                <dd key={i} className='mt-1 break-all font-mono text-sm text-foreground'>
                  {selector}
                  {name != null && <span className='text-muted-foreground'> {name}</span>}
                </dd>
              )
            })
          )}
        </div>
      </dl>

      <details>
        <summary className='cursor-pointer text-xs font-medium text-primary hover:underline'>Show raw calldata</summary>
        <span className='mt-2 block max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/40 p-3 font-mono text-sm text-foreground'>
          {data}
        </span>
      </details>
    </div>
  )
}

export default SessionKeyGrantDetails
