// Run with `bun test src/hooks/`. There is no DOM here: a hook is read with a
// server render, and the queries it registered are then fetched by hand (the
// job effects do in the browser) against a mocked chain behind the real wagmi
// config, multicall batching included.
import React from 'react'
import { renderToString } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createConfig, WagmiProvider } from 'wagmi'
import { connect } from 'wagmi/actions'
import { mock } from 'wagmi/connectors'
import {
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  toFunctionSelector,
  RpcRequestError,
  type Hex
} from 'viem'
import { sepolia } from 'viem/chains'

import useWalletType from './useWalletType'
import useMultiSigDetails from './useMultiSigDetails'
import useSignedMultiSigRequest from './useSignedMultiSigRequest'
import useExecTransaction from './useExecTransaction'
import useRequestApprovalState from './useRequestApprovalState'
import { detectWalletType } from '../utils/walletType'
import useMultiSigs from '../states/multiSigs'
import type { MultiSig, MultiSigTransactionRequest, WalletType } from '../models/MultiSigs'

const WALLET = '0x1111111111111111111111111111111111111111'
const OWNER = '0x2222222222222222222222222222222222222222'

type Answer = { success: boolean; returnData: Hex }
const word = (value: number) => value.toString(16).padStart(64, '0')
const text = (value: string): Hex =>
  `0x${word(32)}${word(value.length)}${Buffer.from(value).toString('hex').padEnd(64, '0')}`
const ok = (returnData: Hex): Answer => ({ success: true, returnData })
const revert: Answer = { success: false, returnData: '0x' }

const selector = (signature: string) => toFunctionSelector(signature)
const wallet = (extended: boolean): Record<string, Answer> => ({
  [selector('name()')]: ok(text('Test')),
  [selector('version()')]: ok(text('0.5.2')),
  [selector('threshold()')]: ok(`0x${word(1)}`),
  [selector('ownerCount()')]: ok(`0x${word(1)}`),
  [selector('nonce()')]: ok(`0x${word(0)}`),
  [selector('isOwner(address)')]: ok(`0x${word(1)}`),
  ...(extended ? { [selector('allowOnlyOwnerRequest()')]: ok(`0x${word(0)}`) } : {})
})

// `rpcDown` fails a multicall that carries the given selector; singles for
// other reads still answer.
const setup = async (answers: Record<string, Answer>, rpcDown: string[] = []) => {
  const transport = custom(
    {
      request: async ({ method, params }) => {
        if (method !== 'eth_call') return '0xaa36a7'
        const data = (params as [{ data: Hex }])[0].data
        if (rpcDown.some((s) => data.includes(s.slice(2))))
          throw new RpcRequestError({ body: {}, url: 'mock', error: { code: -32005, message: 'rate limited' } })
        if (data.startsWith(selector('aggregate3((address,bool,bytes)[])'))) {
          const calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { callData: Hex }[]
          return encodeFunctionResult({
            abi: multicall3Abi,
            functionName: 'aggregate3',
            result: calls.map((call) => answers[call.callData.slice(0, 10)] ?? revert)
          })
        }
        return answers[data.slice(0, 10)]?.returnData ?? '0x'
      }
    },
    { retryCount: 0 }
  )
  const config = createConfig({
    chains: [sepolia],
    connectors: [mock({ accounts: [OWNER], features: { reconnect: true } })],
    transports: { [sepolia.id]: transport }
  })
  await connect(config, { connector: config.connectors[0]! })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

  const render = <T,>(hook: () => T): T => {
    let value: T | undefined
    const Probe = () => {
      value = hook()
      return null
    }
    renderToString(
      <WagmiProvider config={config}>
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>
      </WagmiProvider>
    )
    return value as T
  }
  // Fetch every enabled query at once, as effects do on mount.
  const settle = () =>
    Promise.all(
      queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => (q.options as { enabled?: boolean }).enabled !== false && q.state.data === undefined)
        .map((q) => q.fetch().catch(() => undefined))
    )
  const load = async <T,>(hook: () => T): Promise<T> => {
    render(hook)
    // Twice: some reads are only enabled once earlier ones have answered.
    await settle()
    render(hook)
    await settle()
    return render(hook)
  }
  const mutations = () => queryClient.getMutationCache().getAll().length

  return { render, load, mutations }
}

const request: MultiSigTransactionRequest['request'] = {
  to: OWNER,
  value: '0',
  data: '0x',
  txnGas: '35000',
  signatures: ''
}

// A server render reads the store's initial state, so seed that object.
const store = (walletType?: WalletType) => {
  useMultiSigs.getInitialState().multiSigs = walletType ? [{ address: WALLET, walletType } as unknown as MultiSig] : []
}
afterEach(() => store())

describe('wallet type on a direct load', () => {
  it('is detected while another component still has no address', async () => {
    const { load } = await setup(wallet(true))
    const result = await load(() => {
      // The request detail before the request has loaded, next to the header.
      useMultiSigDetails('0x', OWNER)
      return useWalletType(WALLET)
    })
    expect(result.status).toBe('known')
    expect(result.walletType).toBe('extended')
  })

  it('is detected once an address arrives late', async () => {
    const { load } = await setup(wallet(true))
    expect((await load(() => useWalletType('0x'))).status).toBe('checking')
    expect((await load(() => useWalletType(WALLET))).walletType).toBe('extended')
  })
})

describe('probe verdicts', () => {
  it('both succeeding is extended', async () => {
    const { load } = await setup(wallet(true))
    expect((await load(() => useWalletType(WALLET))).walletType).toBe('extended')
  })

  it('a reverting extended probe is simple', async () => {
    const { load } = await setup(wallet(false))
    expect((await load(() => useWalletType(WALLET))).walletType).toBe('simple')
  })

  it('both failing is unknown', async () => {
    const { load } = await setup(wallet(true), [selector('version()')])
    const result = await load(() => useWalletType(WALLET))
    expect(result.walletType).toBeUndefined()
    expect(result.status).toBe('failed')
  })

  it('an extended probe lost to the RPC is not simple', () => {
    const transportError = new Error('fetch failed')
    expect(
      detectWalletType([{ status: 'success' }, { status: 'failure', error: transportError }])
    ).toBeUndefined()
  })
})

describe('while the type is unknown', () => {
  const unknown = () => setup(wallet(true), [selector('allowOnlyOwnerRequest()')])

  it('does not sign', async () => {
    const { load, mutations } = await unknown()
    const signing = await load(() => useSignedMultiSigRequest(WALLET, request, 'test'))
    expect(signing.walletTypeStatus).toBe('failed')
    expect(signing.isReady).toBe(false)
    signing.signTypedData()
    expect(mutations()).toBe(0)
  })

  it('signs once it is known', async () => {
    const { load, mutations } = await setup(wallet(true))
    const signing = await load(() => useSignedMultiSigRequest(WALLET, request, 'test'))
    expect(signing.isReady).toBe(true)
    signing.signTypedData()
    expect(mutations()).toBe(1)
  })

  it('does not execute', async () => {
    const { load, mutations } = await unknown()
    const existing = { id: '1', request } as MultiSigTransactionRequest
    const execution = await load(() => useExecTransaction(request, WALLET, existing, '1'))
    expect(execution.isReady).toBe(false)
    execution.writeContract()
    await expect(execution.writeContractAsync()).rejects.toThrow('not known')
    expect(mutations()).toBe(0)
  })

  it('offers no hash to approve', async () => {
    const { load } = await unknown()
    const existing = { id: '1', request } as MultiSigTransactionRequest
    const approval = await load(() => useRequestApprovalState(WALLET, existing))
    expect(approval.walletTypeStatus).toBe('failed')
    expect(approval.txHash).toBeUndefined()
    expect(approval.supportsHybrid).toBe(false)
  })
})

describe('a stored type while the probe fails', () => {
  const down = () => setup(wallet(true), [selector('allowOnlyOwnerRequest()')])
  const existing = { id: '1', request } as MultiSigTransactionRequest

  it("does not unlock anything when it is 'simple'", async () => {
    store('simple')
    const { load, mutations } = await down()
    const signing = await load(() => useSignedMultiSigRequest(WALLET, request, 'test'))
    expect(signing.walletTypeStatus).toBe('failed')
    signing.signTypedData()
    const execution = await load(() => useExecTransaction(request, WALLET, existing, '1'))
    execution.writeContract()
    await expect(execution.writeContractAsync()).rejects.toThrow('not known')
    expect((await load(() => useRequestApprovalState(WALLET, existing))).txHash).toBeUndefined()
    expect(mutations()).toBe(0)
  })

  it("is handled as Extended when it is 'advanced'", async () => {
    store('advanced')
    const { load } = await down()
    const result = await load(() => useWalletType(WALLET))
    expect(result.walletType).toBe('extended')
    expect(result.status).toBe('known')
  })

  it("is handled as Extended when it is 'extended'", async () => {
    store('extended')
    const { load } = await down()
    expect((await load(() => useWalletType(WALLET))).walletType).toBe('extended')
  })

  it("is overridden by a live verdict", async () => {
    store('extended')
    const { load } = await setup(wallet(false))
    expect((await load(() => useWalletType(WALLET))).walletType).toBe('simple')
  })
})
