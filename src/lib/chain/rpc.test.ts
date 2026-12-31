// Server chain reads use only the configured RPC. The real client and reads run;
// only fetch is faked, so no request leaves the machine.

import { encodeAbiParameters, encodeErrorResult, parseAbi } from 'viem'
import { sepolia } from 'viem/chains'

import { isOwnerOnChain, isValidContractSignature } from './walletChain'

const RPC_URL = 'http://rpc.invalid/'
const WALLET = '0x1111111111111111111111111111111111111111'
const ACCOUNT = '0x2222222222222222222222222222222222222222'

const offchainLookup = encodeErrorResult({
  abi: parseAbi([
    'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'
  ]),
  errorName: 'OffchainLookup',
  args: [WALLET, ['http://elsewhere.invalid/{sender}/{data}'], '0x1234', '0xaabbccdd', '0x']
})

const requested: string[] = []
const realFetch = globalThis.fetch
const realRpcUrl = process.env[`RPC_URL_${sepolia.id}`]

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

beforeAll(() => {
  process.env[`RPC_URL_${sepolia.id}`] = RPC_URL
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input)
    requested.push(url)
    if (url !== RPC_URL) return json({ data: '0x01' })
    const { id, params } = JSON.parse(init.body)
    // The lookup's callback would answer "true".
    if (params[0].data.startsWith('0xaabbccdd'))
      return json({ jsonrpc: '2.0', id, result: encodeAbiParameters([{ type: 'bool' }], [true]) })
    return json({ jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted', data: offchainLookup } })
  }) as typeof fetch
})

afterAll(() => {
  globalThis.fetch = realFetch
  if (realRpcUrl == null) delete process.env[`RPC_URL_${sepolia.id}`]
  else process.env[`RPC_URL_${sepolia.id}`] = realRpcUrl
})

beforeEach(() => {
  requested.length = 0
})

describe('server chain reads use only the configured RPC', () => {
  it('reads an OffchainLookup revert as "not an owner"', async () => {
    await expect(isOwnerOnChain(sepolia.id, WALLET, ACCOUNT)).resolves.toBe(false)
    expect(requested).toEqual([RPC_URL])
  })

  it('reads an OffchainLookup revert as an invalid contract signature', async () => {
    const hash = `0x${'ab'.repeat(32)}` as const
    await expect(isValidContractSignature(sepolia.id, WALLET, ACCOUNT, hash, '0x00')).resolves.toBe(false)
    expect(requested).toEqual([RPC_URL])
  })
})
