import React from 'react'

import { cn } from '@/lib/utils'
import OwnerChips from './OwnerChips'
import VaultStage from './VaultStage'
import { OWNERS, THRESHOLD, type PaymentPhase, type VaultOwner } from './script'
import useApprovals from './useApprovals'

interface VaultConsoleProps {
  owners?: VaultOwner[]
  // Approvals that are already in when the visitor arrives
  initial?: readonly [boolean, boolean, boolean]
  messages: Record<PaymentPhase, string>
  // Keeps the payment cycle in step with the stage above; see VaultLook.cycle
  cycleBase?: number
  stageClassName?: string
  className?: string
}

const NONE = [false, false, false] as const

/** The vault with its controls: approve as two owners and the payment leaves. */
const VaultConsole: React.FC<VaultConsoleProps> = ({
  owners = OWNERS,
  initial = NONE,
  messages,
  cycleBase,
  stageClassName,
  className
}) => {
  const { given, phase, toggle, look } = useApprovals(initial, cycleBase)
  const count = given.filter(Boolean).length
  return (
    <div role='group' aria-label='Try a 2-of-3 approval' className={cn('flex flex-col items-center gap-3', className)}>
      <VaultStage owners={owners} approved={given} look={look} onPick={toggle} className={cn('w-full', stageClassName)} />
      <OwnerChips owners={owners} approved={given} onToggle={toggle} locked={initial} busy={phase !== 'waiting'} />
      <p aria-live='polite' className='text-center text-xs text-muted-foreground'>
        <span className='font-mono text-foreground'>
          {count} of {THRESHOLD}
        </span>{' '}
        {messages[phase]}
      </p>
    </div>
  )
}

export default VaultConsole
