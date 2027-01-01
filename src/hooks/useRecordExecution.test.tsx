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

const batchLog = (successes: boolean[]) => ({
  address: WALLET,
  topics: encodeEventTopics({ abi, eventName: 'MultiRequestExecuted', args: { txNonce: 0n } }),
  data: encodeAbiParameters([{ type: 'bool[]' }, { type: 'bytes[]' }], [successes, successes.map(() => '0x' as const)])
})

// A best-effort batch also logs how each step went. A batch run by one of its
// steps logs its own first, and the signed batch logs last.
const withBatches = (...batches: boolean[][]) =>
  ({ ...receipt, logs: [...batches.map(batchLog), ...receipt.logs] }) as unknown as TransactionReceipt

const bestEffortReceipt = withBatches([true, false])

// The PATCH bodies the hook sends once it has read the receipt.
const recorded = async (request: MultiSigTransactionRequest, ran = receipt) => {
  const { restore } = installMockChain()
  const chainFetch = globalThis.fetch
  const patches: any[] = []
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (init?.method === 'PATCH') patches.push(JSON.parse(init.body as string))
    return chainFetch(input as string, init)
  }) as typeof fetch
  const hook = await mountHook(() => useRecordExecution(WALLET, request, request.id, true, ran))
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

  it.each([true, false])('signed as best-effort records what each step did, with a stored list %s', async (stored) => {
    const request = batch('multiRequest', true)
    if (!stored) delete request.request.batchSteps
    const patches = await recorded(request, bestEffortReceipt)
    expect(patches).toHaveLength(1)
    expect(patches[0].request.batchResults).toEqual([true, false].map((success) => ({ success, returnData: '0x' })))
  })

  it.each([
    ['missing one', [steps[0]!]],
    ['holding an extra one', [...steps, steps[0]!]],
    ['absent', undefined]
  ])('records one result per signed step when the stored list is %s', async (_, batchSteps) => {
    const request = batch('multiRequestStrict')
    request.request.batchSteps = batchSteps
    const patches = await recorded(request)
    expect(patches).toHaveLength(1)
    expect(patches[0].request.batchResults).toEqual(steps.map(() => ({ success: true, returnData: '0x' })))
  })

  const asResults = (...successes: boolean[]) => successes.map((success) => ({ success, returnData: '0x' }))

  it('signed as atomic takes no results from a batch run by one of its steps', async () => {
    const patches = await recorded(batch('multiRequestStrict'), withBatches([true, false, true]))
    expect(patches).toHaveLength(1)
    expect(patches[0].request.batchResults).toEqual(asResults(true, true))
  })

  // The wallet still runs it, so the batch of one of its steps is all that is logged
  // for certain: neither its steps nor their results are known.
  it.each(['multiRequestStrict', 'multiRequest'] as const)(
    'records success only for a %s call that is not canonically encoded',
    async (functionName) => {
      const request = batch(functionName)
      request.request.data = `${request.request.data}00`
      const patches = await recorded(request, withBatches([true, false, true]))
      expect(patches).toHaveLength(1)
      expect(patches[0].isSuccessful).toBe(true)
      expect(patches[0].request.batchResults).toBeUndefined()
    }
  )

  it('signed as best-effort records its own results once, not those of a batch run by one of its steps', async () => {
    const patches = await recorded(batch('multiRequest'), withBatches([false, true, true], [true, true]))
    expect(patches).toHaveLength(1)
    expect(patches[0].request.batchResults).toEqual(asResults(true, true))
  })
})
