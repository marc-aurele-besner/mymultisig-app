import { describe, expect, it } from 'vitest'

import { explain, nextKeyState, outcomeFor, type KeyState } from './threshold'

const keys = (safe: number, lost: number, stolen: number): KeyState[] => [
  ...Array<KeyState>(safe).fill('safe'),
  ...Array<KeyState>(lost).fill('lost'),
  ...Array<KeyState>(stolen).fill('stolen')
]

describe('outcomeFor', () => {
  it('survives one lost or stolen key with 2 of 3', () => {
    expect(outcomeFor(keys(2, 1, 0), 2)).toBe('working')
    expect(outcomeFor(keys(2, 0, 1), 2)).toBe('working')
  })

  it('is stuck after one lost key with 2 of 2', () => {
    expect(outcomeFor(keys(1, 1, 0), 2)).toBe('stuck')
    expect(outcomeFor(keys(1, 0, 1), 2)).toBe('stuck')
  })

  it('is taken once the stolen keys reach the threshold, even if enough owners remain', () => {
    expect(outcomeFor(keys(1, 0, 2), 2)).toBe('taken')
    expect(outcomeFor(keys(3, 0, 3), 3)).toBe('taken')
  })
})

describe('explain', () => {
  it('reads as a sentence in every state', () => {
    expect(explain(keys(3, 0, 0), 2).text).toBe('Any 2 of the 3 owners can send a payment.')
    expect(explain(keys(2, 0, 0), 2).text).toBe('Both owners must approve every payment.')
    expect(explain(keys(1, 1, 0), 2).text).toBe('Only 1 owner can still approve, and a payment needs 2.')
    expect(explain(keys(0, 3, 0), 2).text).toBe('No owner can still approve, and a payment needs 2.')
    expect(explain(keys(2, 0, 1), 2).text).toBe(
      'The 2 owners left can approve payments, and can vote to replace the missing one. The thief cannot reach the threshold.'
    )
  })
})

describe('nextKeyState', () => {
  it('goes round', () => {
    expect((['safe', 'lost', 'stolen'] as const).map(nextKeyState)).toEqual(['lost', 'stolen', 'safe'])
  })
})
