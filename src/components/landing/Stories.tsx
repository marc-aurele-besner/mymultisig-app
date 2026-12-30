import React, { useRef } from 'react'
import { motion, useMotionTemplate, useScroll, useTransform } from 'framer-motion'

import { cn } from '@/lib/utils'
import useMediaQuery, { PIN_QUERY } from '../vault/useMediaQuery'

const STORIES = [
  {
    who: 'Two co-founders',
    approvals: 2,
    owners: 3,
    setup: 'One key each, and a third one locked away offline.',
    story: 'Both sign off on every payment. If a laptop dies, the spare key steps in and the company keeps running.'
  },
  {
    who: 'A family',
    approvals: 2,
    owners: 3,
    setup: 'Both parents and a grown-up child.',
    story:
      'Savings no single scam call can empty. If something happens to one of them, the other two still have access.'
  },
  {
    who: 'A club or association',
    approvals: 3,
    owners: 5,
    setup: 'The five members of the board.',
    story:
      'The treasurer proposes, two more agree. When the board changes, the members swap the owners and keep the wallet.'
  },
  {
    who: 'An online community',
    approvals: 4,
    owners: 7,
    setup: 'Seven people the community picked.',
    story:
      'Everyone can look up the wallet and its payments on the network. Three people can be away and grants still go out.'
  },
  {
    who: 'You and your agent',
    approvals: 2,
    owners: 3,
    setup: 'An AI agent, you and a co-owner.',
    story:
      'The agent prepares the payment and gives the first approval. It waits there until one of you gives the second.'
  }
]

/**
 * Who shares a wallet and how. On wide screens the section holds the screen
 * and the cards travel sideways; on small ones they stack up as you scroll.
 * The cards hold nothing focusable, since some of them are out of view.
 */
const Stories: React.FC = () => {
  const ref = useRef<HTMLElement>(null)
  const pinned = useMediaQuery(PIN_QUERY)
  const wide = useMediaQuery('(min-width: 1024px)')
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] })
  // Rests on the first and the last card for a moment
  const travel = useTransform(scrollYProgress, [0.06, 0.94], [0, 1])
  const transform = useMotionTemplate`translateX(calc(${travel} * (100cqw - 100%)))`
  const sideways = pinned && wide

  return (
    <section ref={ref} className='pin:lg:h-[340svh]'>
      <div className='pin:lg:sticky pin:lg:top-14 pin:lg:flex pin:lg:h-[calc(100svh-3.5rem)] pin:lg:flex-col pin:lg:justify-center'>
        <h2 className='font-display text-2xl font-bold tracking-tight text-foreground md:text-4xl'>
          Who shares a wallet
        </h2>
        <p className='mt-3 max-w-xl leading-relaxed text-muted-foreground'>
          Five ways to set one up. They are examples: owners and approvals are yours to choose.
        </p>
        <div className='mt-8 [container-type:inline-size] pin:lg:overflow-hidden'>
          <motion.ol
            style={{ transform: sideways ? transform : 'none' }}
            className='flex flex-col gap-5 lg:grid lg:grid-cols-2 pin:lg:flex pin:lg:w-max pin:lg:flex-row'
          >
            {STORIES.map((item, i) => (
              <li
                key={item.who}
                style={{ '--stacked': i } as React.CSSProperties}
                className='rounded-xl border border-border bg-card p-6 pin:max-lg:sticky pin:max-lg:top-[calc(4.5rem+var(--stacked)*0.75rem)] md:p-8 pin:lg:flex pin:lg:min-h-[46svh] pin:lg:w-[32rem] pin:lg:shrink-0 pin:lg:flex-col'
              >
                <div className='flex items-start justify-between gap-4'>
                  <h3 className='text-xl font-semibold text-foreground md:text-2xl'>{item.who}</h3>
                  <p className='shrink-0 font-mono text-sm text-primary'>
                    {item.approvals} of {item.owners}
                  </p>
                </div>
                <div aria-hidden className='mt-6 flex gap-2'>
                  {Array.from({ length: item.owners }, (_, owner) => (
                    <span
                      key={owner}
                      className={cn(
                        'h-9 w-9 rounded-full pin:lg:h-12 pin:lg:w-12',
                        owner < item.approvals
                          ? 'shadow-[inset_0_0_0_7px_var(--primary)]'
                          : 'shadow-[inset_0_0_0_7px_var(--border)]'
                      )}
                    />
                  ))}
                </div>
                <p className='mt-6 font-medium text-foreground pin:lg:mt-auto pin:lg:pt-6 pin:lg:text-lg'>
                  {item.setup}
                </p>
                <p className='mt-2 leading-relaxed text-muted-foreground'>{item.story}</p>
              </li>
            ))}
          </motion.ol>
        </div>
        <div aria-hidden className='mt-8 hidden h-px bg-border pin:lg:block'>
          <motion.div className='h-full origin-left bg-primary' style={{ scaleX: travel }} />
        </div>
      </div>
    </section>
  )
}

export default Stories
