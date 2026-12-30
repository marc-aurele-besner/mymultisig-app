import React from 'react'

import { cn } from '@/lib/utils'

interface VaultFigureProps {
  approved: boolean[]
  // Every ring in line, whether or not its owner approved
  open?: boolean
  className?: string
}

const RINGS = [
  { radius: 92, rest: 'rotate(-28deg) scaleY(0.52)' },
  { radius: 74, rest: 'rotate(52deg) scaleY(0.46)' },
  { radius: 56, rest: 'rotate(8deg) scaleY(0.62)' }
]

/**
 * The vault as a line drawing: what the page shows before the 3D scene is
 * ready, and instead of it under reduced motion or without WebGL.
 */
const VaultFigure: React.FC<VaultFigureProps> = ({ approved, open, className }) => (
  <svg viewBox='-100 -100 200 200' aria-hidden className={cn('h-full w-full overflow-visible', className)}>
    <circle r='40' className='fill-primary/10' />
    <circle r='27' className='fill-primary/25 stroke-primary/60' strokeWidth='1' />
    <circle r='14' className='fill-primary' />
    {RINGS.map(({ radius, rest }, i) => (
      <circle
        key={radius}
        r={radius}
        fill='none'
        strokeWidth='7'
        vectorEffect='non-scaling-stroke'
        className={cn(
          'transition-[transform,stroke] duration-700 ease-[var(--ease-out-quint)]',
          approved[i] ? 'stroke-primary' : 'stroke-muted-foreground/40'
        )}
        style={{ transform: approved[i] || open ? 'none' : rest }}
      />
    ))}
  </svg>
)

export default VaultFigure
