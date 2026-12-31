// Run with `bun test src/hooks/`. Same harness idea as useWalletType.test.tsx:
// a server render reads a hook, the queries it registered are fetched by hand,
// and a mocked chain answers, holding scheduleTransaction's on-chain state.
import React from 'react'
import { renderToString } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createConfig, WagmiProvider } from 'wagmi'
import { connect } from 'wagmi/actions'
import { mock } from 'wagmi/connectors'
import {
  custom,
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  hashTypedData,
  multicall3Abi,
  type Abi,
  type Hex
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import useRequestSchedule, { SCHEDULE_EXECUTED_SENTINEL } from './useRequestSchedule'
import useRequestApprovalState from './useRequestApprovalState'
import useScheduledTransaction from './useScheduledTransaction'
import useCancelSchedule from './useCancelSchedule'
import { buildTransactionTypedData } from '../utils/transactionTypedData'
import type { MultiSigTransactionRequest } from '../models/MultiSigs'

const WALLET = '0x1111111111111111111111111111111111111111' as const
// Anvil's first public dev key; nothing here ever reaches a real chain.
const owner = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')
const abi = MyMultiSigExtended as Abi

const hashAt = (args: MultiSigTransactionRequest['request'], nonce: bigint) =>
  hashTypedData(
    buildTransactionTypedData({
      domain: { name: 'Test', version: '0.5.3', chainId: sepolia.id, verifyingContract: WALLET },
      args,
      nonce,
      walletVersion: '0.5.3',
      isExtended: true
    }) as Parameters<typeof hashTypedData>[0]
  )

const transfer = (value: string): MultiSigTransactionRequest['request'] => ({
  to: owner.address,
  value,
  data: '0x',
  txnGas: '35000',
  signatures: '0x'
})

// A request signed for `nonce`, as the app stores it.
const signed = async (
  id: string,
  args: MultiSigTransactionRequest['request'],
  nonce: bigint,
  overrides: Partial<MultiSigTransactionRequest> = {}
) =>
  ({
    id,
    multiSigAddress: WALLET,
    request: args,
    signatures: [await owner.sign({ hash: hashAt(args, nonce) })],
    ownerSigners: [owner.address],
    isExecuted: false,
    isCancelled: false,
    ...overrides
  }) as MultiSigTransactionRequest

type Chain = { nonce: bigint; readyAt: Map<Hex, bigint>; down?: boolean; probe?: 'down' | 'simple' }

// scheduleTransaction: keyed by the hash at the current nonce, which it consumes.
const schedule = (chain: Chain, args: MultiSigTransactionRequest['request'], readyAt = 100n) => {
  chain.readyAt.set(hashAt(args, chain.nonce), readyAt)
  chain.nonce += 1n
}

const answer = (chain: Chain, data: Hex): Hex => {
  const { functionName, args } = decodeFunctionData({ abi, data })
  // Overloaded by name with a bytes4 sibling, so encoded by hand.
  if (functionName === 'isValidSignature') return `0x${'0'.repeat(64)}`
  const results: Record<string, unknown> = {
    name: 'Test',
    version: '0.5.3',
    nonce: chain.nonce,
    allowOnlyOwnerRequest: false,
    timelockDelay: 60n,
    sensitiveValueThreshold: 0n,
    getApprovedOwners: [],
    scheduledReadyAt: chain.readyAt.get(args?.[0] as Hex) ?? 0n,
    generateHashOp: functionName === 'generateHashOp' ? hashAt(transfer(String(args![1])), args![4] as bigint) : undefined
  }
  return encodeFunctionResult({ abi, functionName, result: results[functionName] as never })
}

// Each call is a new browser: nothing is carried over but the chain and the
// stored request.
const openBrowser = async (chain: Chain) => {
  const transport = custom(
    {
      request: async ({ method, params }) => {
        if (method !== 'eth_call') return '0xaa36a7'
        const data = (params as [{ data: Hex }])[0].data
        let calls: readonly { callData: Hex }[] | null = null
        try {
          calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { callData: Hex }[]
        } catch {
          // A plain call.
        }
        const lookup = (d: Hex) => chain.down && d.startsWith(encodeFunctionData({
          abi,
          functionName: 'scheduledReadyAt',
          args: [`0x${'0'.repeat(64)}`]
        }).slice(0, 10))
        const probe = encodeFunctionData({ abi, functionName: 'allowOnlyOwnerRequest' })
        if (chain.probe === 'down' && data.includes(probe.slice(2))) throw new Error('rpc down')
        if (chain.probe === 'simple' && calls != null && data.includes(probe.slice(2)))
          // A simple wallet has no such function: that call alone reverts.
          return encodeFunctionResult({
            abi: multicall3Abi,
            functionName: 'aggregate3',
            result: calls.map((c) =>
              c.callData === probe
                ? { success: false, returnData: '0x' as Hex }
                : { success: true, returnData: answer(chain, c.callData) }
            )
          })
        if (calls == null) {
          if (lookup(data)) throw new Error('rpc down')
          return answer(chain, data)
        }
        if (calls.some((c) => lookup(c.callData))) throw new Error('rpc down')
        return encodeFunctionResult({
          abi: multicall3Abi,
          functionName: 'aggregate3',
          result: calls.map((c) => ({ success: true, returnData: answer(chain, c.callData) }))
        })
      }
    },
    { retryCount: 0 }
  )
  const config = createConfig({
    chains: [sepolia],
    connectors: [mock({ accounts: [owner.address], features: { reconnect: true } })],
    transports: { [sepolia.id]: transport }
  })
  await connect(config, { connector: config.connectors[0]! })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

  const render = <T,>(hook: () => T): T => {
    let value: T | undefined
    const Probe = () => {
      value = hook()
      return null
    }
    renderToString(
      <WagmiProvider config={config}>
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      </WagmiProvider>
    )
    return value as T
  }
  const load = async <T,>(hook: () => T): Promise<T> => {
    // Each round enables reads that waited on the previous one.
    for (let round = 0; round < 4; round++) {
      render(hook)
      await Promise.all(
        client
          .getQueryCache()
          .getAll()
          .filter((q) => (q.options as { enabled?: boolean }).enabled !== false && q.state.data === undefined)
          .map((q) => q.fetch().catch(() => undefined))
      )
    }
    return render(hook)
  }
  return { load, client }
}

const look = async (chain: Chain, request: MultiSigTransactionRequest) =>
  (await openBrowser(chain)).load(() => useRequestSchedule(WALLET, request))

describe('an unpinned request after a reload', () => {
  it('is not scheduled before anyone schedules it', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    expect((await look(chain, await signed('a', transfer('1'), 3n))).status).toBe('none')
  })

  it('finds the schedule from the recorded nonce', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n, { request: { ...transfer('1'), scheduledNonce: '3' } })
    schedule(chain, request.request)
    const found = await look(chain, request)
    expect(found.status).toBe('scheduled')
    expect(found.nonce).toBe(3n)
    expect(found.hash).toBe(hashAt(request.request, 3n))
  })

  it('finds it from the chain when nothing was recorded', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n)
    schedule(chain, request.request)
    // Other transactions have run since.
    chain.nonce = 250n
    const found = await look(chain, request)
    expect(found.status).toBe('scheduled')
    expect(found.nonce).toBe(3n)
  })

  it('keeps the recorded schedule after a cascade wiped the signatures', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n, {
      request: { ...transfer('1'), scheduledNonce: '3' },
      signatures: [],
      ownerSigners: [],
      isCancelled: true
    })
    schedule(chain, request.request)
    expect((await look(chain, request)).status).toBe('scheduled')
  })

  it('does not believe a recorded nonce the chain has no schedule for', async () => {
    const chain: Chain = { nonce: 5n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 5n, { request: { ...transfer('1'), scheduledNonce: '3' } })
    expect((await look(chain, request)).status).toBe('none')
  })

  it('does not take the schedule of an identical earlier request', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    schedule(chain, transfer('1'), SCHEDULE_EXECUTED_SENTINEL)
    // Signed afterwards, for the new nonce; once without and once with a
    // leftover record of an attempt that was never sent.
    expect((await look(chain, await signed('b', transfer('1'), 4n))).status).toBe('none')
    const stale = await signed('c', transfer('1'), 4n, { request: { ...transfer('1'), scheduledNonce: '3' } })
    expect((await look(chain, stale)).status).toBe('none')
  })

  it('is unknown, not unscheduled, while the lookup fails', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map(), down: true }
    const request = await signed('a', transfer('1'), 2n)
    const browser = await openBrowser(chain)
    const found = await browser.load(() => useRequestSchedule(WALLET, request))
    // A server render reports an errored query as pending again, so the
    // error is read from the cache; either way it is not 'none'.
    expect(['checking', 'failed']).toContain(found.status)
    const [lookup] = browser.client.getQueryCache().findAll({ queryKey: ['requestSchedule'] }).slice(-1)
    expect(lookup!.state.status).toBe('error')
  })
})

// scheduleTransaction prunes the approvals it consumed (the mocked chain, like
// the wallet, answers none), so these leave nothing tying them to the request.
describe('a schedule nothing ties to the request', () => {
  const unsigned = { signatures: [], ownerSigners: [] }

  it('is unconfirmed, not absent, when only on-chain approvals backed it', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n, unsigned)
    schedule(chain, request.request)
    const found = await look(chain, request)
    expect(found.status).toBe('unconfirmed')
    expect(found.nonce).toBe(3n)
    expect(found.readyAt).toBe(100n)
  })

  it('is unconfirmed for a reader who is not served the signatures', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n, { signatures: [], signaturesRedacted: true })
    schedule(chain, request.request)
    expect((await look(chain, request)).status).toBe('unconfirmed')
  })

  it('reports a live identical schedule before an executed one', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    schedule(chain, transfer('1'))
    schedule(chain, transfer('1'), SCHEDULE_EXECUTED_SENTINEL)
    const found = await look(chain, await signed('a', transfer('1'), 3n, unsigned))
    expect(found.nonce).toBe(3n)
    expect(found.readyAt).toBe(100n)
  })
})

describe('sending the schedule', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('records the nonce and nothing else from this copy of the request', async () => {
    const patches: unknown[] = []
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') patches.push(JSON.parse(String(init.body)))
      return Response.json({ content: [] })
    }) as typeof fetch
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n, { request: { ...transfer('1'), signatures: '0xstale' } })
    const browser = await openBrowser(chain)
    const actions = await browser.load(() =>
      useScheduledTransaction(WALLET, request, useRequestSchedule(WALLET, request), true)
    )
    await actions.sendSchedule()
    expect(patches).toEqual([{ request: { scheduledNonce: '3' } }])
  })
})

describe('executing a scheduled request', () => {
  it('sends the scheduled nonce, not the current one', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n)
    schedule(chain, request.request)
    const browser = await openBrowser(chain)
    const actions = await browser.load(() =>
      useScheduledTransaction(WALLET, request, useRequestSchedule(WALLET, request), true)
    )
    actions.executeScheduled.writeContract()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const [mutation] = browser.client.getMutationCache().getAll()
    const sent = mutation!.state.variables as { functionName: string; args: unknown[] }
    expect(sent.functionName).toBe('executeScheduled')
    expect(sent.args[4]).toBe(3n)
  })

  it('reads as executed once the wallet says so', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n)
    schedule(chain, request.request, SCHEDULE_EXECUTED_SENTINEL)
    expect((await look(chain, request)).status).toBe('executed')
  })

  it('approves against the scheduled nonce', async () => {
    const chain: Chain = { nonce: 4n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n)
    const approval = await (await openBrowser(chain)).load(() => useRequestApprovalState(WALLET, request, 3n))
    expect(approval.txnNonce).toBe(3n)
    expect(approval.txHash).toBe(hashAt(request.request, 3n))
  })
})

describe('cancelling a schedule', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('queues cancelScheduled as a request from the wallet to itself', async () => {
    const posted: MultiSigTransactionRequest[] = []
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') posted.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ content: posted }), { status: 200 })
    }) as typeof fetch
    const hash = hashAt(transfer('1'), 3n)
    const browser = await openBrowser({ nonce: 4n, readyAt: new Map() })
    const cancellation = await browser.load(() => useCancelSchedule(WALLET, hash, undefined))

    await cancellation.queueCancellation()
    expect(posted).toHaveLength(1)
    expect(posted[0]!.request.to).toBe(WALLET)
    expect(posted[0]!.request.data).toBe(encodeFunctionData({ abi, functionName: 'cancelScheduled', args: [hash] }))
    // A second owner asking again gets the queued one, not a duplicate.
    await cancellation.queueCancellation()
    expect(posted).toHaveLength(1)
  })

  it('leaves the request unscheduled once the wallet cleared it', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const request = await signed('a', transfer('1'), 3n, { request: { ...transfer('1'), scheduledNonce: '3' } })
    schedule(chain, request.request)
    chain.readyAt.clear()
    expect((await look(chain, request)).status).toBe('none')
  })
})

describe('other requests', () => {
  it('a pinned request is read at its own nonce only', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const pinned = { ...transfer('1'), txnNonce: '3' }
    const request = await signed('a', pinned, 3n)
    expect((await look(chain, request)).status).toBe('none')
    schedule(chain, pinned)
    const found = await look(chain, request)
    expect(found.status).toBe('scheduled')
    expect(found.nonce).toBe(3n)
  })

  it('another request queued on the same wallet is not marked scheduled', async () => {
    const chain: Chain = { nonce: 3n, readyAt: new Map() }
    const first = await signed('a', transfer('1'), 3n)
    const queued = await signed('b', transfer('2'), 3n)
    schedule(chain, first.request)
    expect((await look(chain, first)).status).toBe('scheduled')
    expect((await look(chain, queued)).status).toBe('none')
  })
})

describe('the wallet type probe', () => {
  const lookFor = async (probe: Chain['probe']) =>
    look({ nonce: 3n, readyAt: new Map(), probe }, await signed('a', transfer('1'), 3n))

  it('is a failed lookup, not an absent one, when it cannot be read', async () => {
    expect((await lookFor('down')).status).toBe('failed')
  })

  it('is a running lookup until it has answered', async () => {
    const browser = await openBrowser({ nonce: 3n, readyAt: new Map() })
    const request = await signed('a', transfer('1'), 3n)
    let first: string | undefined
    await browser.load(() => {
      const found = useRequestSchedule(WALLET, request)
      first ??= found.status
      return found
    })
    expect(first).toBe('checking')
  })

  it('has nothing to look up on a wallet known to be simple', async () => {
    expect((await lookFor('simple')).status).toBe('off')
  })
})
