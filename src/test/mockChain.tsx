// A mocked Sepolia behind the real wagmi config and viem clients, for tests
// that send a transaction and wait for it. It answers JSON-RPC over `fetch`,
// so viem's own receipt polling and replacement detection run unchanged.
// Toasts are recorded: call mockSonner() before importing what is under test.
import React, { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createConfig, http, WagmiProvider } from 'wagmi'
import { connect } from 'wagmi/actions'
import { mock } from 'wagmi/connectors'
import {
  decodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  numberToHex,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type Chain,
  type Hex
} from 'viem'
import { sepolia } from 'viem/chains'

import { installMiniDom } from './miniDom'

export const OWNER = '0x2222222222222222222222222222222222222222' as const
export const SENT_HASH = `0x${'11'.repeat(32)}` as const
export const REPLACEMENT_HASH = `0x${'22'.repeat(32)}` as const

// What happens to the transaction after the wallet sends it.
export type Fate = 'success' | 'reverted' | 'cancelled' | 'replaced' | 'speedup' | 'unreadable'

export const toasts: { type: string; text: string }[] = []

export const mockSonner = () => {
  const record = (type: string) => (title: string, options?: { description?: unknown }) => {
    toasts.push({ type, text: [title, options?.description].filter(Boolean).join(' ') })
  }
  const toast = Object.assign(record('message'), {
    success: record('success'),
    error: record('error'),
    warning: record('warning'),
    info: record('info')
  })
  jest.mock('sonner', () => ({ toast, Toaster: () => null }))
}

export const successes = () => toasts.filter((t) => t.type === 'success').map((t) => t.text)
export const allText = () => toasts.map((t) => t.text).join(' | ')

type Call = { to: Hex; data: Hex; value: bigint }

export type MockChain = {
  fate: Fate
  sent: Call[]
  // Answers eth_call by target-independent selector.
  reads: Map<string, (data: Hex) => Hex>
  code: Map<string, Hex>
  // What eth_getCode does when set: fail, or wait before answering.
  codeDown?: boolean
  codeHold?: Promise<void>
  logs: unknown[]
  // Runs when the transaction (or its speed-up) is mined successfully.
  onMined: () => void
}

export const answer = (chain: MockChain, abi: Abi, functionName: string, result: () => unknown) => {
  const item = abi.find((i) => i.type === 'function' && i.name === functionName) as AbiFunction
  chain.reads.set(toFunctionSelector(item), () =>
    encodeFunctionResult({ abi: [item], functionName, result: result() as never })
  )
}

const BLOCK_HASH = `0x${'33'.repeat(32)}`

export const installMockChain = () => {
  const chain: MockChain = {
    fate: 'success',
    sent: [],
    reads: new Map(),
    code: new Map(),
    logs: [],
    onMined: () => {}
  }
  let block = 100
  let mined = false
  const nonce = 5

  const transaction = (hash: Hex, call: Call, blockNumber: number | null) => ({
    hash,
    from: OWNER,
    to: call.to,
    input: call.data,
    value: numberToHex(call.value),
    nonce: numberToHex(nonce),
    blockHash: blockNumber == null ? null : BLOCK_HASH,
    blockNumber: blockNumber == null ? null : numberToHex(blockNumber),
    transactionIndex: blockNumber == null ? null : '0x0',
    gas: '0x5208',
    gasPrice: '0x1',
    type: '0x0',
    chainId: numberToHex(sepolia.id),
    v: '0x1b',
    r: '0x1',
    s: '0x1'
  })

  const replacementCall = (): Call => {
    const sent = chain.sent[chain.sent.length - 1]!
    if (chain.fate === 'cancelled') return { to: OWNER, data: '0x', value: 0n }
    if (chain.fate === 'replaced') return { ...sent, data: '0xdeadbeef' }
    return sent
  }
  const isReplaced = () => ['cancelled', 'replaced', 'speedup'].includes(chain.fate)

  const mine = () => {
    if (mined) return
    mined = true
    if (chain.fate === 'success' || chain.fate === 'speedup') chain.onMined()
  }

  const receipt = (hash: Hex, call: Call) => ({
    transactionHash: hash,
    from: OWNER,
    to: call.to,
    status: chain.fate === 'reverted' ? '0x0' : '0x1',
    blockHash: BLOCK_HASH,
    blockNumber: numberToHex(101),
    transactionIndex: '0x0',
    cumulativeGasUsed: '0x5208',
    gasUsed: '0x5208',
    effectiveGasPrice: '0x1',
    contractAddress: null,
    logs: chain.fate === 'reverted' || isReplaced() && chain.fate !== 'speedup' ? [] : chain.logs,
    logsBloom: `0x${'0'.repeat(512)}`,
    type: '0x0'
  })

  const call = (data: Hex): Hex => {
    if (data.startsWith(toFunctionSelector('aggregate3((address,bool,bytes)[])'))) {
      const calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { callData: Hex }[]
      return encodeFunctionResult({
        abi: multicall3Abi,
        functionName: 'aggregate3',
        result: calls.map(({ callData }) => {
          const read = chain.reads.get(callData.slice(0, 10))
          return read ? { success: true, returnData: read(callData) } : { success: false, returnData: '0x' as Hex }
        })
      })
    }
    return chain.reads.get(data.slice(0, 10))?.(data) ?? '0x'
  }

  const rpc = (method: string, params: any[]): unknown => {
    switch (method) {
      case 'eth_chainId':
        return numberToHex(sepolia.id)
      case 'eth_blockNumber':
        return numberToHex(++block)
      case 'eth_call':
        return call((params[0].data ?? params[0].input) as Hex)
      case 'eth_getCode':
        if (chain.codeDown) throw new Error('code endpoint down')
        return chain.code.get(String(params[0]).toLowerCase()) ?? '0x'
      case 'eth_getBalance':
        return '0xde0b6b3a7640000'
      case 'eth_getLogs':
        return []
      case 'eth_sign':
      case 'eth_signTypedData_v4':
        return `0x${'44'.repeat(64)}1b`
      case 'eth_sendTransaction':
        chain.sent.push({
          to: params[0].to,
          data: params[0].data ?? '0x',
          value: BigInt(params[0].value ?? 0)
        })
        mined = false
        return SENT_HASH
      case 'eth_getTransactionByHash':
        return transaction(params[0], params[0] === SENT_HASH ? chain.sent[0]! : replacementCall(), null)
      case 'eth_getTransactionReceipt': {
        if (chain.fate === 'unreadable') throw new Error('receipt endpoint down')
        if (params[0] === SENT_HASH) {
          if (isReplaced()) return null
          mine()
          return receipt(SENT_HASH, chain.sent[0]!)
        }
        mine()
        return receipt(REPLACEMENT_HASH, replacementCall())
      }
      case 'eth_getBlockByNumber':
        return {
          number: params[0] === 'latest' ? numberToHex(block) : params[0],
          hash: BLOCK_HASH,
          timestamp: '0x1',
          transactions: isReplaced() ? [transaction(REPLACEMENT_HASH, replacementCall(), 101)] : []
        }
      default:
        throw new Error(`mock chain: ${method} is not answered`)
    }
  }

  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    if (!String((input as { url?: string }).url ?? input).startsWith('http://mock.chain'))
      return new Response('{}', { headers: { 'content-type': 'application/json' } })
    const body = JSON.parse(init!.body!) as { id: number; method: string; params: any[] }
    if (body.method === 'eth_getCode') await chain.codeHold
    let response: object
    try {
      response = { jsonrpc: '2.0', id: body.id, result: rpc(body.method, body.params) }
    } catch (error) {
      response = { jsonrpc: '2.0', id: body.id, error: { code: -32000, message: (error as Error).message } }
    }
    return new Response(JSON.stringify(response), { headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch

  return { chain, restore: () => void (globalThis.fetch = realFetch) }
}

export const until = async (condition: () => boolean, what = 'condition', ms = 4_000) => {
  const deadline = Date.now() + ms
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; toasts: ${allText()}`)
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
  }
}

export const settle = (ms = 150) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

// Mounts `element` under wagmi (connected as OWNER) and react-query. `others`
// are further chains the app knows, answered by the same mock.
export const mount = async (element: () => React.ReactNode, chain: Chain = sepolia, others: Chain[] = []) => {
  const restoreDom = installMiniDom()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const mocked = (c: Chain): Chain => ({ ...c, rpcUrls: { default: { http: ['http://mock.chain'] } } })
  const testChain = mocked(chain)
  const testChains: [Chain, ...Chain[]] = [testChain, ...others.map(mocked)]
  const config = createConfig({
    chains: testChains,
    connectors: [mock({ accounts: [OWNER], features: { reconnect: true } })],
    transports: Object.fromEntries(testChains.map((c) => [c.id, http('http://mock.chain', { retryCount: 0 })])),
    pollingInterval: 10
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const container = (globalThis as any).document.createElement('div')
  const root = createRoot(container)
  await act(async () => {
    root.render(
      React.createElement(
        WagmiProvider,
        { config, reconnectOnMount: false },
        React.createElement(QueryClientProvider, { client }, React.createElement(() => <>{element()}</>))
      )
    )
  })
  // After the provider mounted: with reconnectOnMount off it clears connections.
  await act(async () => void (await connect(config, { connector: config.connectors[0]! })))
  await settle()
  return {
    container,
    config,
    client,
    unmount: async () => {
      await act(async () => root.unmount())
      client.clear()
      restoreDom()
    }
  }
}

// Mounts a hook and keeps `result.current` at its latest value.
export const mountHook = async <T,>(useHook: () => T, chain?: Chain) => {
  const result = { current: undefined as T }
  const Probe = () => {
    result.current = useHook()
    return null
  }
  const mounted = await mount(() => <Probe />, chain)
  return { result, ...mounted }
}
