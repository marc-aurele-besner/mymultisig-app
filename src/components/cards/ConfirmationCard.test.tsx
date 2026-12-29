// Run with `bun test src/components/cards/`. A wallet is announced as deployed
// only for a successful receipt of the creation that was sent.

import {
  installMockChain,
  mockSonner,
  mount,
  SENT_HASH,
  settle,
  type Fate,
  type MockChain
} from '../../test/mockChain'

mockSonner()
const { default: ConfirmationCard } = await import('./ConfirmationCard')

let chain: MockChain
let restore: () => void
let unmount: () => Promise<void> = async () => {}
beforeEach(() => {
  ;({ chain, restore } = installMockChain())
})
afterEach(async () => {
  await unmount()
  restore()
})

const FACTORY = '0x6666666666666666666666666666666666666666' as const

const show = async (fate: Fate) => {
  chain.fate = fate
  chain.sent.push({ to: FACTORY, data: '0x12345678', value: 0n })
  const view = await mount(() => (
    <ConfirmationCard hash={SENT_HASH} multiSigFactoryAddress={FACTORY} constructorArgs={undefined as never} />
  ))
  unmount = view.unmount
  await settle(400)
  return view.container.textContent as string
}

it.each(['success', 'speedup'] as Fate[])('%s says the multisig is deployed', async (fate) => {
  expect(await show(fate)).toContain('has been deployed')
})

it.each([
  ['reverted', 'was not deployed'],
  ['cancelled', 'was not deployed'],
  ['replaced', 'was not deployed'],
  ['unreadable', 'unknown']
] as [Fate, string][])('%s does not', async (fate, words) => {
  const text = await show(fate)
  expect(text).not.toContain('has been deployed')
  expect(text).toContain(words)
})
