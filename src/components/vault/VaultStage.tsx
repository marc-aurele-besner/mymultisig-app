import React, { useEffect, useRef } from 'react'

import { cn } from '@/lib/utils'
import VaultFigure from './VaultFigure'
import { addStage, getScene } from './stages'
import useSceneReady from './useSceneReady'
import type { VaultLook, VaultOwner } from './script'

interface VaultStageProps {
  owners: VaultOwner[]
  approved: boolean[]
  // The drawn figure's version of VaultLook.open
  open?: boolean
  // Read on every frame, so it must not depend on a render having happened
  look: (dt: number) => VaultLook
  // Pressing a ring; the page must offer the same action as a real control
  onPick?: (ring: number) => void
  className?: string
}

const CLICK_SLOP = 6

/**
 * A place on the page where the vault can sit. It holds the space and the drawn
 * figure; the canvas behind the page draws the real thing at the same spot.
 */
const VaultStage: React.FC<VaultStageProps> = ({ owners, approved, open, look, onPick, className }) => {
  const ref = useRef<HTMLDivElement>(null)
  const press = useRef<{ x: number; y: number; moved: number } | null>(null)
  const ready = useSceneReady()

  useEffect(() => {
    if (!ref.current) return
    return addStage({
      element: ref.current,
      owners: owners.map(({ name, address }) => `${name} ${address}`),
      look
    })
  }, [owners, look])

  const hover = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') return
    const ring = onPick ? (getScene()?.pick(event.clientX, event.clientY) ?? -1) : -1
    getScene()?.highlight(ring)
    event.currentTarget.style.cursor = ring >= 0 ? 'pointer' : 'grab'
  }

  const handlers = {
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      press.current = { x: event.clientX, y: event.clientY, moved: 0 }
      if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      const current = press.current
      if (!current) {
        hover(event)
        return
      }
      const dx = event.clientX - current.x
      const dy = event.clientY - current.y
      current.moved += Math.abs(dx) + Math.abs(dy)
      current.x = event.clientX
      current.y = event.clientY
      if (current.moved > CLICK_SLOP) {
        event.currentTarget.style.cursor = 'grabbing'
        getScene()?.spin(dx, dy)
      }
    },
    onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
      const moved = press.current?.moved ?? Infinity
      press.current = null
      if (moved <= CLICK_SLOP) {
        const ring = getScene()?.pick(event.clientX, event.clientY) ?? -1
        if (ring >= 0) onPick?.(ring)
      }
      hover(event)
    },
    onPointerCancel: () => {
      press.current = null
    },
    onPointerLeave: () => {
      getScene()?.highlight(-1)
    }
  }

  return (
    <div
      ref={ref}
      aria-hidden
      className={cn('flex touch-pan-y select-none items-center justify-center', className)}
      {...(ready ? handlers : {})}
    >
      <div
        className={cn(
          'aspect-square h-[88%] max-w-full transition-opacity duration-700',
          ready ? 'opacity-0' : 'opacity-100'
        )}
      >
        <VaultFigure approved={approved} open={open} />
      </div>
    </div>
  )
}

export default VaultStage
