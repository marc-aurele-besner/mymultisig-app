// Run with `bun test src/hooks/`. An owner signing a UserOp is told it is signed
// only once the vote is stored, and is not asked for one that cannot be.
import { act } from 'react'
import type { Abi } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { EntryPointAbi } from '../constants/abi/entryPoint'
import {
  allText,
  answer,
  installMockChain,
  mockSonner,
  mountHook,
  settle,
  successes,
  toasts,
  until,
  type MockChain
} from '../test/mockChain'
import type { MultiSigTransactionRequest } from '../models/MultiSigs'

mockSonner()
const { default: useUserOpSigning, OUTDATED_USEROP_MESSAGE } = await import('./useUserOpSigning')

const WALLET = '0x1111111111111111111111111111111111111111' as const
const ENTRY_POINT = '0x3333333333333333333333333333333333333333' as const
const FIRST_OWNER = '0x4444444444444444444444444444444444444444' as const
const HASH = `0x${'ab'.repeat(32)}` as const
const SIGNING_HASH = `0x${'cd'.repeat(32)}` as const
const OTHER = `0x${'ef'.repeat(32)}` as const

const request = (userOpHash: `0x${string}`, signatures = ['0x1234']): MultiSigTransactionRequest => ({
  id: '6f1c1d2e-0000-4000-8000-000000000001',
  multiSigAddress: WALLET,
  request: {
    to: FIRST_OWNER,
    value: '1',
    data: '0x',
    txnGas: '50000',
    signatures: '',
    mode: 'userop',
    userOpHash,
    userOpSigningHash: SIGNING_HASH
  },
  description: 'send 1 wei',
  submitter: FIRST_OWNER,
  signatures,
  ownerSigners: signatures.length > 0 ? [FIRST_OWNER] : [],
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

let chain: MockChain
let restore: () => void
let unmount: () => Promise<void> = async () => {}
// The status and message the API answers a save with.
let api = { status: 200, message: 'Data updated' }
let saves = 0
let saved: MultiSigTransactionRequest | undefined

beforeEach(() => {
  ;({ chain, restore } = installMockChain())
  answer(chain, EntryPointAbi as unknown as Abi, 'getUserOpHash', () => HASH)
  answer(chain, MyMultiSigExtended as unknown as Abi, 'userOpSigningHash', () => SIGNING_HASH)
  const rpcFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (!String(input).includes('/api/')) return rpcFetch(input as string, init)
    saves++
    saved = JSON.parse(String(init?.body))
    return new Response(JSON.stringify({ message: api.message }), {
      status: api.status,
      headers: { 'content-type': 'application/json' }
    })
  }) as unknown as typeof fetch
  api = { status: 200, message: 'Data updated' }
  saves = 0
  saved = undefined
  toasts.length = 0
})
afterEach(async () => {
  await unmount()
  unmount = async () => {}
  restore()
})

const signing = async (existing: MultiSigTransactionRequest) => {
  const hook = await mountHook(() =>
    useUserOpSigning({
      wallet: WALLET,
      entryPoint: ENTRY_POINT,
      args: existing.request,
      description: existing.description,
      existingRequest: existing,
      existingRequestId: existing.id,
      nonce: 1n
    })
  )
  unmount = hook.unmount
  await until(() => hook.result.current.userOpSigningHash != null, 'the hashes')
  return hook.result
}

const sign = async (hook: Awaited<ReturnType<typeof signing>>) => {
  await act(async () => hook.current.signMessage())
  await settle()
}

describe('adding a signature to a UserOp', () => {
  it('asks for a reset when the signed hash is not the one computed now', async () => {
    const hook = await signing(request(OTHER))
    expect(hook.current.isPrepareError).toBe(true)
    expect(hook.current.prepareError).toBe(OUTDATED_USEROP_MESSAGE)
    await sign(hook)
    expect(saves).toBe(0)
    expect(successes()).toEqual([])
  })

  it.each([
    ['the hashes still match', request(HASH.toUpperCase().replace('0X', '0x') as `0x${string}`)],
    ['the request has no signature yet', request(OTHER, [])]
  ])('saves it when %s', async (_, existing) => {
    const hook = await signing(existing)
    expect(hook.current.isPrepareError).toBe(false)
    await sign(hook)
    await until(() => successes().length > 0, 'the success toast')
    expect(saves).toBe(1)
  })

  // As first signed, at an EntryPoint nonce that has since moved from 0 to 1.
  const oldOp = {
    sender: WALLET,
    nonce: '0x0',
    initCode: '0x',
    callData: '0x',
    accountGasLimits: '0x1',
    preVerificationGas: '0x1',
    gasFees: '0x1',
    paymasterAndData: '0x',
    signature: '0x'
  } as const
  const withOldOp = (userOpHash: `0x${string}`, signatures?: string[]) => {
    const existing = request(userOpHash, signatures)
    existing.request.userOpJson = { ...oldOp }
    existing.request.userOpNonce = oldOp.nonce
    return existing
  }

  it('stores the op it hashed when a reset left an older one behind', async () => {
    const hook = await signing(withOldOp(OTHER, []))
    await sign(hook)
    await until(() => saved != null, 'the save')
    expect(saved!.request.userOpHash).toBe(HASH)
    expect(saved!.request.userOpJson!.nonce).toBe('0x1')
    expect(saved!.request.userOpNonce).toBe('0x1')
    expect(saved!.request.userOpJson!.callData).toBe(hook.current.userOp!.callData)
  })

  it('keeps the stored op when the request already holds a signature', async () => {
    const hook = await signing(withOldOp(HASH))
    await sign(hook)
    await until(() => saved != null, 'the save')
    expect(saved!.request.userOpJson).toEqual(oldOp)
    expect(saved!.request.userOpNonce).toBe(oldOp.nonce)
  })

  it('says so, and lets the owner try again, when it is not saved', async () => {
    api = { status: 409, message: 'Reset the request first' }
    const hook = await signing(request(HASH))
    await sign(hook)
    await until(() => allText().includes('not saved'), 'the error toast')
    expect(allText()).toContain('Reset the request first')
    expect(successes()).toEqual([])
    expect(hook.current.isSuccess).toBe(false)
  })
})
