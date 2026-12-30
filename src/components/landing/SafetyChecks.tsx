import React, { useRef, useState } from 'react'
import { motion, useMotionValueEvent, useScroll } from 'framer-motion'

import { cn } from '@/lib/utils'
import { CheckIcon } from '../icons/ChakraIcons'
import useMediaQuery, { REDUCED_MOTION_QUERY } from '../vault/useMediaQuery'

// What the contract verifies in `execTransaction`, and where it shows on a request
const CHECKS = [
  {
    field: 'Signed by',
    value: 'ava.eth, sam.eth',
    title: 'Did real owners sign?',
    text: 'Every approval is checked against the owner list stored in the wallet. A signature from anyone else does not count.'
  },
  {
    field: 'Approvals',
    value: '2 of 3',
    title: 'Are there enough of them?',
    text: 'The number you chose is part of the wallet. One approval short, and nothing moves, whoever is asking.'
  },
  {
    field: 'Pay',
    value: '1.5 ETH to 0x90F7…3B4c',
    title: 'Is it exactly what they signed?',
    text: 'An approval covers one address and one amount. Change either afterwards and the approvals no longer fit.'
  },
  {
    field: 'Request',
    value: 'No. 14',
    title: 'Has it been used before?',
    text: 'Each payment uses up its number. A payment that went through can never be sent a second time.'
  },
  {
    field: 'Network',
    value: 'Sepolia',
    title: 'Is it meant for this wallet?',
    text: 'Approvals name the wallet and the network they are for, so they cannot be carried over to another one.'
  }
]

/** A payment slip that is ticked off, line by line, as the checks scroll past. */
const SafetyChecks: React.FC = () => {
  const ref = useRef<HTMLOListElement>(null)
  const still = useMediaQuery(REDUCED_MOTION_QUERY)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 62%', 'end 62%'] })
  const [scrolled, setScrolled] = useState(0)
  // A check passes when the scroll has reached the middle of its text
  useMotionValueEvent(scrollYProgress, 'change', (value) => setScrolled(Math.floor(value * CHECKS.length + 0.6)))
  const passed = still ? CHECKS.length : scrolled
  const done = passed >= CHECKS.length

  return (
    <section>
      <h2 className='max-w-2xl text-balance font-display text-2xl font-bold tracking-tight text-foreground md:text-4xl'>
        Five questions before any money moves
      </h2>
      <p className='mt-3 max-w-xl leading-relaxed text-muted-foreground'>
        The wallet itself asks them, on the network, every time. This site cannot skip one, and neither can we.
      </p>
      <div className='mt-8 grid items-start gap-10 lg:grid-cols-2 lg:gap-16'>
        <div className='relative overflow-hidden rounded-xl border border-border bg-card/95 p-5 md:p-7 lg:sticky lg:top-28'>
          <p className='font-mono text-xs text-muted-foreground'>Example payment</p>
          <dl className='mt-3'>
            {CHECKS.map((check, i) => (
              <div key={check.field} className='flex items-center gap-3 border-t border-border py-3 first:border-t-0'>
                <span
                  aria-hidden
                  className={cn(
                    'grid h-6 w-6 shrink-0 place-items-center rounded-full border transition-[background-color,border-color,transform] duration-300',
                    i < passed
                      ? 'scale-100 border-primary bg-primary text-primary-foreground'
                      : 'scale-90 border-border text-transparent'
                  )}
                >
                  <CheckIcon className='h-3.5 w-3.5' />
                </span>
                <dt className='w-20 shrink-0 text-sm text-muted-foreground'>{check.field}</dt>
                <dd className='min-w-0 break-words font-mono text-sm text-foreground'>{check.value}</dd>
              </div>
            ))}
          </dl>
          <div className='mt-4 h-1 overflow-hidden rounded-full bg-border'>
            <motion.div className='h-full origin-left bg-primary' style={{ scaleX: still ? 1 : scrollYProgress }} />
          </div>
          <span
            aria-hidden
            className={cn(
              'absolute bottom-10 right-5 rounded-md bg-card/90 shadow-[inset_0_0_0_2px_var(--primary)] px-3 py-1 font-mono text-lg font-bold text-primary transition-[opacity,transform] duration-300 ease-[var(--ease-out-quint)]',
              done ? '-rotate-12 scale-100 opacity-100' : 'rotate-6 scale-150 opacity-0'
            )}
          >
            SENT
          </span>
        </div>

        <ol ref={ref} className='flex flex-col gap-10 lg:gap-0'>
          {CHECKS.map((check, i) => (
            <li
              key={check.title}
              className={cn(
                'transition-opacity duration-300 lg:flex lg:min-h-[34svh] lg:flex-col lg:justify-center',
                still || i < passed ? 'opacity-100' : 'lg:opacity-40'
              )}
            >
              <h3 className='text-xl font-semibold text-foreground md:text-2xl'>{check.title}</h3>
              <p className='mt-2 max-w-md leading-relaxed text-muted-foreground'>{check.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

export default SafetyChecks
