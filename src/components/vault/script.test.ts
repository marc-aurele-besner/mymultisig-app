import { describe, expect, it } from 'vitest'

import {
  HOLD_MS,
  LEAVE_MS,
  PAYMENT_MS,
  STEP_STARTS,
  THRESHOLD,
  approvedFlags,
  cycleAt,
  finaleLook,
  howItWorksLook,
  legAt,
  phaseAt,
  stepAt
} from './script'

describe('howItWorksLook', () => {
  it('never lets the payment leave before the threshold is met', () => {
    for (let p = 0; p <= 1; p += 0.005) {
      const look = howItWorksLook(p)
      const approved = approvedFlags(look).filter(Boolean).length
      if (look.cycle > 0) expect(approved).toBeGreaterThanOrEqual(THRESHOLD)
    }
  })

  it('opens the vault only once the threshold is met, and fully before the payment leaves', () => {
    for (let p = 0; p <= 1; p += 0.005) {
      const look = howItWorksLook(p)
      if (look.open > 0) expect(approvedFlags(look).filter(Boolean).length).toBeGreaterThanOrEqual(THRESHOLD)
      if (look.cycle > 0) expect(look.open).toBe(1)
    }
  })

  it('engraves every owner before anyone approves', () => {
    for (let p = 0; p <= 1; p += 0.005) {
      const look = howItWorksLook(p)
      if (look.approvals.some((value) => value > 0)) expect(look.claims).toEqual([1, 1, 1])
    }
  })

  it("starts in parts and ends sent, open without the third owner's approval", () => {
    expect(howItWorksLook(0)).toEqual({ explode: 1, claims: [0, 0, 0], approvals: [0, 0, 0], open: 0, cycle: 0 })
    expect(howItWorksLook(1)).toEqual({ explode: 0, claims: [1, 1, 1], approvals: [1, 1, 0], open: 1, cycle: 1 })
  })
})

describe('finaleLook', () => {
  it('ends whole, with every owner on board', () => {
    expect(finaleLook(1)).toEqual({ explode: 0, claims: [1, 1, 1], approvals: [1, 1, 1], open: 0, cycle: 2 })
  })
})

describe('stepAt', () => {
  it('changes step exactly at each start', () => {
    expect(STEP_STARTS.map(stepAt)).toEqual([0, 1, 2, 3])
    expect(stepAt(1)).toBe(3)
  })
})

describe('legAt', () => {
  const stages = [{ y: 0 }, { y: 1000 }, { y: 3000 }]

  it('has no leg without stages', () => {
    expect(legAt([], 100)).toBeNull()
  })

  it('stays on the first and last stage beyond the ends', () => {
    expect(legAt(stages, -500)).toEqual({ from: 0, to: 0, t: 0 })
    expect(legAt(stages, 9000)).toEqual({ from: 2, to: 2, t: 0 })
  })

  it('stays seated near a stage and crosses in between', () => {
    expect(legAt(stages, 200)).toEqual({ from: 0, to: 1, t: 0 })
    expect(legAt(stages, 500)?.t).toBeCloseTo(0.5)
    expect(legAt(stages, 900)).toEqual({ from: 0, to: 1, t: 1 })
    expect(legAt(stages, 1000)).toEqual({ from: 1, to: 2, t: 0 })
  })
})

describe('payment timing', () => {
  it('holds, leaves, then forms a new payload', () => {
    expect(cycleAt(null)).toBe(0)
    expect(cycleAt(HOLD_MS - 1)).toBe(0)
    expect(cycleAt(HOLD_MS + LEAVE_MS)).toBe(1)
    expect(cycleAt(PAYMENT_MS)).toBe(2)
    expect(cycleAt(PAYMENT_MS * 2)).toBe(2)
  })

  it('names the phase shown to the visitor', () => {
    expect([null, 0, HOLD_MS].map(phaseAt)).toEqual(['waiting', 'ready', 'sent'])
  })
})
