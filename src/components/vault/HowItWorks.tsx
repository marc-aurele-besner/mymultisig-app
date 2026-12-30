import React, { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { motion, useMotionValueEvent, useScroll } from 'framer-motion'

import { cn } from '@/lib/utils'
import Term from '../common/Term'
import OwnerChips from './OwnerChips'
import VaultStage from './VaultStage'
import { OWNERS, THRESHOLD, approvedFlags, howItWorksLook, lerp, stepAt } from './script'
import useMediaQuery, { PIN_QUERY } from './useMediaQuery'

const STEPS: { title: string; description: React.ReactNode }[] = [
  {
    title: 'Create a multisig',
    description: (
      <>
        Set up a shared wallet on the <Term id='network'>network</Term> you choose. It gets its own address, like any
        other wallet.
      </>
    )
  },
  {
    title: 'Choose the owners and how many must approve',
    description: (
      <>
        Add the wallets that can approve, then pick how many approvals a payment needs, for example 2 of 3. This is the
        wallet&apos;s <Term id='threshold' />.
      </>
    )
  },
  {
    title: 'Propose a payment, collect approvals',
    description: (
      <>
        Any owner can suggest a transaction. The others see where it goes and how much it moves, then approve with a
        free <Term id='signature' />.
      </>
    )
  },
  {
    title: 'The vault opens, the payment leaves',
    description: (
      <>
        Two of three is enough here, so nobody waits for the third. Any owner can now send it and pays the{' '}
        <Term id='gas'>network fee</Term>. The wallet checks every approval first.
      </>
    )
  }
]

// Where the section rests when it is not driven by scroll: approved, open, not yet sent
const STILL = 0.84

const statusAt = (progress: number) => {
  const look = howItWorksLook(progress)
  const count = approvedFlags(look).filter(Boolean).length
  if (look.cycle > 0.12) return 'Sent, with 2 of 3 approvals'
  if (look.open > 0.3) return 'Approved: the vault opens'
  if (stepAt(progress) === 0) return 'A new shared wallet'
  if (look.claims[2] < 0.5) return 'Adding owners'
  return `${count} of ${THRESHOLD} approvals`
}

/**
 * The core mechanic, played by scrolling: the section holds the screen while
 * the vault is assembled, gets its owners and lets a payment out. Where it
 * cannot be pinned (`pin:` in globals.css) it is an ordinary list of steps.
 */
const HowItWorks: React.FC = () => {
  const ref = useRef<HTMLElement>(null)
  const pinned = useMediaQuery(PIN_QUERY)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] })
  const [scrolled, setScrolled] = useState(0)
  const smoothed = useRef<number | null>(null)

  // Only the moments that change words or chips are worth a render
  useMotionValueEvent(scrollYProgress, 'change', (value) => {
    setScrolled((current) =>
      stepAt(current) === stepAt(value) &&
      statusAt(current) === statusAt(value) &&
      approvedFlags(howItWorksLook(current)).join() === approvedFlags(howItWorksLook(value)).join()
        ? current
        : value
    )
  })

  const look = useCallback(
    (dt: number) => {
      const target = pinned ? scrollYProgress.get() : STILL
      const from = smoothed.current ?? target
      smoothed.current = lerp(from, target, 1 - Math.exp(-9 * dt))
      return howItWorksLook(smoothed.current)
    },
    [pinned, scrollYProgress]
  )

  const progress = pinned ? scrolled : STILL
  const active = stepAt(progress)
  const current = howItWorksLook(progress)
  const approved = approvedFlags(current)

  return (
    <section ref={ref} className='pin:h-[460svh]'>
      {/* Pinned below `lg` this is a column in which only the vault gives way, so the text always fits */}
      <div className='grid items-center gap-8 pin:sticky pin:top-14 pin:flex pin:h-[calc(100svh-8.5rem)] pin:flex-col pin:items-stretch pin:justify-center pin:gap-4 pin:lg:grid pin:lg:content-center pin:lg:items-center lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-12 pin:lg:h-[calc(100svh-3.5rem)] pin:lg:gap-12'>
        <div className='flex min-h-0 flex-col items-center gap-3'>
          <VaultStage
            owners={OWNERS}
            approved={approved}
            open={current.open > 0.5}
            look={look}
            className='h-80 w-full pin:h-[42svh] pin:min-h-0 pin:shrink pin:lg:h-[66svh]'
          />
          <OwnerChips owners={OWNERS} approved={approved} />
          <p className='text-center font-mono text-xs text-muted-foreground'>{statusAt(progress)}</p>
        </div>

        <div className='shrink-0'>
          <h2 className='font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl'>How it works</h2>
          <div className='relative mt-4 lg:mt-6'>
            {/* A fuse that burns down the steps with the scroll */}
            <div aria-hidden className='absolute bottom-4 left-[17px] top-4 hidden w-px bg-border pin:lg:block'>
              <motion.div className='h-full w-full origin-top bg-primary' style={{ scaleY: scrollYProgress }} />
            </div>
            <ol className='flex flex-col gap-6 pin:grid pin:lg:flex pin:lg:gap-5 pin:xl:gap-9'>
              {STEPS.map((step, i) => {
                const reached = !pinned || i <= active
                return (
                  <li
                    key={step.title}
                    className={cn(
                      'relative flex gap-4 transition-[opacity,transform,visibility] duration-300 pin:[grid-area:1/1] pin:lg:visible pin:lg:translate-y-0 pin:lg:opacity-100',
                      i === active ? 'pin:opacity-100' : 'pin:invisible pin:opacity-0',
                      i < active && 'pin:-translate-y-3',
                      i > active && 'pin:translate-y-3'
                    )}
                  >
                    <span
                      className={cn(
                        'grid h-9 w-9 shrink-0 place-items-center rounded-full border font-mono text-sm transition-colors duration-300',
                        reached
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground'
                      )}
                    >
                      {i + 1}
                    </span>
                    <div className='pt-1'>
                      <h3
                        className={cn(
                          'text-lg font-semibold leading-snug transition-colors duration-300',
                          !pinned || i === active ? 'text-foreground' : 'text-muted-foreground'
                        )}
                      >
                        {step.title}
                      </h3>
                      {/* Wide but short windows: every title stays, only the current step is spelled out */}
                      <p
                        className={cn(
                          'mt-1 text-sm leading-relaxed text-muted-foreground',
                          i !== active && 'pin:lg:[@media(max-height:820px)]:hidden'
                        )}
                      >
                        {step.description}
                      </p>
                    </div>
                  </li>
                )
              })}
            </ol>
          </div>
          <Link
            href='/get-started'
            className='mt-6 inline-block text-sm text-primary underline-offset-4 hover:underline lg:ml-[52px]'
          >
            Follow the guided setup →
          </Link>
        </div>
      </div>
    </section>
  )
}

export default HowItWorks
