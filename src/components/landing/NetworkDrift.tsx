import React, { useRef } from 'react'
import Link from 'next/link'
import { motion, useScroll, useTransform } from 'framer-motion'

import { cn } from '@/lib/utils'
import networks from '../../constants/networks'
import { getNetworkStatus } from '../../constants/networkStatus'
import NetworkIcon from '../icons/NetworkIcon'
import useMediaQuery, { REDUCED_MOTION_QUERY } from '../vault/useMediaQuery'

const GOERLI = 5 // Has a factory, but the network itself has been shut down

const CHAINS = networks
  .filter((chain) => chain.id !== GOERLI)
  .map((chain) => ({ id: chain.id, name: chain.name, live: getNetworkStatus(chain.id) === 'active' }))
  .filter(({ id, live }) => live || getNetworkStatus(id) === 'planned')
  .sort((a, b) => Number(b.live) - Number(a.live))

const LIVE = CHAINS.filter(({ live }) => live)
const list = new Intl.ListFormat('en', { type: 'conjunction' })

const Row: React.FC<{ chains: typeof CHAINS }> = ({ chains }) => (
  <>
    {chains.map(({ id, name, live }) => (
      <li
        key={id}
        className={cn(
          'flex shrink-0 items-center gap-3 rounded-full border bg-card py-2.5 pl-3 pr-5',
          'border-border',
          live && 'ring-1 ring-primary'
        )}
      >
        <NetworkIcon chainId={id} name={name} size={26} />
        <span className='text-lg font-semibold text-foreground'>{name}</span>
        <span className={cn('font-mono text-xs', live ? 'text-primary' : 'text-muted-foreground')}>
          {live ? 'live' : 'planned'}
        </span>
      </li>
    ))}
  </>
)

/** Where wallets can be created, on two bands that slide with the scroll. */
const NetworkDrift: React.FC = () => {
  const ref = useRef<HTMLElement>(null)
  const still = useMediaQuery(REDUCED_MOTION_QUERY)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] })
  const left = useTransform(scrollYProgress, [0, 1], ['0%', '-45%'])
  const right = useTransform(scrollYProgress, [0, 1], ['-45%', '0%'])
  return (
    <section ref={ref}>
      <h2 className='max-w-2xl text-balance font-display text-2xl font-bold tracking-tight text-foreground md:text-4xl'>
        Live on {list.format(LIVE.map(({ name }) => name))}, more networks to come
      </h2>
      <p className='mt-3 max-w-xl leading-relaxed text-muted-foreground'>
        Sepolia is a practice network, so this is the time to try things out for free. Need another one now? You can set
        it up yourself.{' '}
        <Link href='/networks' className='text-primary underline-offset-4 hover:underline'>
          See all networks
        </Link>
      </p>
      {still ? (
        <ul className='mt-8 flex flex-wrap gap-3'>
          <Row chains={CHAINS} />
        </ul>
      ) : (
        <div className='mt-7 flex flex-col gap-3 overflow-hidden py-1 [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)]'>
          <motion.div style={{ x: left }} className='flex w-max gap-3'>
            <ul className='flex gap-3'>
              <Row chains={CHAINS} />
            </ul>
            <ul aria-hidden className='flex gap-3'>
              <Row chains={CHAINS} />
            </ul>
          </motion.div>
          <motion.div aria-hidden style={{ x: right }} className='flex w-max gap-3'>
            {[0, 1].map((copy) => (
              <ul key={copy} className='flex gap-3'>
                <Row chains={[...CHAINS].reverse()} />
              </ul>
            ))}
          </motion.div>
        </div>
      )}
    </section>
  )
}

export default NetworkDrift
