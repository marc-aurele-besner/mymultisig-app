import React from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { WalletTypeStatus } from '../../utils/walletType'

interface WalletTypeNoticeProps {
  status: WalletTypeStatus
  onRetry: () => void
  className?: string
}

// Why the wallet actions are unavailable while the wallet type is unknown.
// Renders nothing once it is known.
const WalletTypeNotice: React.FC<WalletTypeNoticeProps> = ({ status, onRetry, className }) => {
  if (status === 'known') return null
  if (status === 'checking') {
    return (
      <p role='status' className={cn('text-xs text-muted-foreground', className)}>
        Checking the wallet type. Signing and execution unlock once it is known.
      </p>
    )
  }
  return (
    <div
      role='alert'
      className={cn(
        'flex max-w-sm flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-left',
        className
      )}
    >
      <p className='text-sm font-medium text-destructive'>Could not read the wallet type</p>
      <p className='text-xs text-muted-foreground'>
        The network did not answer, so nothing can be signed or executed: a Simple and an Extended wallet need different
        data. Check your connection and network, then retry.
      </p>
      <Button type='button' variant='outline' size='sm' onClick={onRetry}>
        Retry
      </Button>
    </div>
  )
}

export default WalletTypeNotice
