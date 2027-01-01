// Run with `bun test src/components/`. A wallet address can exist on several
// chains: the queue, overview, Inbox and request page say which one a request
// belongs to and offer to run it there only.
import React, { act } from 'react'
import { encodeFunctionData, type Abi } from 'viem'
import { getChainId } from 'wagmi/actions'
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime'
import { polygon, sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { answer, installMockChain, mockSonner, mount, OWNER, settle, until } from '../../test/mockChain'
import { buttons, click, installMiniDom } from '../../test/miniDom'
import type { MultiSig, MultiSigTransactionRequest } from '../../models/MultiSigs'

mockSonner()

const WALLET = '0x1111111111111111111111111111111111111111' as const
const abi = MyMultiSigExtended as Abi

const request = (id: string, chainId?: number, extra: Partial<MultiSigTransactionRequest> = {}) =>
  ({
    id,
    multiSigAddress: WALLET,
    request: {
      to: OWNER,
      value: '1',
      data: '0x',
      txnGas: '35000',
      signatures: '0x',
      ...(chainId != null ? { chainId } : {})
    },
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
    cancelledBy: '',
    ...extra
  }) as MultiSigTransactionRequest

// Another network's request heads the list: the server orders all chains as one.
const away = request('away-request', polygon.id)
const home = request('home-request', sepolia.id)
const old = request('old-request')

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
const details = { name: 'Test', version: '0.5.3', threshold: 1, ownerCount: 1, nonce: 5, owners: [OWNER] }

let served: MultiSigTransactionRequest[] = []
let mockChain: ReturnType<typeof installMockChain>

let restoreDom: () => void
beforeAll(() => {
  restoreDom = installMiniDom()
  Object.assign(globalThis, { HTMLElement: class {}, SVGElement: class {} })
})
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 500))
  delete (globalThis as any).HTMLElement
  delete (globalThis as any).SVGElement
  restoreDom()
})

beforeEach(() => {
  served = [away, home, old]
  mockChain = installMockChain()
  const { chain } = mockChain
  answer(chain, abi, 'name', () => 'Test')
  answer(chain, abi, 'version', () => '0.5.3')
  answer(chain, abi, 'nonce', () => 5n)
  answer(chain, abi, 'threshold', () => 1)
  answer(chain, abi, 'ownerCount', () => 1)
  answer(chain, abi, 'getOwners', () => [OWNER])
  answer(chain, abi, 'isOwner', () => true)
  answer(chain, abi, 'allowOnlyOwnerRequest', () => false)
  answer(chain, abi, 'timelockDelay', () => 0n)
  answer(chain, abi, 'getApprovedOwners', () => [])
  answer(chain, abi, 'scheduledReadyAt', () => 0n)
  const chainFetch = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.startsWith('/api/multisig-requests?')) return Response.json({ content: served, walletNonce: 5 })
    if (url.startsWith('/api/multisig-requests/'))
      return Response.json({ content: served.filter((r) => url.includes(r.id)) })
    return chainFetch(input, init)
  }) as typeof fetch
})
afterEach(() => mockChain.restore())

const textOf = (page: { container: unknown }) => String((page.container as any).textContent)
const count = (text: string, part: string) => text.split(part).length - 1

it('marks another network in the queue list and leaves it out of the queue', async () => {
  const { default: MultiSigRequestList } = await import('./MultiSigRequestList')
  const page = await mount(() => <MultiSigRequestList multiSigAddress={WALLET} multiSigDetails={details} />)
  await until(() => textOf(page).includes('away-request'), 'the rows')
  const text = textOf(page)
  // The chain list of this page holds Sepolia only.
  expect(count(text, 'On chain 137')).toBe(1)
  // The two rows of the connected chain, and only those.
  expect(text).toContain('#1 of 2')
  expect(text).toContain('#2 of 2')
  expect(text).not.toContain('of 3')
  expect(count(text, 'Next')).toBe(1)
  expect(count(text, 'Review & sign')).toBe(2)
  expect(count(text, 'Your signature')).toBe(2)
  expect(count(text, 'Network not recorded')).toBe(1)
  expect(text.indexOf('Next')).toBeGreaterThan(text.indexOf('home-request'))
  await page.unmount()
})

it('keeps another network out of the overview card, and says it is there', async () => {
  const { default: MultiSigOverview } = await import('./MultiSigOverview')
  const page = await mount(() => <MultiSigOverview multiSigAddress={WALLET} />)
  await until(() => textOf(page).includes('Next up'), 'the card')
  const text = textOf(page)
  expect(text).toContain('2 in the queue')
  expect(text).toContain('plus 1 on other networks')
  expect(text).toContain('away-request — on chain 137')
  expect(text.indexOf('home-request')).toBeLessThan(text.indexOf('away-request'))
  await page.unmount()
})

it('says so when only another network has requests', async () => {
  served = [away]
  const { default: MultiSigOverview } = await import('./MultiSigOverview')
  const page = await mount(() => <MultiSigOverview multiSigAddress={WALLET} />)
  await until(() => textOf(page).includes('The queue is clear'), 'the card')
  expect(textOf(page)).toContain('The queue is clear on Sepolia')
  expect(textOf(page)).toContain('away-request — on chain 137')
  expect(textOf(page)).not.toContain('Review & sign')
  await page.unmount()
})

it('offers another network in the Inbox only as a switch to it', async () => {
  const { InboxProvider, default: useInbox } = await import('../../hooks/useInbox')
  const { default: InboxSection } = await import('../inbox/InboxSection')
  const { default: useMultiSigs } = await import('../../states/multiSigs')
  useMultiSigs.setState({
    multiSigs: [wallet, { ...wallet, chainId: polygon.id, chainName: 'Polygon', threshold: 3 }]
  })
  let items: ReturnType<typeof useInbox>['items'] = []
  const Probe = () => {
    items = useInbox().items
    return <InboxSection title='All' items={items} emptyText='' />
  }
  const opened: string[] = []
  const router = { push: async (href: string) => void opened.push(href) } as any
  const page = await mount(
    () => (
      <RouterContext.Provider value={router}>
        <InboxProvider>
          <Probe />
        </InboxProvider>
      </RouterContext.Provider>
    ),
    sepolia,
    [polygon]
  )
  await until(() => items.length === 3, 'the items')
  const of = (id: string) => items.find((item) => item.request.id === id)!
  expect(of('away-request').otherChainId).toBe(polygon.id)
  // Its threshold is the one of the wallet on its own chain.
  expect(of('away-request').wallet.threshold).toBe(3)
  expect(of('home-request').otherChainId).toBeUndefined()
  expect(of('old-request').otherChainId).toBeUndefined()
  const rows = buttons(page.container).map((b) => String(b.textContent))
  const awayRow = rows.find((row) => row.includes('away-request'))!
  expect(awayRow).toContain('On Polygon')
  expect(awayRow).toContain('Switch to Polygon')
  expect(awayRow).not.toContain('Review & sign')
  expect(rows.find((row) => row.includes('old-request'))).toContain('Network not recorded')
  await act(async () => void click(page.container, awayRow))
  await until(() => getChainId(page.config) === polygon.id, 'the switch')
  expect(opened).toEqual(['/request/away-request'])
  await page.unmount()
  useMultiSigs.setState({ multiSigs: [] })
})

const detail = async (id: string) => {
  const { default: MultiSigRequestDetail } = await import('./MultiSigRequestDetail')
  return mount(() => <MultiSigRequestDetail address={OWNER} multiSigRequestId={id} />, sepolia, [polygon])
}

it('names the chain of another network request and offers only to switch to it', async () => {
  const page = await detail('away-request')
  await until(() => textOf(page).includes('away-request'), 'the request')
  await settle()
  const text = textOf(page)
  expect(text).toContain('This request belongs to Polygon, and you are on Sepolia')
  const labels = buttons(page.container).map((b) => String(b.textContent))
  expect(labels).toContain('Switch to Polygon')
  for (const action of ['Sign', 'Execute', 'Approve', 'Schedule', 'Reset'])
    expect(labels.filter((label) => label.startsWith(action))).toEqual([])
  await act(async () => void click(page.container, 'Switch to Polygon'))
  await until(() => !textOf(page).includes('This request belongs to'), 'the switch')
  await page.unmount()
})

it('says when a request records no chain, and keeps it usable', async () => {
  const page = await detail('old-request')
  await until(() => textOf(page).includes('Sign transaction request'), 'the sign button')
  expect(textOf(page)).toContain('The network of this request is not recorded')
  await page.unmount()
})

describe('the steps of a batch on another network', () => {
  const steps = [1, 2].map((value) => ({ to: OWNER, value: String(value), data: '0x' as const, txnGas: '35000' }))
  const encode = (list: typeof steps) =>
    encodeFunctionData({
      abi,
      functionName: 'multiRequest',
      args: [list.map((s) => s.to), list.map((s) => BigInt(s.value)), list.map((s) => s.data), list.map(() => 35000n)]
    })
  const DIFFERS = 'The step list stored with this request does not match its signed calldata.'
  const EMPTY = 'The signed batch contains no steps.'
  const UNREADABLE = 'That calldata cannot be read as a batch, so no steps are listed.'

  const textFor = async (args: Partial<MultiSigTransactionRequest['request']>) => {
    const base = request('batch-request', polygon.id)
    served = [{ ...base, request: { ...base.request, to: WALLET, value: '0', data: encode(steps), ...args } }]
    const page = await detail('batch-request')
    await until(() => textOf(page).includes('batch-request'), 'the request')
    await settle()
    const text = textOf(page)
    const labels = buttons(page.container).map((b) => String(b.textContent))
    await page.unmount()
    for (const action of ['Sign', 'Execute', 'Approve', 'Schedule', 'Reset'])
      expect(labels.filter((label) => label.startsWith(action))).toEqual([])
    return text
  }

  it('are counted from the signed calldata when none are stored', async () => {
    const text = await textFor({})
    expect(text).toContain('Batch steps2')
    expect(text).not.toContain(DIFFERS)
  })

  it('are counted from the signed calldata, with a warning, when the stored list differs', async () => {
    const text = await textFor({ batchSteps: [steps[0]!] })
    expect(text).toContain('Batch steps2')
    expect(text).toContain(DIFFERS)
    expect(text).toContain('The steps shown here are read from the signed calldata.')
  })

  it('are not counted when the calldata is not a batch', async () => {
    const text = await textFor({ data: '0xdeadbeef', batchSteps: steps })
    expect(text).not.toContain('Batch steps')
    expect(text).toContain(DIFFERS)
    expect(text).toContain(UNREADABLE)
  })

  it.each([
    ['empty', []],
    ['absent', undefined]
  ])('are said to be unreadable for a batch call that is not canonical, stored list %s', async (_, batchSteps) => {
    const text = await textFor({ data: `${encode(steps)}00`, batchSteps })
    expect(text).toContain('cannot be read as a batch')
    expect(text).not.toContain(DIFFERS)
    expect(text).not.toContain('Batch steps')
  })

  it('say nothing about a call that is no batch', async () => {
    const text = await textFor({ data: '0xdeadbeef' })
    expect(text).not.toContain('cannot be read as a batch')
    expect(text).not.toContain(DIFFERS)
  })

  it.each([
    ['empty', []],
    ['absent', undefined]
  ])('are said to be none when the signed batch is empty and the stored list is %s', async (_, batchSteps) => {
    const text = await textFor({ data: encode([]), batchSteps })
    expect(text).toContain(EMPTY)
    expect(text).not.toContain(DIFFERS)
    expect(text).not.toContain('Batch steps')
  })
})
