// The vault's choreography as plain functions: no DOM, no three.js. The scene
// and the page both read from here, so what a ring does and what the text next
// to it says cannot drift apart.

export type Triple = [number, number, number]

// How the vault should look at one moment. The scene draws it, nothing else.
export interface VaultLook {
  // How far each owner's ring has swung into agreement, 0..1
  approvals: Triple
  // 1 = the vault is open: every ring lies in one plane, approved or not
  open: number
  // How much of each owner's name is engraved in their ring, 0..1
  claims: Triple
  // 1 = rings pulled apart along the axis, 0 = nested around the core
  explode: number
  // Position in the payment cycle: 0..1 the payload leaves, 1..2 a new one
  // forms. Whole cycles look identical, so 0, 2 and 4 are the same picture.
  cycle: number
}

export interface VaultOwner {
  name: string
  address: string
}

// Illustrative owners, the same three everywhere on the page.
export const OWNERS: VaultOwner[] = [
  { name: 'ava.eth', address: '0x7A3f…9C4e' },
  { name: 'sam.eth', address: '0xB81c…44D0' },
  { name: 'kim.eth', address: '0x03eE…F7a2' }
]

export const THRESHOLD = 2

export const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

export const lerp = (from: number, to: number, t: number) => from + (to - from) * t

// Eased 0..1 progress of `value` between two edges.
export const ramp = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

const mapTriple = (fn: (index: number) => number): Triple => [fn(0), fn(1), fn(2)]

export const mixLooks = (a: VaultLook, b: VaultLook, t: number): VaultLook => ({
  approvals: mapTriple((i) => lerp(a.approvals[i], b.approvals[i], t)),
  open: lerp(a.open, b.open, t),
  claims: mapTriple((i) => lerp(a.claims[i], b.claims[i], t)),
  explode: lerp(a.explode, b.explode, t),
  cycle: lerp(a.cycle, b.cycle, t)
})

export const IDLE_LOOK: VaultLook = { approvals: [0, 0, 0], open: 0, claims: [1, 1, 1], explode: 0, cycle: 0 }

// Scroll positions (0..1 through the pinned section) where each step begins.
export const STEP_STARTS = [0, 0.26, 0.5, 0.74] as const

export const stepAt = (progress: number) => STEP_STARTS.filter((start) => progress >= start).length - 1

// The "How it works" section: parts come together, owners are engraved, two of
// them approve, and that opens the vault: the third ring falls into line without
// its owner's approval, and the payment leaves through all three.
export const howItWorksLook = (progress: number): VaultLook => ({
  explode: 1 - ramp(0, 0.2, progress),
  claims: [ramp(0.25, 0.33, progress), ramp(0.32, 0.4, progress), ramp(0.39, 0.47, progress)],
  approvals: [ramp(0.52, 0.6, progress), ramp(0.63, 0.71, progress), 0],
  open: ramp(0.74, 0.84, progress),
  cycle: ramp(0.85, 1, progress)
})

// The end of the page: in parts as it enters, then whole, with every owner on
// board. `cycle` matches the stage above.
export const finaleLook = (progress: number): VaultLook => ({
  explode: 1 - ramp(0.25, 0.65, progress),
  claims: [1, 1, 1],
  approvals: [ramp(0.6, 0.76, progress), ramp(0.7, 0.86, progress), ramp(0.8, 0.96, progress)],
  open: 0,
  cycle: 2
})

// Approvals that count as given, for the text beside the vault.
export const approvedFlags = (look: VaultLook) => look.approvals.map((value) => value > 0.6)

export interface StagePoint {
  // Vertical centre of the stage, in viewport pixels
  y: number
}

export interface Leg {
  from: number
  to: number
  // 0 = the vault sits in `from`, 1 = it sits in `to`
  t: number
}

// Which two stages the vault is between, given their centres (top to bottom)
// and the centre of the viewport. It stays seated near either end and crosses
// in the middle, when both stages are leaving the screen.
export const legAt = (stages: StagePoint[], focusY: number): Leg | null => {
  if (stages.length === 0) return null
  const last = stages.length - 1
  if (focusY <= stages[0].y) return { from: 0, to: 0, t: 0 }
  for (let i = 0; i < last; i++) {
    const top = stages[i].y
    const bottom = stages[i + 1].y
    if (focusY < bottom) return { from: i, to: i + 1, t: ramp(0.3, 0.7, (focusY - top) / (bottom - top)) }
  }
  return { from: last, to: last, t: 0 }
}

// Timing of the payment that plays when a visitor gives enough approvals, in ms
export const HOLD_MS = 900
export const LEAVE_MS = 2600
export const REFORM_MS = 1800

export type PaymentPhase = 'waiting' | 'ready' | 'sent'

export const phaseAt = (elapsed: number | null): PaymentPhase =>
  elapsed === null ? 'waiting' : elapsed < HOLD_MS ? 'ready' : 'sent'

// Cycle position `elapsed` ms after the threshold was met.
export const cycleAt = (elapsed: number | null) => {
  if (elapsed === null || elapsed < HOLD_MS) return 0
  const leaving = elapsed - HOLD_MS
  if (leaving < LEAVE_MS) return leaving / LEAVE_MS
  return 1 + clamp01((leaving - LEAVE_MS) / REFORM_MS)
}

export const PAYMENT_MS = HOLD_MS + LEAVE_MS + REFORM_MS
