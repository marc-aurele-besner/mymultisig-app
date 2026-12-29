import { useCallback, useEffect, useRef, useState } from 'react'

import { HOLD_MS, IDLE_LOOK, PAYMENT_MS, THRESHOLD, cycleAt, type PaymentPhase, type VaultLook } from './script'

const REST_MS = 900

const toNumber = (given: boolean) => (given ? 1 : 0)

/**
 * A payment the visitor can approve. Reaching the threshold sends it, then the
 * vault forms a new payload and starts over from `initial`.
 */
const useApprovals = (initial: readonly [boolean, boolean, boolean], cycleBase = 0) => {
  const [given, setGiven] = useState<boolean[]>([...initial])
  const [phase, setPhase] = useState<PaymentPhase>('waiting')
  const metAt = useRef<number | null>(null)
  const latest = useRef(given)
  const initialRef = useRef(initial)

  useEffect(() => {
    latest.current = given
  }, [given])

  const met = given.filter(Boolean).length >= THRESHOLD

  useEffect(() => {
    if (!met) return
    metAt.current = performance.now()
    setPhase('ready')
    const send = setTimeout(() => setPhase('sent'), HOLD_MS)
    const reset = setTimeout(() => {
      metAt.current = null
      setPhase('waiting')
      setGiven([...initialRef.current])
    }, PAYMENT_MS + REST_MS)
    return () => {
      clearTimeout(send)
      clearTimeout(reset)
      metAt.current = null
    }
  }, [met])

  // Approvals are final once the payment is on its way
  const toggle = useCallback((index: number) => {
    setGiven((current) => {
      if (initialRef.current[index] || current.filter(Boolean).length >= THRESHOLD) return current
      return current.map((value, i) => (i === index ? !value : value))
    })
  }, [])

  const look = useCallback((): VaultLook => {
    const [a, b, c] = latest.current
    const elapsed = metAt.current === null ? null : performance.now() - metAt.current
    return {
      ...IDLE_LOOK,
      approvals: [toNumber(a), toNumber(b), toNumber(c)],
      cycle: cycleBase + cycleAt(elapsed)
    }
  }, [cycleBase])

  return { given, phase, toggle, look }
}

export default useApprovals
