// Run with `bun test src/hooks/`. A stored request is signed and run on the
// chain it records, and on no other: on another one the wallet is asked nothing.
import { act } from 'react'
import type { Abi } from 'viem'
import { polygon, sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { answer, installMockChain, mockSonner, mountHook, OWNER, settle, until, type MockChain } from '../test/mockChain'
import { installMiniDom } from '../test/miniDom'
import { EntryPointAbi } from '../constants/abi/entryPoint'
import type { MultiSigTransactionRequest } from '../models/MultiSigs'

mockSonner()
const { default: useSignedMultiSigRequest } = await import('./useSignedMultiSigRequest')
const { default: useUserOpSigning } = await import('./useUserOpSigning')
const { default: useSendUserOp } = await import('./useSendUserOp')
const { default: useExecTransaction } = await import('./useExecTransaction')
const { default: useScheduledTransaction } = await import('./useScheduledTransaction')
const { default: useCancelSchedule } = await import('./useCancelSchedule')
const { default: useApproveHash } = await import('./useApproveHash')
const { default: useRevokeApproval } = await import('./useRevokeApproval')
const { default: useApproveUserOpHash } = await import('./useApproveUserOpHash')
const { default: useRevokeUserOpHash } = await import('./useRevokeUserOpHash')

const WALLET = '0x1111111111111111111111111111111111111111' as const
const ENTRY_POINT = '0x5555555555555555555555555555555555555555' as const
const HASH = `0x${'ab'.repeat(32)}` as const
const BUNDLER = 'http://bundler.test'
const abi = MyMultiSigExtended as Abi

const request = (chainId: number | undefined, mode?: 'userop'): MultiSigTransactionRequest => ({
  id: 'request',
  multiSigAddress: WALLET,
  request: {
    to: OWNER,
    value: '1',
    data: '0x',
    txnGas: '35000',
    signatures: '0x',
    ...(chainId != null ? { chainId } : {}),
    ...(mode != null
      ? {
          mode,
          userOpHash: HASH,
          userOpSigningHash: HASH,
          userOpJson: {
            sender: WALLET,
            nonce: '0x0',
            initCode: '0x',
            callData: '0x',
            accountGasLimits: `0x${'0'.repeat(64)}`,
            preVerificationGas: '0x0',
            gasFees: `0x${'0'.repeat(64)}`,
            paymasterAndData: '0x',
            signature: '0x'
          }
        }
      : {})
  },
  description: 'send 1 wei',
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
  txnNonce: null,
  dateCancelled: '',
  cancelledBy: ''
})

const WALLET_METHODS = ['eth_signTypedData_v4', 'personal_sign', 'eth_sign', 'eth_sendTransaction']

// Kept for the whole file: a send or a read can settle after its hook is gone.
let restoreDom: () => void
beforeAll(() => {
  restoreDom = installMiniDom()
})
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 500))
  restoreDom()
})

let chain: MockChain
let restore: () => void
let unmount: () => Promise<void> = async () => {}
// Everything asked of the wallet, the bundler and the API.
let asked: string[]

beforeEach(() => {
  ;({ chain, restore } = installMockChain())
  answer(chain, abi, 'name', () => 'Test')
  answer(chain, abi, 'version', () => '0.5.3')
  answer(chain, abi, 'threshold', () => 1)
  answer(chain, abi, 'ownerCount', () => 1)
  answer(chain, abi, 'nonce', () => 5n)
  answer(chain, abi, 'getOwners', () => [OWNER])
  answer(chain, abi, 'isOwner', () => true)
  answer(chain, abi, 'allowOnlyOwnerRequest', () => false)
  answer(chain, abi, 'timelockDelay', () => 60n)
  answer(chain, abi, 'userOpSigningHash', () => HASH)
  answer(chain, EntryPointAbi as unknown as Abi, 'getUserOpHash', () => HASH)
  asked = []
  const chainFetch = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.startsWith(BUNDLER)) asked.push('bundler')
    else if (url.startsWith('/api/')) {
      if (init?.method != null && init.method !== 'GET') asked.push(`api ${init.method}`)
      return Response.json({ content: [] })
    } else {
      const { method } = JSON.parse(String(init?.body ?? '{}'))
      if (WALLET_METHODS.includes(method)) asked.push(method)
    }
    return chainFetch(input, init)
  }) as typeof fetch
})
afterEach(async () => {
  await unmount()
  unmount = async () => {}
  restore()
})

// Each case mounts the hook for a request of `chainId` while Sepolia is the
// connected chain, and does what its button does.
const cases: [string, (chainId: number | undefined) => Promise<void>][] = [
  [
    'sign',
    async (chainId) => {
      const row = request(chainId)
      const hook = await mount(() => useSignedMultiSigRequest(WALLET, row.request, 'd', row, row.id))
      // Never ready for another chain's request, so that one is only waited out.
      if (chainId === polygon.id) await settle(500)
      else await until(() => hook.current.isReady, 'the wallet details')
      await act(async () => hook.current.signTypedData())
    }
  ],
  [
    'sign a UserOp',
    async (chainId) => {
      const row = request(chainId, 'userop')
      const hook = await mount(() =>
        useUserOpSigning({
          wallet: WALLET,
          entryPoint: ENTRY_POINT,
          args: row.request,
          description: 'd',
          existingRequest: row,
          existingRequestId: row.id,
          nonce: 0n
        })
      )
      await until(() => hook.current.userOpSigningHash != null, 'the UserOp hashes')
      await act(async () => hook.current.signMessage())
    }
  ],
  [
    'send a UserOp',
    async (chainId) => {
      const row = request(chainId, 'userop')
      const hook = await mount(() =>
        useSendUserOp({ request: row, entryPoint: ENTRY_POINT, bundlerUrl: BUNDLER, walletVersion: '0.5.3' })
      )
      // Waited for, so that none of its bundler calls reach the next case. The
      // bundler answers nothing useful, so the send ends in a failure.
      await act(async () => hook.current.send())
    }
  ],
  [
    'execute',
    async (chainId) => {
      const row = request(chainId)
      const hook = await mount(() => useExecTransaction(row.request, WALLET, row, row.id))
      await settle(300)
      await act(async () => hook.current.writeContract())
      await act(async () => void (await hook.current.writeContractAsync().catch(() => undefined)))
    }
  ],
  [
    'schedule',
    async (chainId) => {
      const row = request(chainId)
      const scheduled = {
        status: 'none',
        isStale: false,
        currentNonce: 5n,
        refetchNonce: async () => ({ data: 5n }),
        refetch: () => {}
      } as any
      const hook = await mount(() => useScheduledTransaction(WALLET, row, scheduled, true))
      await settle(300)
      await act(async () => void (await hook.current.sendSchedule()))
    }
  ],
  [
    'execute a schedule',
    async (chainId) => {
      const row = request(chainId)
      const scheduled = { status: 'scheduled', nonce: 5n, currentNonce: 6n, refetch: () => {} } as any
      const hook = await mount(() => useScheduledTransaction(WALLET, row, scheduled, true))
      await settle(300)
      await act(async () => hook.current.executeScheduled.writeContract())
    }
  ],
  [
    'cancel a schedule',
    async (chainId) => {
      const hook = await mount(() => useCancelSchedule(WALLET, HASH, chainId))
      await act(async () => void (await hook.current.queueCancellation()))
    }
  ],
  ['approve', (chainId) => write(() => useApproveHash(WALLET, HASH, chainId))],
  ['revoke an approval', (chainId) => write(() => useRevokeApproval(WALLET, HASH, chainId))],
  ['approve a UserOp', (chainId) => write(() => useApproveUserOpHash(WALLET, HASH, chainId))],
  ['revoke a UserOp approval', (chainId) => write(() => useRevokeUserOpHash(WALLET, HASH, chainId))]
]

const mount = async <T,>(useHook: () => T) => {
  const hook = await mountHook(useHook)
  unmount = hook.unmount
  return hook.result
}

const write = async (useHook: () => { writeContract: () => void }) => {
  const hook = await mount(useHook)
  await act(async () => hook.current.writeContract())
}

describe.each(cases)('%s', (_, run) => {
  it('asks nothing for a request of another chain', async () => {
    await run(polygon.id)
    await settle(300)
    expect(asked).toEqual([])
  })

  it.each([
    ['of the connected chain', sepolia.id],
    ['that records no chain', undefined]
  ])('goes ahead for a request %s', async (_, chainId) => {
    await run(chainId)
    await until(() => asked.length > 0, 'the wallet')
  })
})
