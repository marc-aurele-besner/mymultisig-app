import type { VaultLook } from './script'

// The page has one vault and several places it can sit. Each `VaultStage`
// registers its element here; the canvas moves the vault between them.
export interface Stage {
  element: HTMLElement
  owners: string[]
  // Called once per drawn frame, `dt` in seconds
  look: (dt: number) => VaultLook
}

// What the running scene offers back to the page.
export interface VaultScene {
  // Index of the ring under a viewport point, or -1
  pick: (x: number, y: number) => number
  highlight: (ring: number) => void
  spin: (dx: number, dy: number) => void
  strike: (x: number, y: number) => void
}

const stages = new Set<Stage>()
const listeners = new Set<() => void>()
let scene: VaultScene | null = null

export const addStage = (stage: Stage) => {
  stages.add(stage)
  return () => {
    stages.delete(stage)
  }
}

export const allStages = () => stages

// Set once the first frame is on screen, so the drawn figure can step aside.
export const setScene = (next: VaultScene | null) => {
  scene = next
  listeners.forEach((listener) => listener())
}

export const getScene = () => scene

export const subscribeScene = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
