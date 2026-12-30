import React, { useState } from 'react'
import { KeyRound, ShieldAlert, ShieldCheck, ShieldX, UserRoundX } from 'lucide-react'

import { cn } from '@/lib/utils'
import Term from '../common/Term'
import ScrollReveal from './ScrollReveal'
import { SETUPS, explain, nextKeyState, outcomeFor, type KeyState } from './threshold'

const KEY_LOOK: Record<KeyState, { label: string; icon: typeof KeyRound; className: string }> = {
  safe: { label: 'has their key', icon: KeyRound, className: 'border-border bg-background text-foreground' },
  lost: {
    label: 'lost it',
    icon: UserRoundX,
    className: 'border-dashed border-muted-foreground/50 text-muted-foreground'
  },
  stolen: { label: 'stolen', icon: ShieldAlert, className: 'border-destructive/60 bg-destructive/10 text-destructive' }
}

const OUTCOME_LOOK = {
  working: { icon: ShieldCheck, className: 'text-primary' },
  stuck: { icon: ShieldAlert, className: 'text-muted-foreground' },
  taken: { icon: ShieldX, className: 'text-destructive' }
}

const allSafe = (owners: number): KeyState[] => Array<KeyState>(owners).fill('safe')

/** Pick a setup, lose or leak some keys, and see whether the funds survive. */
const ThresholdLab: React.FC = () => {
  const [setup, setSetup] = useState(SETUPS[1])
  const [keys, setKeys] = useState<KeyState[]>(allSafe(SETUPS[1].owners))
  const outcome = outcomeFor(keys, setup.approvals)
  const { title, text } = explain(keys, setup.approvals)
  const { icon: OutcomeIcon, className: outcomeClass } = OUTCOME_LOOK[outcome]

  return (
    <section className='grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:gap-12'>
      <div>
        <h2 className='font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl'>
          How many approvals should you need?
        </h2>
        <p className='mt-3 max-w-xl leading-relaxed text-muted-foreground'>
          Too few, and one stolen <Term id='key' /> is a problem. Too many, and one lost key locks everyone out. Pick a
          setup, then press the owners to see what happens when a key is lost or stolen.
        </p>
        <div role='group' aria-label='Wallet setup' className='mt-6 flex flex-wrap gap-2'>
          {SETUPS.map((option) => (
            <button
              key={option.owners}
              type='button'
              aria-pressed={option === setup}
              onClick={() => {
                setSetup(option)
                setKeys(allSafe(option.owners))
              }}
              className={cn(
                'min-h-11 rounded-lg border px-4 font-mono text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                option === setup
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card/80 text-foreground hover:border-primary/60'
              )}
            >
              {option.approvals} of {option.owners}
            </button>
          ))}
        </div>
        <p className='mt-3 text-sm text-muted-foreground'>{setup.suits}</p>
      </div>

      <ScrollReveal tilt={3}>
        <div className='rounded-xl border border-border bg-card/95 p-5 md:p-6'>
          <ul
            className={cn(
              'grid gap-2',
              keys.length === 2 ? 'grid-cols-2' : 'grid-cols-3',
              keys.length === 5 && 'sm:grid-cols-5'
            )}
          >
            {keys.map((state, i) => {
              const { label, icon: KeyIcon, className } = KEY_LOOK[state]
              return (
                <li key={i}>
                  <button
                    type='button'
                    onClick={() => setKeys(keys.map((key, k) => (k === i ? nextKeyState(key) : key)))}
                    className={cn(
                      'flex min-h-24 w-full flex-col items-center justify-center gap-1.5 rounded-lg border p-2 text-center transition-colors hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                      className
                    )}
                  >
                    <KeyIcon aria-hidden className='h-5 w-5' />
                    <span className='text-sm font-semibold'>Owner {i + 1}</span>
                    <span className='text-xs'>{label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <div aria-live='polite' className='mt-5 flex min-h-20 items-start gap-3 border-t border-border pt-5'>
            <OutcomeIcon aria-hidden className={cn('mt-0.5 h-6 w-6 shrink-0', outcomeClass)} />
            <div>
              <p className='font-semibold text-foreground'>{title}</p>
              <p className='mt-1 text-sm leading-relaxed text-muted-foreground'>{text}</p>
            </div>
          </div>
        </div>
      </ScrollReveal>
    </section>
  )
}

export default ThresholdLab
