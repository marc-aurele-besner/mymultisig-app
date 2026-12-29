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
  type Hex
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { buttons, click, installMiniDom } from '../../test/miniDom'
import type { MultiSigTransactionRequest } from '../../models/MultiSigs'

const WALLET = '0x1111111111111111111111111111111111111111' as const
// Anvil's first public dev key; nothing here ever reaches a real chain.
const owner = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')
const abi = MyMultiSigExtended as Abi
const TX_HASH = `0x${'ab'.repeat(32)}` as const
const word = (value: bigint | number) => value.toString(16).padStart(64, '0')

type Chain = {
  nonce: bigint
  threshold: number
  // scheduledReadyAt for every hash at this nonce; none elsewhere.
  scheduled?: { nonce: bigint; readyAt: bigint }
  lookupDown?: boolean
  mined: boolean
  sent: { data: Hex }[]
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
    timelockDelay: chain.scheduled || chain.lookupDown ? 60n : 0n,
    sensitiveValueThreshold: 0n,
    isSensitiveSelector: false,
    getApprovedOwners: [],
    scheduledReadyAt: chain.scheduled ? chain.scheduled.readyAt : 0n,
    generateHashOp: functionName === 'generateHashOp' ? hashFor(args![4] as bigint) : undefined
  }
  return encodeFunctionResult({ abi, functionName, result: results[functionName] as never })
}

const receipt = (chain: Chain) => ({
  transactionHash: TX_HASH,
  blockHash: `0x${word(1)}`,
  blockNumber: '0x1',
  transactionIndex: '0x0',
  from: owner.address,
  to: WALLET,
  status: '0x1',
  type: '0x2',
  cumulativeGasUsed: '0x1',
  gasUsed: '0x1',
  effectiveGasPrice: '0x1',
  logsBloom: '0x',
  contractAddress: null,
  logs: [
    {
      address: WALLET,
      topics: encodeEventTopics({
        abi,
        eventName: 'TransactionExecuted',
        args: { sender: owner.address, to: owner.address, value: 1n }
      }),
      data: encodeAbiParameters(
        [{ type: 'bytes' }, { type: 'uint256' }, { type: 'uint256' }],
        ['0x', 35000n, chain.nonce]
      ),
      blockHash: `0x${word(1)}`,
      blockNumber: '0x1',
      transactionHash: TX_HASH,
      transactionIndex: '0x0',
      logIndex: '0x0',
      removed: false
    }
  ]
})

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
        stored = { ...stored, ...patch }
        return Response.json({ content: stored })
      }
      return Response.json({ content: [stored] })
    }
    if (url.startsWith('/api/')) return Response.json({ content: [] })
    // The mock connector sends wallet calls to the chain's default RPC.
    const body = JSON.parse(String(init?.body ?? (await (input as Request).text())))
    if (body.method === 'eth_sendTransaction') chain.sent.push(body.params[0])
    return Response.json({ jsonrpc: '2.0', id: body.id, result: TX_HASH })
  }) as typeof fetch

  const transport = custom(
    {
      request: async ({ method, params }) => {
        if (method === 'eth_chainId') return '0xaa36a7'
        if (method === 'eth_blockNumber') return `0x${(blocks++).toString(16)}`
        if (method === 'eth_getTransactionReceipt') return chain.mined ? receipt(chain) : null
        // viem looks the transaction up while it waits for the receipt. Giving
        // it a block keeps viem waiting instead of hunting for a replacement.
        if (method === 'eth_getTransactionByHash') return { hash: TX_HASH, blockNumber: '0x1', type: '0x2' }
        if (method !== 'eth_call') return null
        const data = (params as [{ data: Hex }])[0].data
        const lookup = encodeFunctionData({ abi, functionName: 'scheduledReadyAt', args: [hashFor(0n)] }).slice(0, 10)
        const one = (d: Hex): Hex => {
          if (chain.lookupDown && d.startsWith(lookup)) throw new Error('rpc down')
          return answer(chain, d)
        }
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
    pollingInterval: 20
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
  return { container, client, patches, text, has, poll, close }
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
    await runAcrossNonceMove(chain, makeRequest({ to: WALLET, value: '0', data }), 'Execute transaction request', () => {
      chain.nonce += 1n
      chain.threshold = 2
    })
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
