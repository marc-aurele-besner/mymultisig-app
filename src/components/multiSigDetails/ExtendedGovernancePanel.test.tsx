// Run with `bun test src/components/multiSigDetails/`. "Seat claimed" is shown
// only for a successful receipt of the takeover that was sent.
import { type Abi } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import {
  answer,
  installMockChain,
  mockSonner,
  mount,
  OWNER,
  settle,
  successes,
  toasts,
  allText,
  type Fate,
  type MockChain
} from '../../test/mockChain'
import { buttons, click } from '../../test/miniDom'
import { act } from 'react'

mockSonner()
const { default: ExtendedGovernancePanel } = await import('./ExtendedGovernancePanel')

const WALLET = '0x1111111111111111111111111111111111111111' as const
const INACTIVE = '0x5555555555555555555555555555555555555555' as const
const abi = MyMultiSigExtended as Abi

let chain: MockChain
let restore: () => void
let unmount: () => Promise<void> = async () => {}
beforeEach(() => {
  ;({ chain, restore } = installMockChain())
  toasts.length = 0
})
afterEach(async () => {
  await unmount()
  restore()
})

const claim = async (fate: Fate) => {
  chain.fate = fate
  answer(chain, abi, 'version', () => '0.5.2')
  answer(chain, abi, 'getOwners', () => [INACTIVE])
  answer(chain, abi, 'allowOnlyOwnerRequest', () => false)
  answer(chain, abi, 'minimumTransferInactiveOwnershipAfter', () => 1n)
  answer(chain, abi, 'ownerSettings', () => [1n, 1n, OWNER])
  const view = await mount(() => <ExtendedGovernancePanel multiSigAddress={WALLET} owners={[INACTIVE]} />)
  unmount = view.unmount
  await act(async () => void expect(click(view.container, 'Take over this seat now')).toBe(true))
  await settle(500)
  return () => buttons(view.container).map((b) => b.textContent)
}

it.each(['success', 'speedup'] as Fate[])('%s shows the seat as claimed', async (fate) => {
  const labels = await claim(fate)
  expect(labels()).toContain('Seat claimed')
  expect(successes()).toEqual(['Seat claimed'])
})

it.each(['reverted', 'cancelled', 'replaced', 'unreadable'] as Fate[])('%s does not', async (fate) => {
  const labels = await claim(fate)
  expect(labels()).not.toContain('Seat claimed')
  expect(successes()).toEqual([])
  expect(allText()).toContain(fate === 'unreadable' ? 'unknown' : 'was not claimed')
})
