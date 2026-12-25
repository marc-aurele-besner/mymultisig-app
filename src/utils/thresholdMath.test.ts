import { analyseThreshold, chanceOfAtLeast, combinations, formatChance } from './thresholdMath'

describe('thresholdMath', () => {
  it('counts the groups that can approve', () => {
    expect(combinations(3, 2)).toBe(3)
    expect(combinations(5, 3)).toBe(10)
    expect(combinations(2, 3)).toBe(0)
  })

  it('computes binomial tails', () => {
    expect(chanceOfAtLeast(1, 1, 0.05)).toBeCloseTo(0.05)
    // 2 of 3: 3 * 0.05^2 * 0.95 + 0.05^3
    expect(chanceOfAtLeast(3, 2, 0.05)).toBeCloseTo(0.00725)
    expect(chanceOfAtLeast(4, 0, 0.3)).toBeCloseTo(1)
  })

  it('describes a 2-of-3 and a 2-of-2', () => {
    expect(analyseThreshold(3, 2, 0.05, 0.05)).toMatchObject({
      canLose: 1,
      toSteal: 2,
      approvingGroups: 3,
      splitPossible: false
    })
    const twoOfTwo = analyseThreshold(2, 2, 0.05, 0.05)
    expect(twoOfTwo.canLose).toBe(0)
    // Either key lost freezes the wallet: 1 - 0.95^2
    expect(twoOfTwo.freezeChance).toBeCloseTo(0.0975)
    expect(twoOfTwo.theftChance).toBeCloseTo(0.0025)
  })

  it('flags setups where two groups can both approve', () => {
    expect(analyseThreshold(4, 2, 0.05, 0.05).splitPossible).toBe(true)
    expect(analyseThreshold(5, 3, 0.05, 0.05).splitPossible).toBe(false)
  })

  it('formats small chances without rounding them to zero', () => {
    expect(formatChance(0.0975)).toBe('9.75%')
    expect(formatChance(0.0025)).toBe('0.25%')
    expect(formatChance(0.00001)).toBe('< 0.01%')
    expect(formatChance(0)).toBe('0%')
  })
})
