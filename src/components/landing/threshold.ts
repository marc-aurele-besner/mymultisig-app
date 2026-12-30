// What a lost or stolen key does to a shared wallet, as plain functions.

export type KeyState = 'safe' | 'lost' | 'stolen'

export interface Setup {
  owners: number
  approvals: number
  suits: string
}

export const SETUPS: Setup[] = [
  { owners: 2, approvals: 2, suits: 'Two co-founders or a couple who decide everything together.' },
  { owners: 3, approvals: 2, suits: 'Small teams and families. A good first choice.' },
  { owners: 5, approvals: 3, suits: 'Communities and larger shared funds.' }
]

export const nextKeyState = (state: KeyState): KeyState =>
  state === 'safe' ? 'lost' : state === 'lost' ? 'stolen' : 'safe'

export type Outcome = 'working' | 'stuck' | 'taken'

export const outcomeFor = (keys: KeyState[], approvals: number): Outcome => {
  if (keys.filter((key) => key === 'stolen').length >= approvals) return 'taken'
  return keys.filter((key) => key === 'safe').length >= approvals ? 'working' : 'stuck'
}

const people = (count: number) => (count === 1 ? '1 owner' : `${count} owners`)

export const explain = (keys: KeyState[], approvals: number): { title: string; text: string } => {
  const safe = keys.filter((key) => key === 'safe').length
  const stolen = keys.filter((key) => key === 'stolen').length
  const outcome = outcomeFor(keys, approvals)
  if (outcome === 'taken') {
    return {
      title: 'The funds can be taken.',
      text: `A thief holding ${stolen} keys can give all ${approvals} approvals.`
    }
  }
  if (outcome === 'stuck') {
    return {
      title: 'The funds are stuck.',
      text: `${safe === 0 ? 'No owner' : `Only ${people(safe)}`} can still approve, and a payment needs ${approvals}.${
        stolen > 0 ? ' The thief cannot move them either.' : ''
      }`
    }
  }
  if (safe === keys.length) {
    return {
      title: 'Everything works.',
      text:
        approvals === keys.length
          ? `${keys.length === 2 ? 'Both' : `All ${keys.length}`} owners must approve every payment.`
          : `Any ${approvals} of the ${keys.length} owners can send a payment.`
    }
  }
  return {
    title: 'Still safe, still working.',
    text: `The ${people(safe)} left can approve payments, and can vote to replace the missing ${
      keys.length - safe === 1 ? 'one' : 'ones'
    }.${stolen > 0 ? ' The thief cannot reach the threshold.' : ''}`
  }
}
