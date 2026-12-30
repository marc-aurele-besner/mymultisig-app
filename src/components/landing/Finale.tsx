import React, { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { useMotionValueEvent, useScroll } from 'framer-motion'

import { Button } from '@/components/ui/button'
import Term from '../common/Term'
import { ArrowForwardIcon } from '../icons/ChakraIcons'
import VaultStage from '../vault/VaultStage'
import { OWNERS, approvedFlags, finaleLook } from '../vault/script'
import useMediaQuery, { REDUCED_MOTION_QUERY } from '../vault/useMediaQuery'

/** The last word: the vault closes ranks with everyone on board. */
const Finale: React.FC = () => {
  const ref = useRef<HTMLElement>(null)
  const still = useMediaQuery(REDUCED_MOTION_QUERY)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end end'] })
  const [flags, setFlags] = useState([false, false, false])
  useMotionValueEvent(scrollYProgress, 'change', (value) => {
    const next = approvedFlags(finaleLook(value))
    setFlags((current) => (current.join() === next.join() ? current : next))
  })
  const look = useCallback(() => finaleLook(still ? 1 : scrollYProgress.get()), [still, scrollYProgress])

  return (
    <section ref={ref} className='flex flex-col items-center pb-6 text-center md:pb-10'>
      <VaultStage
        owners={OWNERS}
        approved={still ? [true, true, true] : flags}
        look={look}
        className='h-80 w-full md:h-[52svh]'
      />
      <h2 className='mt-8 max-w-2xl text-balance font-display text-3xl font-bold leading-tight tracking-tight text-foreground md:text-5xl'>
        Try it with coins that cost nothing.
      </h2>
      <p className='mt-4 max-w-xl leading-relaxed text-muted-foreground'>
        Sepolia is a practice network (a <Term id='testnet' />) with free coins. Create a wallet there, invite a
        co-owner and send a first payment before you use real money.
      </p>
      <div className='mt-7 flex flex-col gap-3 sm:flex-row'>
        <Button size='lg' className='gap-2 px-7' asChild>
          <Link href='/get-started'>
            Follow the guided setup
            <ArrowForwardIcon className='h-4 w-4' />
          </Link>
        </Button>
        <Button size='lg' variant='outline' className='px-7' asChild>
          <Link href='/create-multisig'>Create a multisig</Link>
        </Button>
      </div>
      <p className='mt-5 text-xs text-muted-foreground'>
        Open source and early-stage. The contracts have not been professionally audited.
      </p>
    </section>
  )
}

export default Finale
