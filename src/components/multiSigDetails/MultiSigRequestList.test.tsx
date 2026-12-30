// Run with `bun test src/components/`. The queue list and the Inbox mounted
// over a mocked chain and API: what they show for timelock schedules, and how
// many calls that takes.
import React, { act } from 'react'
import { decodeFunctionData, encodeFunctionResult, type Abi, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { answer, installMockChain, mount, OWNER, until } from '../../test/mockChain'
import type { MultiSig, MultiSigTransactionRequest } from '../../models/MultiSigs'
import { scheduleHashAt } from '../../utils/queueSchedules'

const WALLET = '0x1111111111111111111111111111111111111111' as const
const abi = MyMultiSigExtended as Abi
const LATER = 4_000_000_000n

const request = (id: string, to: string, extra: Partial<MultiSigTransactionRequest['request']> = {}) =>
  ({
    id,
    multiSigAddress: WALLET,
    request: { to: to as Hex, value: '1', data: '0x' as Hex, txnGas: '35000', signatures: '0x', ...extra },
    description: id,
    submitter: OWNER,
    signatures: [],
    ownerSigners: [],
    dateSubmitted: '1',
    dateExecuted: '',
    isActive: true,
    isExecuted: false,
    isCancelled: false,
    isConfirmed: false,
    isSuccessful: false,
    dateCancelled: '',
    cancelledBy: ''
  }) as MultiSigTransactionRequest

const recorded = request('recorded-schedule', '0x3333333333333333333333333333333333333333', { scheduledNonce: '3' })
const unrecorded = request('unrecorded-schedule', '0x4444444444444444444444444444444444444444')
const elapsed = request('elapsed-schedule', '0x5555555555555555555555555555555555555555', { txnNonce: '2' })
// Enough rows that one call each would show up.
const plain = Array.from({ length: 12 }, (_, i) => request(`plain-${i}`, OWNER, { value: String(i + 2) }))
// Nothing ties this schedule to its request.
const unsigned = request('unsigned-schedule', '0x6666666666666666666666666666666666666666')
const rows = [recorded, unrecorded, elapsed, unsigned, ...plain]

const wallet: MultiSig = {
  chainId: sepolia.id,
  chainName: 'Sepolia',
  factoryAddress: WALLET,
  id: 1,
  name: 'Treasury',
  version: '0.5.3',
  address: WALLET,
  threshold: 1,
  ownerCount: 1,
  nonce: 5,
  owners: [OWNER]
}

const hashAt = (row: MultiSigTransactionRequest, nonce: bigint) =>
  scheduleHashAt({ chainId: sepolia.id, wallet: WALLET, name: 'Test', version: '0.5.3', args: row.request })(nonce)

const schedules = new Map<Hex, bigint>([
  [hashAt(recorded, 3n), LATER],
  [hashAt(unrecorded, 4n), LATER],
  [hashAt(elapsed, 2n), 100n],
  [hashAt(unsigned, 4n), LATER]
])

// Anvil's first public dev key; nothing here ever reaches a real chain.
const signer = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')
beforeAll(async () => {
  unrecorded.signatures = [await signer.sign({ hash: hashAt(unrecorded, 4n) })]
  unrecorded.ownerSigners = [signer.address]
})

let mockChain: ReturnType<typeof installMockChain>
let calls = 0

// The list's entrance animation asks what it is animating.
beforeAll(() => {
  Object.assign(globalThis, { HTMLElement: class {}, SVGElement: class {} })
})
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 500))
  delete (globalThis as any).HTMLElement
  delete (globalThis as any).SVGElement
})

beforeEach(() => {
  mockChain = installMockChain()
  const { chain } = mockChain
  answer(chain, abi, 'name', () => 'Test')
  answer(chain, abi, 'version', () => '0.5.3')
  answer(chain, abi, 'nonce', () => 5n)
  answer(chain, abi, 'timelockDelay', () => 60n)
  answer(chain, abi, 'getApprovedOwners', () => [])
  answer(chain, abi, 'scheduledReadyAt', () => 0n)
  const [selector] = [...chain.reads.keys()].slice(-1)
  chain.reads.set(selector!, (data) => {
    const hash = decodeFunctionData({ abi, data }).args![0] as Hex
    return encodeFunctionResult({ abi, functionName: 'scheduledReadyAt', result: schedules.get(hash) ?? 0n })
  })

  const chainFetch = globalThis.fetch
  calls = 0
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.startsWith('/api/multisig-requests?')) return Response.json({ content: rows, walletNonce: 5 })
    if (String(init?.body).includes('eth_call')) calls++
    return chainFetch(input, init)
  }) as typeof fetch
})
afterEach(() => mockChain.restore())

// One read of the wallet, the schedules in a few shared multicalls, and the
// approvals of the hits.
const MOST_CALLS = 10

it('shows schedules in the queue list without one call per row', async () => {
  const { default: MultiSigRequestList } = await import('./MultiSigRequestList')
  const page = await mount(() => (
    <MultiSigRequestList
      multiSigAddress={WALLET}
      multiSigDetails={{ name: 'Test', version: '0.5.3', threshold: 1, ownerCount: 1, nonce: 5, owners: [OWNER] }}
    />
  ))
  const text = () => String((page.container as any).textContent)
  await until(() => text().includes('Scheduled — executable after'), 'the schedule')
  expect(text()).toContain('Scheduled — ready to execute')
  expect(text()).toContain(new Date(Number(LATER) * 1000).toLocaleString())
  expect(text()).toContain('May be scheduled — executable after')
  // The first row is at the wallet nonce, but the timelock has it.
  expect(text()).not.toContain('Next')
  // The twelve plain rows carry no badge.
  expect(text().match(/Scheduled —/g)).toHaveLength(3)
  expect(calls).toBeLessThanOrEqual(MOST_CALLS)
  const before = calls
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)))
  expect(calls).toBe(before)
  await page.unmount()
})

it('keeps scheduled requests out of the Inbox actions until they are ready', async () => {
  const { InboxProvider, default: useInbox } = await import('../../hooks/useInbox')
  const { default: useMultiSigs } = await import('../../states/multiSigs')
  useMultiSigs.setState({ multiSigs: [wallet] })
  let items: ReturnType<typeof useInbox>['items'] = []
  const Probe = () => {
    items = useInbox().items
    return null
  }
  const page = await mount(() => (
    <InboxProvider>
      <Probe />
    </InboxProvider>
  ))
  const of = (row: MultiSigTransactionRequest) => items.find((item) => item.request.id === row.id)!
  await until(() => items.length > 0 && of(recorded).schedule != null, 'the schedule')
  expect(of(recorded).status).toBe('scheduled')
  expect(of(unrecorded).status).toBe('scheduled')
  expect(of(elapsed).status).toBe('execute')
  expect(of(recorded).scheduleText).toMatch(/^Scheduled — executable after/)
  // It may be another request's schedule: this one is still to be signed.
  expect(of(unsigned).status).toBe('sign')
  expect(of(unsigned).scheduleText).toMatch(/^May be scheduled/)
  expect(of(plain[0]!).status).toBe('sign')
  expect(calls).toBeLessThanOrEqual(MOST_CALLS)
  await page.unmount()
  useMultiSigs.setState({ multiSigs: [] })
})
