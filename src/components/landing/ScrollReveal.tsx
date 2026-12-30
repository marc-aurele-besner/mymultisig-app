import React, { useRef } from 'react'
import { motion, useScroll, useTransform } from 'framer-motion'

import useMediaQuery, { REDUCED_MOTION_QUERY } from '../vault/useMediaQuery'

interface ScrollRevealProps {
  children: React.ReactNode
  // Degrees it leans before it settles
  tilt?: number
  className?: string
}

/** Rises into place with the scroll itself, so it also plays backwards. */
const ScrollReveal: React.FC<ScrollRevealProps> = ({ children, tilt = 0, className }) => {
  // Measured on a still wrapper: the moving part would chase its own position
  const ref = useRef<HTMLDivElement>(null)
  const still = useMediaQuery(REDUCED_MOTION_QUERY)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 100%', 'start 72%'] })
  const opacity = useTransform(scrollYProgress, [0, 0.8], [0, 1])
  const y = useTransform(scrollYProgress, [0, 1], [56, 0])
  const rotate = useTransform(scrollYProgress, [0, 1], [tilt, 0])
  return (
    <div ref={ref} className={className}>
      <motion.div className='h-full' style={still ? { opacity: 1, y: 0, rotate: 0 } : { opacity, y, rotate }}>
        {children}
      </motion.div>
    </div>
  )
}

export default ScrollReveal
