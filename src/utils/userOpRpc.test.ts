// Run with `bun test src/utils/userOpRpc.test.ts`. Bundlers and paymasters get
// the unpacked v0.7 op, and packing it again gives back the op that was signed.
import { toPackedUserOperation } from 'viem/account-abstraction'

import { userOpHashOf } from '../test/entryPointHash'
import { fromRpc } from '../test/fromRpc'
import { estimateUserOperationGas, sendUserOperation } from './bundler'
import { pmGetPaymasterData } from './paymaster'
import { DEFAULT_USEROP_GAS, buildPackedUserOp } from './userOp'
import { toRpcUserOp } from './userOpRpc'

const ENTRY_POINT = '0x3333333333333333333333333333333333333333' as const
const FACTORY = `0x${'55'.repeat(20)}` as const
// A paymaster address with leading zero bytes, as some deployed ones have.
const PAYMASTER = `0x00000000000000${'39'.repeat(13)}` as const
const word = (value: number) => value.toString(16).padStart(32, '0')

const plain = buildPackedUserOp({
  sender: '0x1111111111111111111111111111111111111111',
  nonce: 0n,
  callData: '0x00b61d27',
  gas: DEFAULT_USEROP_GAS,
  signature: '0x1234'
})
const full = {
  ...plain,
  initCode: `${FACTORY}00aa` as const,
  paymasterAndData: `${PAYMASTER}${word(100000)}${word(0)}00bb` as const
}

const unpacked = {
  sender: plain.sender,
  nonce: '0x0',
  callData: '0x00b61d27',
  callGasLimit: '0x30d40',
  verificationGasLimit: '0x2bf20',
  preVerificationGas: '0xc350',
  maxFeePerGas: '0x77359400',
  maxPriorityFeePerGas: '0x3b9aca00',
  signature: '0x1234'
} as const

const realFetch = globalThis.fetch
let requests: { method: string; params: any[] }[]

beforeEach(() => {
  requests = []
  globalThis.fetch = (async (_: unknown, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ result: {} }))
  }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = realFetch
})

describe('toRpcUserOp', () => {
  it('leaves out the factory and paymaster fields of an op without them', () => {
    expect(toRpcUserOp(plain)).toStrictEqual(unpacked)
  })

  it('splits initCode and paymasterAndData', () => {
    expect(toRpcUserOp(full)).toStrictEqual({
      ...unpacked,
      factory: FACTORY,
      factoryData: '0x00aa',
      paymaster: PAYMASTER,
      paymasterVerificationGasLimit: '0x186a0',
      paymasterPostOpGasLimit: '0x0',
      paymasterData: '0x00bb'
    })
  })

  it.each([
    ['without factory or paymaster', plain],
    ['with both', full],
    [
      'with no factory or paymaster data',
      { ...full, initCode: FACTORY, paymasterAndData: full.paymasterAndData.slice(0, -4) as `0x${string}` }
    ]
  ])('packs back to the same hash, %s', (_, op) => {
    const repacked = toPackedUserOperation(fromRpc(toRpcUserOp(op)))
    expect(userOpHashOf(repacked, ENTRY_POINT)).toBe(userOpHashOf(op, ENTRY_POINT))
  })

  it.each([
    ['initCode', { ...plain, initCode: '0x7702' as const }],
    ['paymasterAndData', { ...plain, paymasterAndData: PAYMASTER }]
  ])('refuses a %s it cannot split', (field, op) => {
    expect(() => toRpcUserOp(op)).toThrow(field)
  })
})

describe('JSON-RPC requests', () => {
  it.each([
    ['eth_sendUserOperation', sendUserOperation],
    ['eth_estimateUserOperationGas', estimateUserOperationGas]
  ])('sends %s the unpacked op', async (method, call) => {
    await call('http://mock.bundler', full, ENTRY_POINT)
    expect(requests[0]).toMatchObject({ method })
    expect(requests[0]!.params).toStrictEqual([toRpcUserOp(full), ENTRY_POINT])
  })

  it('sends pm_getPaymasterData the unpacked op, the chain id and a context', async () => {
    await pmGetPaymasterData('http://mock.paymaster', {
      userOp: plain,
      entryPoint: ENTRY_POINT,
      chainId: 11155111
    })
    expect(requests[0]!.params).toStrictEqual([{ ...unpacked, signature: '0x' }, ENTRY_POINT, '0xaa36a7', {}])
  })
})
