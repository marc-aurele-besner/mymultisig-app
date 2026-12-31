// Run with `bun test src/hooks/`. What a TransactionExecuted receipt records
// for a batch request.
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, type Abi, type TransactionReceipt } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { installMockChain, mockSonner, mountHook, OWNER, settle } from '../test/mockChain'
import type { MultiSigTransactionRequest } from '../models/MultiSigs'

mockSonner()
const { default: useRecordExecution } = await import('./useRecordExecution')

const WALLET = '0x1111111111111111111111111111111111111111' as const
const abi = MyMultiSigExtended as Abi

const receipt = {
  transactionHash: `0x${'ab'.repeat(32)}`,
  logs: [
    {
      address: WALLET,
      topics: encodeEventTopics({
        abi,
        eventName: 'TransactionExecuted',
        args: { sender: OWNER, to: WALLET, value: 0n }
      }),
      data: encodeAbiParameters([{ type: 'bytes' }, { type: 'uint256' }, { type: 'uint256' }], ['0x', 100000n, 0n])
    }
  ]
} as unknown as TransactionReceipt

const steps = [1, 2].map((value) => ({ to: OWNER, value: String(value), data: '0x' as const, txnGas: '35000' }))

const batch = (functionName: 'multiRequest' | 'multiRequestStrict', strictBatch?: boolean) =>
  ({
    id: 'batch',
    multiSigAddress: WALLET,
    request: {
      to: WALLET,
      value: '0',
      data: encodeFunctionData({
        abi,
        functionName,
        args: [steps.map((s) => s.to), steps.map((s) => BigInt(s.value)), ['0x', '0x'], [35000n, 35000n]]
      }),
      txnGas: '100000',
      batchSteps: steps,
      strictBatch
    }
  }) as unknown as MultiSigTransactionRequest

// The PATCH bodies the hook sends once it has read the receipt.
const recorded = async (request: MultiSigTransactionRequest) => {
  const { restore } = installMockChain()
  const chainFetch = globalThis.fetch
  const patches: any[] = []
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (init?.method === 'PATCH') patches.push(JSON.parse(init.body as string))
    return chainFetch(input as string, init)
  }) as typeof fetch
  const hook = await mountHook(() => useRecordExecution(WALLET, request, request.id, true, receipt))
  await settle()
  await hook.unmount()
  restore()
  return patches
}

describe('a batch that emitted TransactionExecuted', () => {
  it.each([undefined, false, true])('signed as atomic is recorded with strictBatch %s', async (flag) => {
    const patches = await recorded(batch('multiRequestStrict', flag))
    expect(patches).toHaveLength(1)
    expect(patches[0].isSuccessful).toBe(true)
    expect(patches[0].request.batchResults).toEqual(steps.map(() => ({ success: true, returnData: '0x' })))
  })

  it('signed as best-effort is left to MultiRequestExecuted, whatever the stored flag says', async () => {
    expect(await recorded(batch('multiRequest', true))).toHaveLength(0)
  })
})
