// Run with `bun test src/components/`. The request page mounted for real
// (see test/miniDom) over a mocked chain and API, so that what the chain does
// between sending a transaction and reading its receipt can be staged.
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createConfig, WagmiProvider } from 'wagmi'
import { connect } from 'wagmi/actions'
import { mock } from 'wagmi/connectors'
import {
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  type Abi,
  type AbiEvent,
  type Hex
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { buttons, click, installMiniDom } from '../../test/miniDom'
import type { MultiSigTransactionRequest } from '../../models/MultiSigs'
import { SESSION_KEY_MODULE_ADDRESS } from '../../constants/abi/sessionKeyModule'
import { encodeGrantSessionKey } from '../../utils/sessionKeys'

const WALLET = '0x1111111111111111111111111111111111111111' as const
// Anvil's first public dev key; nothing here ever reaches a real chain.
const owner = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')
const abi = MyMultiSigExtended as Abi
const TX_HASH = `0x${'ab'.repeat(32)}` as const
// The hash a wallet's replacement (same sender, same nonce) is mined under.
const REPLACEMENT_HASH = `0x${'cd'.repeat(32)}` as const
const word = (value: bigint | number) => value.toString(16).padStart(64, '0')

type Chain = {
  nonce: bigint
  threshold: number
  // scheduledReadyAt for every hash at this nonce; none elsewhere.
  scheduled?: { nonce: bigint; readyAt: bigint }
  lookupDown?: boolean
  mined: boolean
  sent: { data: Hex; to: Hex; value?: Hex }[]
  reverts?: boolean
  // The wallet replaced what it sent; only the replacement is mined.
  replacement?: 'speed-up' | 'cancel'
  receiptDown?: boolean
  // A timelock with nothing scheduled yet.
  timelock?: boolean
  // The owner dismisses the wallet prompt.
  rejects?: boolean
  probeDown?: boolean
  // The mined execution's inner call failed.
  callFails?: boolean
}

let restoreDom: () => void
const realFetch = globalThis.fetch

beforeAll(() => {
  restoreDom = installMiniDom()
})
afterAll(async () => {
  // Let React finish what unmounting scheduled while the DOM is still there.
  await new Promise((resolve) => setTimeout(resolve, 100))
  restoreDom()
})
afterEach(() => {
  globalThis.fetch = realFetch
})

const hashFor = (nonce: bigint) => `0x${word(nonce + 1n)}` as Hex

const answer = (chain: Chain, data: Hex): Hex => {
  const { functionName, args } = decodeFunctionData({ abi, data })
  // Overloaded by name with a bytes4 sibling, so encoded by hand: the
  // signatures are good for the wallet's current nonce only.
  if (functionName === 'isValidSignature') return `0x${word(args![4] === chain.nonce ? 1 : 0)}`
  const results: Record<string, unknown> = {
    name: 'Test',
    version: '0.5.3',
    nonce: chain.nonce,
    threshold: chain.threshold,
    ownerCount: 1n,
    isOwner: true,
    getOwners: [owner.address],
    allowOnlyOwnerRequest: false,
    timelockDelay: chain.scheduled || chain.lookupDown || chain.timelock ? 60n : 0n,
    sensitiveValueThreshold: 0n,
    isSensitiveSelector: false,
    getApprovedOwners: [],
    scheduledReadyAt: chain.scheduled ? chain.scheduled.readyAt : 0n,
    generateHashOp: functionName === 'generateHashOp' ? hashFor(args![4] as bigint) : undefined
  }
  return encodeFunctionResult({ abi, functionName, result: results[functionName] as never })
}

const receipt = (chain: Chain, hash: Hex) => ({
  transactionHash: hash,
  blockHash: `0x${word(1)}`,
  blockNumber: '0x1',
  transactionIndex: '0x0',
  from: owner.address,
  to: WALLET,
  status: chain.reverts ? '0x0' : '0x1',
  type: '0x2',
  cumulativeGasUsed: '0x1',
  gasUsed: '0x1',
  effectiveGasPrice: '0x1',
  logsBloom: '0x',
  contractAddress: null,
  // A revert or a cancel emits nothing.
  logs: chain.reverts || chain.replacement === 'cancel' ? [] : outcomeLogs(chain, hash)
})

// An Extended wallet emits every outcome twice: the base event, then its *Op
// twin, which adds the operation.
const outcomeLogs = (chain: Chain, hash: Hex) => {
  const events = chain.callFails ? ['TxFailure', 'TxFailureOp'] : ['TransactionExecuted', 'TransactionExecutedOp']
  return events.map((eventName, logIndex) => {
    const event = abi.find((item) => item.type === 'event' && item.name === eventName) as AbiEvent
    const values: Record<string, unknown> = {
      data: '0x',
      txnGas: 35000n,
      txnNonce: chain.nonce,
      operation: 0,
      reason: '0x'
    }
    const inData = event.inputs.filter((input) => !input.indexed)
    return {
      address: WALLET,
      topics: encodeEventTopics({
        abi: [event],
        args: { sender: owner.address, to: owner.address, value: 1n }
      }),
      data: encodeAbiParameters(
        inData,
        inData.map((input) => values[input.name!])
      ),
      blockHash: `0x${word(1)}`,
      blockNumber: '0x1',
      transactionHash: hash,
      transactionIndex: '0x0',
      logIndex: `0x${logIndex}`,
      removed: false
    }
  })
}

// What the wallet holds under the sender's nonce: what was sent, or after a
// replacement, what took its place.
const transaction = (chain: Chain, hash: Hex) => {
  const [sent] = chain.sent
  const cancelled = hash === REPLACEMENT_HASH && chain.replacement === 'cancel'
  return {
    hash,
    from: owner.address,
    nonce: '0x5',
    to: cancelled ? owner.address : sent!.to,
    value: cancelled ? '0x0' : (sent!.value ?? '0x0'),
    input: cancelled ? '0x' : sent!.data,
    type: '0x2',
    // Without a block viem looks for a replacement.
    blockNumber: chain.replacement ? null : '0x1'
  }
}

const makeRequest = (args: Partial<MultiSigTransactionRequest['request']> = {}): MultiSigTransactionRequest => ({
  id: 'r1',
  multiSigAddress: WALLET,
  request: { to: owner.address, value: '1', data: '0x', txnGas: '35000', signatures: '0x1234', ...args },
  description: 'Send 1 wei',
  submitter: owner.address,
  signatures: ['0x1234'],
  ownerSigners: [owner.address],
  dateSubmitted: '1',
  dateExecuted: '',
  isActive: true,
  isExecuted: false,
  isCancelled: false,
  isConfirmed: false,
  isSuccessful: false,
  dateCancelled: '',
  cancelledBy: ''
})

const until = async (condition: () => boolean, what: string, seen?: () => string) => {
  for (let i = 0; i < 300; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${what}${seen ? `: ${seen()}` : ''}`)
}

const open = async (chain: Chain, request: MultiSigTransactionRequest) => {
  const patches: Record<string, any>[] = []
  let blocks = 1n
  let stored = request

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.startsWith('/api/multisig-requests/r1')) {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body))
        patches.push(patch)
        // As the route does: `request` is merged field by field.
        stored = { ...stored, ...patch, request: { ...stored.request, ...patch.request } }
        return Response.json({ content: stored })
      }
      return Response.json({ content: [stored] })
    }
    if (url.startsWith('/api/')) return Response.json({ content: [] })
    // The mock connector sends wallet calls to the chain's default RPC.
    const body = JSON.parse(String(init?.body ?? (await (input as Request).text())))
    if (body.method === 'eth_sendTransaction') {
      if (chain.rejects)
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          error: { code: 4001, message: 'User rejected the request.' }
        })
      chain.sent.push(body.params[0])
    }
    // Every send gets its own hash, as it would.
    const result = chain.sent.length > 1 ? `0x${word(chain.sent.length)}` : TX_HASH
    return Response.json({ jsonrpc: '2.0', id: body.id, result })
  }) as typeof fetch

  const transport = custom(
    {
      request: async ({ method, params }) => {
        if (method === 'eth_chainId') return '0xaa36a7'
        if (method === 'eth_blockNumber') return `0x${(blocks++).toString(16)}`
        if (method === 'eth_getTransactionReceipt') {
          if (chain.receiptDown) throw new Error('rpc down')
          const [hash] = params as [Hex]
          const mined = chain.replacement ? REPLACEMENT_HASH : TX_HASH
          return chain.mined && hash === mined ? receipt(chain, hash) : null
        }
        // viem looks the transaction up while it waits for the receipt.
        if (method === 'eth_getTransactionByHash') return transaction(chain, TX_HASH)
        if (method === 'eth_getBlockByNumber')
          return {
            number: '0x1',
            hash: `0x${word(1)}`,
            transactions: chain.mined && chain.replacement ? [transaction(chain, REPLACEMENT_HASH)] : []
          }
        if (method !== 'eth_call') return null
        const data = (params as [{ data: Hex }])[0].data
        const lookup = encodeFunctionData({ abi, functionName: 'scheduledReadyAt', args: [hashFor(0n)] }).slice(0, 10)
        const one = (d: Hex): Hex => {
          if (chain.lookupDown && d.startsWith(lookup)) throw new Error('rpc down')
          return answer(chain, d)
        }
        const probe = encodeFunctionData({ abi, functionName: 'allowOnlyOwnerRequest' }).slice(2)
        if (chain.probeDown && data.includes(probe)) throw new Error('rpc down')
        let calls: readonly { callData: Hex }[]
        try {
          calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { callData: Hex }[]
        } catch {
          return one(data)
        }
        return encodeFunctionResult({
          abi: multicall3Abi,
          functionName: 'aggregate3',
          result: calls.map((c) => ({ success: true, returnData: one(c.callData) }))
        })
      }
    },
    { retryCount: 0 }
  )

  const config = createConfig({
    chains: [sepolia],
    connectors: [mock({ accounts: [owner.address], features: { reconnect: true } })],
    transports: { [sepolia.id]: transport },
    pollingInterval: 20,
    // Keeps the type probe's own multicall apart from the other reads, so that
    // it can fail alone.
    ...(chain.probeDown ? { batch: { multicall: false } } : {})
  })
  await connect(config, { connector: config.connectors[0]! })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

  const { createRoot } = await import('react-dom/client')
  const { default: MultiSigRequestDetail } = await import('./MultiSigRequestDetail')
  const container = document.createElement('div')
  const root = createRoot(container)
  root.render(
    <WagmiProvider config={config}>
      <QueryClientProvider client={client}>
        <MultiSigRequestDetail address={owner.address} multiSigRequestId='r1' />
      </QueryClientProvider>
    </WagmiProvider>
  )

  const text = () => container.textContent ?? ''
  const has = (label: string) => buttons(container).some((b) => b.textContent === label)
  // What a poll does: every read asks the chain again.
  const poll = async () => {
    // Not awaited: the receipt query only settles once the transaction is mined.
    void client.refetchQueries()
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const close = () => {
    root.unmount()
    client.clear()
  }
  const disabled = (label: string) =>
    buttons(container).some((b) => b.textContent === label && b.hasAttribute('disabled'))
  return { container, client, patches, text, has, disabled, poll, close }
}

// Sends, lets the chain move and the page notice, then delivers the receipt.
const runAcrossNonceMove = async (
  chain: Chain,
  request: MultiSigTransactionRequest,
  button: string,
  mine: () => void
) => {
  const page = await open(chain, request)
  await until(() => click(page.container, button), `"${button}"`, page.text)
  await until(() => chain.sent.length === 1, 'the transaction')
  mine()
  await page.poll()
  const midway = page.text()
  chain.mined = true
  await until(() => page.patches.some((p) => p.isExecuted === true), 'the request to be marked executed')
  page.close()
  return { midway, patches: page.patches }
}

const fresh = (overrides: Partial<Chain> = {}): Chain => ({
  nonce: 3n,
  threshold: 1,
  mined: false,
  sent: [],
  ...overrides
})

describe('the nonce moves before the receipt arrives', () => {
  // The control: the same harness with nothing moving.
  it('marks a request executed when the receipt comes first', async () => {
    await runAcrossNonceMove(fresh(), makeRequest(), 'Execute transaction request', () => {})
  })

  it('still marks an unpinned request executed, without advising a reset', async () => {
    const chain = fresh()
    const { midway, patches } = await runAcrossNonceMove(
      chain,
      makeRequest(),
      'Execute transaction request',
      () => (chain.nonce += 1n)
    )
    expect(midway).not.toContain('Reset the signatures and collect them again')
    expect(patches.at(-1)!.isSuccessful).toBe(true)
    expect(patches.at(-1)!.request.executionTxHash).toBe(TX_HASH)
  })

  it('still marks a pinned request executed', async () => {
    const chain = fresh()
    await runAcrossNonceMove(
      chain,
      makeRequest({ txnNonce: '3' }),
      'Execute transaction request',
      () => (chain.nonce += 1n)
    )
  })

  it('still records an admin call that raises the threshold past the signatures', async () => {
    const chain = fresh()
    const data = encodeFunctionData({ abi, functionName: 'changeThreshold', args: [2] })
    await runAcrossNonceMove(
      chain,
      makeRequest({ to: WALLET, value: '0', data }),
      'Execute transaction request',
      () => {
        chain.nonce += 1n
        chain.threshold = 2
      }
    )
  })

  it('still marks an expired scheduled request executed', async () => {
    const chain = fresh({ nonce: 4n, scheduled: { nonce: 3n, readyAt: 100n } })
    const request = makeRequest({ scheduledNonce: '3', validUntil: '1000' })
    await runAcrossNonceMove(chain, request, 'Execute scheduled request', () => {
      // Another transaction on the wallet, and the schedule spent.
      chain.nonce += 1n
      chain.scheduled = { nonce: 3n, readyAt: 2n ** 256n - 1n }
    })
  })
})

describe('while the schedule lookup has failed', () => {
  it('neither advises a reset nor offers one', async () => {
    const chain = fresh({ nonce: 4n, lookupDown: true })
    // Signed for a nonce that is gone, as a scheduled request's signatures are.
    const page = await open(chain, makeRequest({ txnNonce: undefined }))
    chain.nonce = 4n
    await until(() => page.text().includes('Could not check'), 'the failed lookup')
    expect(page.text()).not.toContain('Reset the signatures')
    expect(page.has('Reset signatures')).toBe(false)
    page.close()
  })
})

const sendExecution = async (chain: Chain, request = makeRequest(), button = 'Execute transaction request') => {
  const page = await open(chain, request)
  await until(() => click(page.container, button), `"${button}"`, page.text)
  await until(() => chain.sent.length === 1, 'the transaction')
  return page
}
const recorded = (patches: Record<string, any>[]) => patches.filter((p) => p.isExecuted === true)
const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

describe('a sent execution that did not run', () => {
  const failures = [
    ['reverted', { reverts: true }, 'reverted on chain'],
    ['was replaced by a cancel', { replacement: 'cancel' }, 'cancelled in your wallet']
  ] as const

  for (const [what, outcome, message] of failures) {
    it(`says it ${what}, offers Execute and Reset again and records nothing`, async () => {
      const chain = fresh(outcome)
      const page = await sendExecution(chain)
      expect(page.has('Reset signatures')).toBe(false)
      chain.mined = true
      await until(() => page.text().includes(message), `"${message}"`, page.text)
      expect(page.has('Reset signatures')).toBe(true)
      expect(recorded(page.patches)).toEqual([])
      // Execute again, which also takes the message away.
      chain.mined = false
      await until(() => click(page.container, 'Try again'), '"Try again"', page.text)
      await until(() => chain.sent.length === 2, 'the second transaction')
      await until(() => !page.text().includes(message), 'the message to go')
      page.close()
    })
  }
})

// The server cascades once per executed PATCH.
describe('a mined execution', () => {
  const outcomes = [
    ['succeeded', false],
    ['failed', true]
  ] as const

  for (const [what, callFails] of outcomes) {
    it(`is recorded once when it ${what}`, async () => {
      const chain = fresh({ callFails })
      const page = await sendExecution(chain)
      chain.mined = true
      await until(() => recorded(page.patches).length > 0, 'the request to be marked executed', page.text)
      await settle()
      expect(recorded(page.patches).map((p) => p.isSuccessful)).toEqual([!callFails])
      page.close()
    })
  }
})

describe('a sent execution that was sped up', () => {
  it('records the replacement that ran it', async () => {
    const chain = fresh({ replacement: 'speed-up' })
    const page = await sendExecution(chain)
    chain.mined = true
    await until(() => recorded(page.patches).length > 0, 'the request to be marked executed', page.text)
    expect(recorded(page.patches)[0]!.isSuccessful).toBe(true)
    expect(recorded(page.patches)[0]!.request.executionTxHash).toBe(REPLACEMENT_HASH)
    page.close()
  })
})

describe('a receipt that cannot be read', () => {
  it('is not called a revert, and is recorded once it can be read', async () => {
    const chain = fresh({ receiptDown: true })
    const page = await sendExecution(chain)
    await until(() => page.text().includes('could not be read'), 'the read failure', page.text)
    expect(page.text()).not.toContain('reverted')
    expect(page.has('Reset signatures')).toBe(false)
    expect(click(page.container, 'Execute transaction request')).toBe(false)
    expect(recorded(page.patches)).toEqual([])
    chain.receiptDown = false
    chain.mined = true
    await page.poll()
    await until(() => recorded(page.patches).length > 0, 'the request to be marked executed', page.text)
    page.close()
  })
})

describe('executing a scheduled call', () => {
  const run = async (request: MultiSigTransactionRequest) => {
    const chain = fresh({ nonce: 4n, scheduled: { nonce: 3n, readyAt: 100n } })
    const page = await sendExecution(chain, request, 'Execute scheduled request')
    const before = page.text()
    chain.scheduled = { nonce: 3n, readyAt: 2n ** 256n - 1n }
    chain.mined = true
    return { page, before }
  }

  it('records no request when nothing ties the schedule to this one', async () => {
    // Approved on chain only: scheduling pruned that, and nothing was signed.
    const { page, before } = await run({ ...makeRequest(), signatures: [], ownerSigners: [] })
    expect(before).toContain('May be scheduled')
    expect(before).toContain('no request in the queue will be marked as executed')
    await until(() => page.text().includes('May be executed'), '"May be executed"', page.text)
    await settle()
    expect(recorded(page.patches)).toEqual([])
    page.close()
  })

  it('records the request the schedule is confirmed for', async () => {
    const { page, before } = await run(makeRequest({ scheduledNonce: '3' }))
    expect(before).not.toContain('May be scheduled')
    await until(() => recorded(page.patches).length > 0, 'the request to be marked executed', page.text)
    page.close()
  })
})

const timelockSends = [
  ['Schedule with collected signatures', { timelock: true }, 'The request was not scheduled.', makeRequest()],
  [
    'Execute scheduled request',
    { nonce: 4n, scheduled: { nonce: 3n, readyAt: 100n } },
    'nothing was executed',
    makeRequest({ scheduledNonce: '3' })
  ]
] as const

describe('a timelock transaction that did not run', () => {
  const failures = [
    ['reverted', { reverts: true }, 'reverted on chain'],
    ['was replaced by a cancel', { replacement: 'cancel' }, 'cancelled in your wallet']
  ] as const

  for (const [button, state, consequence, request] of timelockSends) {
    for (const [what, outcome, message] of failures) {
      it(`"${button}" says it ${what} and can be tried again`, async () => {
        const chain = fresh({ ...state, ...outcome })
        const page = await sendExecution(chain, request, button)
        chain.mined = true
        await until(() => page.text().includes(message), `"${message}"`, page.text)
        expect(page.text()).toContain(consequence)
        expect(recorded(page.patches)).toEqual([])
        // Trying again also takes the message away.
        chain.mined = false
        await until(() => click(page.container, 'Try again'), '"Try again"', page.text)
        await until(() => chain.sent.length === 2, 'the second transaction')
        await until(() => !page.text().includes(message), 'the message to go')
        page.close()
      })
    }

    it(`"${button}" can be tried again after the wallet prompt is dismissed`, async () => {
      const chain = fresh({ ...state, rejects: true })
      const page = await open(chain, request)
      await until(() => click(page.container, button), `"${button}"`, page.text)
      await until(() => page.text().includes('Cancelled in your wallet'), 'the notice', page.text)
      chain.rejects = false
      await until(() => click(page.container, 'Try again'), '"Try again"', page.text)
      await until(() => chain.sent.length === 1, 'the transaction')
      page.close()
    })
  }
})

describe('a schedule that failed and can no longer be retried', () => {
  const inAnHour = () => String(Math.floor(Date.now() / 1000) + 3600)
  const realNow = Date.now
  afterEach(() => {
    Date.now = realNow
  })

  const cases = [
    ['the request has expired', () => (Date.now = () => realNow() + 7_200_000)],
    ['the timelock was turned off', (chain: Chain) => (chain.timelock = false)]
  ] as const

  for (const [when, change] of cases) {
    it(`says why, without offering to schedule, once ${when}`, async () => {
      const chain = fresh({ timelock: true, reverts: true })
      const page = await sendExecution(
        chain,
        makeRequest({ validUntil: inAnHour() }),
        'Schedule with collected signatures'
      )
      change(chain)
      chain.mined = true
      await page.poll()
      await until(() => page.text().includes('The request was not scheduled.'), 'the failure', page.text)
      await until(() => !page.has('Try again'), 'the retry to go', page.text)
      expect(page.has('Schedule with collected signatures')).toBe(false)
      expect(page.text()).not.toContain('schedule it')
      page.close()
    })
  }
})

describe('while the wallet type cannot be read', () => {
  it('neither advises nor offers a reset, and Retry reads the type again', async () => {
    const chain = fresh({ nonce: 4n, scheduled: { nonce: 3n, readyAt: 100n }, probeDown: true })
    const page = await open(chain, makeRequest({ scheduledNonce: '3', validUntil: '1000' }))
    await until(() => page.text().includes('Could not read the wallet type'), 'the failed probe', page.text)
    await settle()
    expect(page.text()).toContain('signatures expired')
    expect(page.text()).not.toContain('Reset the signatures')
    expect(page.has('Reset signatures')).toBe(false)
    chain.probeDown = false
    expect(click(page.container, 'Retry')).toBe(true)
    await until(() => page.has('Execute scheduled request'), 'the schedule', page.text)
    page.close()
  })
})

describe('a session-key grant', () => {
  const data = encodeGrantSessionKey({
    key: '0x4444444444444444444444444444444444444444',
    validAfter: 0,
    validUntil: 1000,
    ethBudgetWei: '1',
    targets: ['0x3333333333333333333333333333333333333333'],
    selectors: []
  })

  it('is shown decoded, expired and wide, with the calldata still there', async () => {
    const page = await open(fresh(), makeRequest({ to: SESSION_KEY_MODULE_ADDRESS, value: '0', data }))
    await until(() => page.text().includes('Session-key grant'), 'the grant', page.text)
    expect(page.text()).toContain('— expired')
    expect(page.text()).toContain('Unusually wide grant')
    expect(page.text()).toContain('covers ETH only')
    expect(page.text()).toContain(data)
    page.close()
  })

  const batch = (to: `0x${string}`) => {
    const args = [[to], [0n], [data], [200000n]] as const
    return {
      to: WALLET,
      value: '0',
      data: encodeFunctionData({ abi, functionName: 'multiRequest', args }),
      batchSteps: [{ to, value: '0', data, txnGas: '200000' }]
    }
  }

  it('is shown decoded under its batch step', async () => {
    const page = await open(fresh(), makeRequest(batch(SESSION_KEY_MODULE_ADDRESS)))
    await until(() => page.text().includes('Session-key grant'), 'the grant', page.text)
    expect(page.text()).toContain('Batch steps')
    page.close()
  })

  it('is shown from the calldata when the batch stores no steps', async () => {
    const page = await open(fresh(), makeRequest({ ...batch(SESSION_KEY_MODULE_ADDRESS), batchSteps: undefined }))
    await until(() => page.text().includes('Session-key grant'), 'the grant', page.text)
    expect(page.text()).toContain('Batch steps')
    page.close()
  })

  it('is not claimed for a batch step to another target', async () => {
    const page = await open(fresh(), makeRequest(batch(owner.address)))
    await until(() => page.text().includes('Batch steps'), 'the steps', page.text)
    expect(page.text()).not.toContain('Session-key grant')
    page.close()
  })

  it('is not claimed for another target', async () => {
    const page = await open(fresh(), makeRequest({ to: owner.address, value: '0', data }))
    await until(() => page.text().includes(data), 'the calldata', page.text)
    expect(page.text()).not.toContain('Session-key grant')
    page.close()
  })
})

describe('signatures the server found out of date', () => {
  const stale = { status: 'stale' as const, staleSigners: [owner.address] }

  it('do not make the request ready, and ask for a reset before signing', async () => {
    const page = await open(fresh(), { ...makeRequest(), signatureCheck: stale })
    await until(() => page.text().includes('it needs signing again'), 'the notice', page.text)
    expect(page.text()).toContain('Needs signing again')
    expect(page.text()).toContain('0 / 1')
    expect(page.text()).not.toContain('Ready to execute')
    expect(page.has('Execute transaction request')).toBe(false)
    expect(page.text()).toContain('Reset the signatures before signing again')
    await until(() => page.has('Reset signatures'), 'the reset', page.text)
    page.close()
  })

  it('cannot be mended on a used pinned nonce', async () => {
    const chain = fresh({ nonce: 4n })
    const page = await open(chain, { ...makeRequest({ txnNonce: '3' }), signatureCheck: { status: 'spent' } })
    await until(() => page.text().includes('pinned to nonce 3'), 'the notice', page.text)
    expect(page.has('Execute transaction request')).toBe(false)
    expect(page.text()).not.toContain('Ready to execute')
    page.close()
  })

  it('that could not be checked are left as they are, with a note', async () => {
    const page = await open(fresh(), { ...makeRequest(), signatureCheck: { status: 'unknown' } })
    await until(() => page.text().includes('Could not tell whether'), 'the notice', page.text)
    expect(page.text()).toContain('1 / 1')
    await until(() => page.has('Execute transaction request'), 'the execute button', page.text)
    expect(page.patches).toEqual([])
    page.close()
  })
})

describe('the batch mode', () => {
  const KEEPS_GOING = 'a failed step does not revert the others'
  const ALL_OR_NOTHING = 'a failed step reverts every step'
  const batch = (functionName: 'multiRequest' | 'multiRequestStrict', strictBatch?: boolean) => ({
    to: WALLET,
    value: '0',
    data: encodeFunctionData({ abi, functionName, args: [[owner.address], [0n], ['0x'], [200000n]] }),
    batchSteps: [{ to: owner.address, value: '0', data: '0x' as const, txnGas: '200000' }],
    strictBatch
  })
  const stepsOf = async (args: Parameters<typeof makeRequest>[0]) => {
    const page = await open(fresh(), makeRequest(args))
    await until(() => page.text().includes('Batch steps'), 'the steps', page.text)
    const text = page.text()
    page.close()
    return text
  }

  // The stored flag is not signed: each case stores the opposite of the calldata.
  it('is atomic for a signed multiRequestStrict', async () => {
    const text = await stepsOf(batch('multiRequestStrict'))
    expect(text).toContain(ALL_OR_NOTHING)
    expect(text).toContain('Batch modeAtomic')
    expect(text).not.toContain(KEEPS_GOING)
  })

  it('keeps going for a signed multiRequest', async () => {
    const text = await stepsOf(batch('multiRequest', true))
    expect(text).toContain(KEEPS_GOING)
    expect(text).not.toContain('Batch mode')
    expect(text).not.toContain(ALL_OR_NOTHING)
  })

  it('is not claimed when the calldata is not a batch', async () => {
    const page = await open(fresh(), makeRequest({ ...batch('multiRequest', true), data: '0x' }))
    await until(() => page.text().includes('no steps are listed'), 'the notice', page.text)
    const text = page.text()
    page.close()
    expect(text).not.toContain('Batch mode')
    expect(text).not.toContain(KEEPS_GOING)
    expect(text).not.toContain(ALL_OR_NOTHING)
  })
})

describe('the batch steps', () => {
  const A = '0x2222222222222222222222222222222222222222' as const
  const B = '0x3333333333333333333333333333333333333333' as const
  const C = '0x4444444444444444444444444444444444444444' as const
  const step = (to: `0x${string}`, value: string, data: `0x${string}` = '0x') => ({ to, value, data, txnGas: '200000' })
  const signed = [step(A, '1', '0xaa'), step(B, '2', '0xbb')]
  const data = encodeFunctionData({
    abi,
    functionName: 'multiRequest',
    args: [signed.map((s) => s.to), signed.map((s) => BigInt(s.value)), signed.map((s) => s.data), [200000n, 200000n]]
  })
  const DIFFERS = 'stored with this request does not match its signed calldata'
  const listed = (value: string, to: string, index: number) => `#${index}${to}value 0.00000000000000000${value} ETH`

  const textOf = async (args: Parameters<typeof makeRequest>[0]) => {
    const page = await open(fresh(), makeRequest({ to: WALLET, value: '0', data, ...args }))
    await until(() => page.has('Cancel request'), 'the cancel button', page.text)
    await settle()
    const text = page.text()
    page.close()
    return text
  }

  const expectSignedSteps = (text: string) => {
    expect(text).toContain(listed('1', A, 1))
    expect(text).toContain(listed('2', B, 2))
    expect(text).not.toContain('#3')
  }

  it('are listed without a warning when the stored ones match', async () => {
    const text = await textOf({ batchSteps: signed })
    expectSignedSteps(text)
    expect(text).not.toContain(DIFFERS)
  })

  it('are listed without a warning when none are stored', async () => {
    const text = await textOf({ batchSteps: undefined })
    expectSignedSteps(text)
    expect(text).not.toContain(DIFFERS)
  })

  it('are listed without a warning when amounts are stored with leading zeros', async () => {
    const text = await textOf({
      batchSteps: signed.map((s) => ({ ...s, value: `0${s.value}`, txnGas: `0${s.txnGas}` }))
    })
    expectSignedSteps(text)
    expect(text).not.toContain(DIFFERS)
  })

  it('are said to be none when the signed batch is empty', async () => {
    const empty = encodeFunctionData({ abi, functionName: 'multiRequest', args: [[], [], [], []] })
    const text = await textOf({ data: empty, batchSteps: signed })
    expect(text).toContain(DIFFERS)
    expect(text).toContain('The signed batch contains no steps.')
    expect(text).not.toContain('steps shown here')
    expect(text).not.toContain('Batch steps')
  })

  for (const [what, batchSteps] of [
    ['is empty', []],
    ['is absent', undefined]
  ] as const) {
    it(`are said to be none when the signed batch is empty and the stored list ${what}`, async () => {
      const empty = encodeFunctionData({ abi, functionName: 'multiRequestStrict', args: [[], [], [], []] })
      const text = await textOf({ data: empty, batchSteps: batchSteps && [] })
      expect(text).toContain('The signed batch contains no steps.')
      expect(text).not.toContain(DIFFERS)
      expect(text).not.toContain('Batch steps')
    })
  }

  it('are listed without a warning when the stored ones have no gas limit', async () => {
    const text = await textOf({ batchSteps: signed.map(({ txnGas, ...rest }) => rest) as never })
    expectSignedSteps(text)
    expect(text).not.toContain(DIFFERS)
  })

  const [first, second] = signed as [(typeof signed)[number], (typeof signed)[number]]
  const differing = [
    ['a step is missing', [first]],
    ['there is an extra step', [first, second, step(C, '3')]],
    ['a target differs', [first, { ...second, to: C }]],
    ['a value differs', [first, { ...second, value: '9' }]],
    ['data differs', [first, { ...second, data: '0xcc' as const }]],
    ['a gas limit differs', [first, { ...second, txnGas: '1' }]],
    ['the order differs', [second, first]],
    ['none are left', []]
  ] as const

  for (const [what, batchSteps] of differing) {
    it(`come from the signed calldata, with a warning, when ${what}`, async () => {
      const text = await textOf({ batchSteps: [...batchSteps] })
      expectSignedSteps(text)
      expect(text).toContain(DIFFERS)
    })
  }

  for (const [what, batchSteps] of [
    ['is empty', []],
    ['is absent', undefined]
  ] as const) {
    it(`are said to be unreadable when the batch call is not canonical and the stored list ${what}`, async () => {
      const text = await textOf({ data: `${data}00`, batchSteps: batchSteps && [] })
      expect(text).toContain('cannot be read as a batch')
      expect(text).toContain(`${data}00`)
      expect(text).not.toContain(DIFFERS)
      expect(text).not.toContain('Batch steps')
    })
  }

  it('say nothing about a call that is no batch', async () => {
    const text = await textOf({ data: '0xdeadbeef', batchSteps: undefined })
    expect(text).not.toContain('cannot be read as a batch')
    expect(text).not.toContain(DIFFERS)
  })

  for (const [what, args] of [
    ['is another call', { data: '0xdeadbeef' as const }],
    ['has trailing bytes', { data: `${data}00` as const }],
    ['is sent to another contract', { to: C }],
    ['is a DELEGATECALL', { operation: '1' as const }]
  ] as const) {
    it(`are not claimed when the calldata ${what}`, async () => {
      const text = await textOf({ batchSteps: signed, ...args })
      expect(text).not.toContain('Batch steps')
      expect(text).toContain(DIFFERS)
      expect(text).toContain('data' in args ? args.data : data)
    })
  }
})

// Rows stored before the API checked the call can lack fields of it.
describe('a stored call with fields missing', () => {
  const step = { to: owner.address, value: '1', data: '0x' as const, txnGas: '200000' }
  const batch = (batchSteps: object[]) =>
    ({
      to: WALLET,
      value: '0',
      data: encodeFunctionData({ abi, functionName: 'multiRequest', args: [[owner.address], [0n], ['0x'], [200000n]] }),
      batchSteps
    }) as Parameters<typeof makeRequest>[0]
  // Nothing signed yet, so a complete request would offer Sign.
  const unsigned = (args: Parameters<typeof makeRequest>[0]) => ({
    ...makeRequest(args),
    signatures: [],
    ownerSigners: []
  })

  const expectNotSignable = (page: Awaited<ReturnType<typeof open>>) => {
    expect(page.has('Sign transaction request')).toBe(false)
    expect(page.has('Execute transaction request')).toBe(false)
    expect(page.has('Schedule with collected signatures') && !page.disabled('Schedule with collected signatures')).toBe(
      false
    )
    expect(page.text()).not.toContain('Or approve on-chain')
    expect(page.text()).not.toContain('Ready to execute')
  }

  it('offers to sign a complete batch', async () => {
    const page = await open(fresh(), unsigned(batch([step])))
    await until(() => page.has('Sign transaction request'), 'the sign button', page.text)
    expect(page.text()).not.toContain('missing')
    page.close()
  })

  const { to: _to, ...noTarget } = step
  const { value: _value, ...noValue } = step
  const { data: _data, ...noData } = step
  const cases = [
    ['no target', noTarget],
    ['no value', noValue],
    ['no data', noData]
  ] as const

  for (const [what, broken] of cases) {
    it(`shows a batch step with ${what}, cancellable but not signable`, async () => {
      const page = await open(fresh(), unsigned(batch([step, broken])))
      await until(() => page.has('Cancel request'), 'the cancel button', page.text)
      // The one signed step, not the two stored.
      expect(page.text()).toContain('#1')
      expect(page.text()).not.toContain('#2')
      expect(page.text()).toContain('does not match its signed calldata')
      expect(page.text()).toContain('Incomplete')
      await settle()
      expectNotSignable(page)
      page.close()
    })
  }

  it('is not executable with the signatures already collected', async () => {
    const page = await open(fresh(), makeRequest(batch([noTarget])))
    await until(() => page.has('Cancel request'), 'the cancel button', page.text)
    await settle()
    expectNotSignable(page)
    page.close()
  })

  for (const field of ['to', 'value', 'data'] as const) {
    it(`renders a request with no ${field}, cancellable but not signable`, async () => {
      const page = await open(
        fresh({ timelock: true }),
        unsigned({ [field]: undefined } as Parameters<typeof makeRequest>[0])
      )
      await until(() => page.has('Cancel request'), 'the cancel button', page.text)
      await until(() => page.text().includes('Timelock'), 'the timelock panel', page.text)
      expect(page.text()).toContain('Missing')
      await settle()
      expectNotSignable(page)
      page.close()
    })
  }

  const signable = async (request: MultiSigTransactionRequest) => {
    const page = await open(fresh(), request)
    await until(() => page.has('Sign transaction request'), 'the sign button', page.text)
    const text = page.text()
    page.close()
    return text
  }

  // Older rows may store the amount as a number, which signs and runs as is.
  it('shows and offers to sign a numeric value, on the request and on a step', async () => {
    const single = await signable(unsigned({ value: 1 } as object))
    expect(single).toContain('0.000000000000000001 ETH')
    expect(single).not.toContain('Missing')
    const stepped = await signable(
      unsigned({
        ...batch([{ ...step, value: 1 }]),
        data: encodeFunctionData({
          abi,
          functionName: 'multiRequest',
          args: [[owner.address], [1n], ['0x'], [200000n]]
        })
      } as object)
    )
    expect(stepped).toContain('value 0.000000000000000001 ETH')
    expect(stepped).not.toContain('missing')
    expect(stepped).not.toContain('does not match')
  })

  for (const stored of [{}, '', 'not a list']) {
    it(`renders batch steps stored as ${JSON.stringify(stored)}, cancellable but not signable`, async () => {
      const page = await open(fresh(), unsigned(batch(stored as unknown as object[])))
      await until(() => page.has('Cancel request'), 'the cancel button', page.text)
      await settle()
      expect(page.text()).toContain('Incomplete')
      expect(page.text()).toContain('does not match its signed calldata')
      expectNotSignable(page)
      page.close()
    })
  }

  it('renders a numeric target and calldata as missing', async () => {
    const page = await open(fresh({ timelock: true }), unsigned({ to: 5, data: 5 } as object))
    await until(() => page.text().includes('Timelock'), 'the timelock panel', page.text)
    expect(page.text()).toContain('Missing')
    expectNotSignable(page)
    page.close()
  })

  const WARNING = 'stored call is missing, so what it does cannot be shown in full'
  const NOT_RUNNABLE = 'It cannot be signed, approved, executed or scheduled from here'
  const REBUILD = 'Cancel or delete it and build a new one'
  // The call itself is whole, so the schedule lookup works; one step is not.
  const broken = () => batch([noTarget])

  it('advises a rebuild only when nothing is scheduled', async () => {
    const page = await open(fresh({ timelock: true }), makeRequest(broken()))
    await until(() => page.text().includes(REBUILD), 'the advice', page.text)
    expect(page.text()).toContain(NOT_RUNNABLE)
    page.close()
  })

  const schedules = [
    ['scheduled', { scheduled: { nonce: 3n, readyAt: 100n } }, { scheduledNonce: '3' }, 'Execute scheduled request'],
    [
      'executed through the timelock',
      { scheduled: { nonce: 3n, readyAt: 2n ** 256n - 1n } },
      { scheduledNonce: '3' },
      'was executed through the timelock'
    ],
    ['possibly scheduled', { scheduled: { nonce: 3n, readyAt: 100n } }, {}, 'May be scheduled'],
    ['not known to be scheduled or not', { lookupDown: true }, {}, 'Could not check']
  ] as const

  for (const [what, state, args, shown] of schedules) {
    it(`keeps the warning without that advice when the call is ${what}`, async () => {
      const chain = fresh({ nonce: 4n, ...state })
      const request = { ...broken(), ...args }
      const page = await open(chain, what === 'possibly scheduled' ? unsigned(request) : makeRequest(request))
      await until(() => page.text().includes(shown) || page.has(shown), `"${shown}"`, page.text)
      expect(page.text()).toContain(WARNING)
      expect(page.text()).not.toContain(NOT_RUNNABLE)
      expect(page.text()).not.toContain(REBUILD)
      page.close()
    })
  }

  it('records a scheduled run of a row whose batch steps are not a list', async () => {
    const chain = fresh({ nonce: 4n, scheduled: { nonce: 3n, readyAt: 100n } })
    const request = makeRequest({ ...batch('not a list' as unknown as object[]), scheduledNonce: '3' })
    const page = await sendExecution(chain, request, 'Execute scheduled request')
    chain.scheduled = { nonce: 3n, readyAt: 2n ** 256n - 1n }
    chain.mined = true
    await until(() => recorded(page.patches).length > 0, 'the request to be marked executed', page.text)
    page.close()
  })

  it('names no target for an executed request that stored none', async () => {
    const page = await open(fresh(), {
      ...makeRequest({ to: undefined }),
      isExecuted: true,
      isSuccessful: true
    })
    await until(() => page.text().includes('Executed successfully'), 'the outcome', page.text)
    expect(page.text()).toContain('a missing target')
    expect(page.text()).not.toContain('No Account')
    page.close()
  })

  it('renders a UserOp request with no target, and offers no signature', async () => {
    const page = await open(fresh(), unsigned({ to: undefined, mode: 'userop' }))
    await until(() => page.has('Cancel request'), 'the cancel button', page.text)
    expect(page.text()).toContain('Missing')
    expect(page.text()).not.toContain('Sign this UserOp')
    page.close()
  })
})
