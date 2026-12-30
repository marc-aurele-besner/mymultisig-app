import React from 'react'
import Link from 'next/link'
import { BellRing, Coins, Layers, Link2, Timer, UsersRound, type LucideIcon } from 'lucide-react'

import ScrollReveal from './ScrollReveal'
import VaultStage from '../vault/VaultStage'
import { IDLE_LOOK, OWNERS } from '../vault/script'

const FEATURES: { icon: LucideIcon; title: string; text: string; link?: { label: string; href: string } }[] = [
  {
    icon: Coins,
    title: 'Send coins and tokens',
    text: 'Pay from the shared wallet in the network’s own coin or any ERC-20 token it holds.'
  },
  {
    icon: Layers,
    title: 'Do several things at once',
    text: 'Put several payments or contract calls in one request. Owners approve once, and one transaction sends them all.'
  },
  {
    icon: Link2,
    title: 'Approve from a link',
    text: 'Send co-owners the link to a request. They open it, check the details and approve with their own wallet.',
    link: { label: 'How approving works', href: '/docs/propose-sign-execute' }
  },
  {
    icon: BellRing,
    title: 'Know when you are needed',
    text: 'Get told about new requests in Slack, Discord, Telegram or by email.',
    link: { label: 'Set up notifications', href: '/integration' }
  },
  {
    icon: UsersRound,
    title: 'Change who is in',
    text: 'Add, remove or replace an owner, or change how many must approve. The owners approve it like any payment.'
  },
  {
    icon: Timer,
    title: 'Add a waiting period',
    text: 'Optional, on Extended wallets: sensitive calls wait before they run, so owners have time to notice and cancel.'
  }
]

// Whole again, with a fresh payload; see VaultLook.cycle
const restingLook = () => ({ ...IDLE_LOOK, cycle: 2 })
const NO_APPROVALS = [false, false, false]

/** What the wallet does day to day, with the vault at rest beside it. */
const FeatureList: React.FC = () => (
  <section className='grid items-center gap-10 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:gap-12'>
    <div>
      <h2 className='font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl'>
        What you can do with it
      </h2>
      <ul className='mt-6 grid gap-x-10 gap-y-7 sm:grid-cols-2'>
        {FEATURES.map(({ icon: Icon, title, text, link }) => (
          <li key={title}>
            <ScrollReveal>
              <Icon aria-hidden className='h-5 w-5 text-primary' />
              <h3 className='mt-2.5 font-semibold text-foreground'>{title}</h3>
              <p className='mt-1 text-sm leading-relaxed text-muted-foreground'>{text}</p>
              {link && (
                <Link
                  href={link.href}
                  className='mt-1.5 inline-block text-sm text-primary underline-offset-4 hover:underline'
                >
                  {link.label} →
                </Link>
              )}
            </ScrollReveal>
          </li>
        ))}
      </ul>
    </div>
    <VaultStage owners={OWNERS} approved={NO_APPROVALS} look={restingLook} className='hidden h-96 w-full lg:flex' />
  </section>
)

export default FeatureList
