import React, { useRef } from 'react'
import { motion, useScroll, useTransform, type MotionValue } from 'framer-motion'

import useMediaQuery, { REDUCED_MOTION_QUERY } from '../vault/useMediaQuery'
import VaultStage from '../vault/VaultStage'
import { IDLE_LOOK, OWNERS } from '../vault/script'

const TEXT =
  'A normal wallet has one key. One phishing link, one lost phone or one bad day, and everything behind it is gone. A shared wallet asks someone else first.'
const WORDS = TEXT.split(' ')
// The last sentence is the answer, and gets the colour
const ANSWER_FROM = TEXT.slice(0, TEXT.indexOf('A shared')).trim().split(' ').length

const NO_APPROVALS = [false, false, false]
// Follows the hero, where a sent payment ends on a whole cycle
const restingLook = () => IDLE_LOOK

const Word: React.FC<{ word: string; index: number; progress: MotionValue<number>; still: boolean }> = ({
  word,
  index,
  progress,
  still
}) => {
  const start = index / (WORDS.length + 4)
  const opacity = useTransform(progress, [start, start + 4 / (WORDS.length + 4)], [0.16, 1])
  return (
    <motion.span className={index >= ANSWER_FROM ? 'text-primary' : undefined} style={{ opacity: still ? 1 : opacity }}>
      {word}{' '}
    </motion.span>
  )
}

/** The problem in three sentences, lit word by word as the page is scrolled. */
const ScrollStatement: React.FC = () => {
  const ref = useRef<HTMLParagraphElement>(null)
  const still = useMediaQuery(REDUCED_MOTION_QUERY)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 80%', 'end 45%'] })
  return (
    <section className='grid items-center gap-10 py-10 md:py-20 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]'>
      <p
        ref={ref}
        className='font-display text-3xl font-bold leading-[1.18] tracking-tight text-foreground md:text-5xl md:leading-[1.14]'
      >
        <span className='sr-only'>{TEXT}</span>
        <span aria-hidden>
          {WORDS.map((word, i) => (
            <Word key={i} word={word} index={i} progress={scrollYProgress} still={still} />
          ))}
        </span>
      </p>
      <VaultStage owners={OWNERS} approved={NO_APPROVALS} look={restingLook} className='hidden h-96 w-full lg:flex' />
    </section>
  )
}

export default ScrollStatement
