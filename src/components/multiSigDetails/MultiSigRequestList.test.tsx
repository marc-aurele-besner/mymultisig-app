// Run with `bun test src/components/`. The queue list and the Inbox mounted
// over a mocked chain and API: what they show for timelock schedules, and how
// many calls that takes.
import React, { act } from 'react'
import { decodeFunctionData, encodeFunctionResult, type Abi, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { answer, installMockChain, mount, mountHook, OWNER, until } from '../../test/mockChain'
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
// What the list API answers.
let served = rows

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
    if (url.startsWith('/api/multisig-requests?')) return Response.json({ content: served, walletNonce: 5 })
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

describe('signatures the server found out of date', () => {
  // One signature of the one needed: each would count as ready.
  const signed = (id: string, to: string, extra: Partial<MultiSigTransactionRequest> = {}) => ({
    ...request(id, to),
    signatures: ['0x1234'],
    ownerSigners: [OWNER],
    ...extra
  })
  const stale = signed('stale', '0x7777777777777777777777777777777777777777', {
    signatureCheck: { status: 'stale', staleSigners: [OWNER] }
  })
  const spent = signed('spent', '0x8888888888888888888888888888888888888888', { signatureCheck: { status: 'spent' } })
  const unknown = signed('unknown', '0x9999999999999999999999999999999999999999', {
    signatureCheck: { status: 'unknown' }
  })
  const valid = signed('valid-pinned', OWNER)
  valid.request = { ...valid.request, txnNonce: '7' }
  // Its own schedule used its signatures, whatever the server said.
  const scheduled = { ...recorded, signatureCheck: stale.signatureCheck }

  beforeEach(() => void (served = [stale, spent, unknown, valid, scheduled]))
  afterEach(() => void (served = rows))

  it('are not counted in the queue list, which says why', async () => {
    const { default: MultiSigRequestList } = await import('./MultiSigRequestList')
    const page = await mount(() => (
      <MultiSigRequestList
        multiSigAddress={WALLET}
        multiSigDetails={{ name: 'Test', version: '0.5.3', threshold: 1, ownerCount: 1, nonce: 5, owners: [OWNER] }}
      />
    ))
    const text = () => String((page.container as any).textContent)
    await until(() => text().includes('Scheduled — executable after'), 'the schedule')
    expect(text().match(/Needs signing again/g)).toHaveLength(1)
    expect(text().match(/Nonce already used — cannot run/g)).toHaveLength(1)
    expect(text().match(/Could not tell if signatures still verify/g)).toHaveLength(1)
    // Stale, spent, and the scheduled row, which holds no signature here.
    expect(text().match(/0 of 1 signature collected/g)).toHaveLength(3)
    expect(text().match(/Review & reset/g)).toHaveLength(1)
    expect(text()).not.toContain('Review & sign')
    await page.unmount()
  })

  it('do not count a signature with no signer', async () => {
    served = [{ ...stale, signatures: ['0x1234', '0x5678'], signatureCheck: { status: 'stale', staleSigners: [] } }]
    const { default: MultiSigRequestList } = await import('./MultiSigRequestList')
    const page = await mount(() => (
      <MultiSigRequestList
        multiSigAddress={WALLET}
        multiSigDetails={{ name: 'Test', version: '0.5.3', threshold: 2, ownerCount: 2, nonce: 5, owners: [OWNER] }}
      />
    ))
    const text = () => String((page.container as any).textContent)
    await until(() => text().includes('Needs signing again'), 'the row')
    expect(text()).toContain('1 of 2 signatures collected')
    await page.unmount()
  })

  it('do not make the next request ready on the overview', async () => {
    served = [stale]
    const { chain } = mockChain
    answer(chain, abi, 'threshold', () => 1)
    answer(chain, abi, 'ownerCount', () => 1)
    answer(chain, abi, 'getOwners', () => [OWNER])
    answer(chain, abi, 'isOwner', () => true)
    const { default: MultiSigOverview } = await import('./MultiSigOverview')
    const page = await mount(() => <MultiSigOverview multiSigAddress={WALLET} />)
    const text = () => String((page.container as any).textContent)
    await until(() => text().includes('it needs signing again'), 'the next request')
    expect(text()).toContain('Review & reset')
    expect(text()).not.toContain('Every signature is in')
    expect(text()).not.toContain('Review & execute')
    await page.unmount()
  })

  it('do not make a request ready in the Inbox', async () => {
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
    const of = (id: string) => items.find((item) => item.request.id === id)!
    await until(() => items.length > 0 && of(recorded.id).schedule != null, 'the schedule')
    expect(of('stale').status).toBe('outdated')
    expect(of('spent').status).toBe('outdated')
    // Could not tell: nothing changes but the note.
    expect(of('unknown').status).toBe('execute')
    expect(of('unknown').signatureCheck).toEqual({ status: 'unknown' })
    expect(of('valid-pinned').status).toBe('execute')
    expect(of('valid-pinned').signatureCheck).toBeUndefined()
    expect(of(recorded.id).status).toBe('scheduled')
    expect(of(recorded.id).signatureCheck).toBeUndefined()
    await page.unmount()
    useMultiSigs.setState({ multiSigs: [] })
  })
})

describe('timelock schedules on the overview', () => {
  // One signature of the one needed: each would count as ready without its schedule.
  const signed = (row: MultiSigTransactionRequest) => ({ ...row, signatures: ['0x1234'], ownerSigners: [OWNER] })

  afterEach(() => void (served = rows))

  const overview = async (queue: MultiSigTransactionRequest[], shows: string) => {
    served = queue
    const { chain } = mockChain
    answer(chain, abi, 'threshold', () => 1)
    answer(chain, abi, 'ownerCount', () => 1)
    answer(chain, abi, 'getOwners', () => [OWNER])
    answer(chain, abi, 'isOwner', () => true)
    let listReads = 0
    const apiFetch = globalThis.fetch
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input instanceof Request ? input.url : input).startsWith('/api/multisig-requests?')) listReads++
      return apiFetch(input, init)
    }) as typeof fetch
    const { default: MultiSigOverview } = await import('./MultiSigOverview')
    const page = await mount(() => <MultiSigOverview multiSigAddress={WALLET} />)
    const text = () => String((page.container as any).textContent)
    await until(() => text().includes(shows), shows)
    return { page, text, listReads: () => listReads }
  }

  it('does not offer to execute a request still waiting in the timelock', async () => {
    const { page, text, listReads } = await overview([signed(recorded)], 'Scheduled — executable after')
    expect(text()).toContain('Open request')
    expect(text()).not.toContain('Review & execute')
    expect(text()).not.toContain('Every signature is in')
    // The schedule used a nonce: the server is asked again about the others.
    await until(() => listReads() > 1, 'the reload')
    await page.unmount()
  })

  it('offers to execute a schedule that has elapsed', async () => {
    const { page, text } = await overview([elapsed], 'Scheduled — ready to execute')
    expect(text()).toContain('Review & execute')
    expect(text()).not.toContain('Review & sign')
    await page.unmount()
  })

  it('puts the next request that can move ahead of a waiting one', async () => {
    const { page, text } = await overview(
      [signed(recorded), unrecorded, plain[0]!],
      'Waiting for your signature'
    )
    expect(text()).toContain('Review & sign')
    // The waiting ones are still on the card.
    expect(text()).toContain('recorded-schedule')
    expect(text()).toContain('Scheduled — executable after')
    expect(text()).toContain('and 1 more in the timelock')
    await page.unmount()
  })

  it('says a schedule may be the request’s without holding it back', async () => {
    const { page, text } = await overview([unsigned], 'May be scheduled — executable after')
    expect(text()).toContain('Review & sign')
    await page.unmount()
  })
})

describe('a queue reloaded behind the screen', () => {
  it('keeps the list when the reload fails', async () => {
    const { default: useMultiSigRequests } = await import('../../hooks/useMultiSigRequests')
    const { result, unmount } = await mountHook(() => useMultiSigRequests(WALLET))
    await until(() => result.current.requests != null, 'the list')
    const working = globalThis.fetch
    const failures = [async () => Response.json({ message: 'no' }, { status: 500 }), async () => Promise.reject(new Error())]
    for (const failure of failures) {
      globalThis.fetch = failure as unknown as typeof fetch
      await act(async () => void (await result.current.reload()))
      expect(result.current.isError).toBe(false)
      expect(result.current.requests).toHaveLength(rows.length)
    }
    // A reload that was asked for still says so.
    await act(async () => void (await result.current.refetch()))
    expect(result.current.isError).toBe(true)
    globalThis.fetch = working
    await act(async () => void (await result.current.reload()))
    expect(result.current.isError).toBe(false)
    await unmount()
  })
})
