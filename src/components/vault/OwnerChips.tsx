import React from 'react'

import { cn } from '@/lib/utils'
import { CheckIcon } from '../icons/ChakraIcons'
import { getScene } from './stages'
import type { VaultOwner } from './script'

interface OwnerChipsProps {
  owners: VaultOwner[]
  approved: boolean[]
  // Without it the chips only report who approved
  onToggle?: (index: number) => void
  // Owners whose approval was already given and cannot be changed here
  locked?: readonly boolean[]
  busy?: boolean
  className?: string
}

/** The three owners, one per ring, outermost first. */
const OwnerChips: React.FC<OwnerChipsProps> = ({ owners, approved, onToggle, locked, busy, className }) => (
  <ul className={cn('flex flex-wrap justify-center gap-2', className)}>
    {owners.map((owner, i) => {
      const done = approved[i]
      const chip = cn(
        'flex min-h-9 items-center gap-1.5 rounded-full border px-3 font-mono text-xs transition-colors duration-300',
        done ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border bg-card/80 text-muted-foreground'
      )
      const mark = done ? <CheckIcon className='h-3.5 w-3.5' /> : null
      if (!onToggle || locked?.[i]) {
        return (
          <li key={owner.name} className={chip}>
            {mark}
            {owner.name}
            <span className='sr-only'>{done ? 'approved' : 'has not approved'}</span>
          </li>
        )
      }
      return (
        <li key={owner.name}>
          <button
            type='button'
            aria-pressed={done}
            aria-disabled={busy}
            aria-label={`Approve as ${owner.name}`}
            onClick={() => onToggle(i)}
            onPointerEnter={() => getScene()?.highlight(i)}
            onPointerLeave={() => getScene()?.highlight(-1)}
            onFocus={() => getScene()?.highlight(i)}
            onBlur={() => getScene()?.highlight(-1)}
            className={cn(
              chip,
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              !done && !busy && 'hover:border-primary/60 hover:text-foreground'
            )}
          >
            {mark}
            {owner.name}
          </button>
        </li>
      )
    })}
  </ul>
)

export default OwnerChips
