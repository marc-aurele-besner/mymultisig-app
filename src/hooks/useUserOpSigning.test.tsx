// Run with `bun test src/hooks/`. An owner signing a UserOp is told it is signed
// only once the vote is stored, and is not asked for one that cannot be.
import { act, useState } from 'react'
import type { Abi } from 'viem'
import { toPackedUserOperation } from 'viem/account-abstraction'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { EntryPointAbi } from '../constants/abi/entryPoint'
import { answerUserOpHash, userOpHashOf } from '../test/entryPointHash'
import { fromRpc } from '../test/fromRpc'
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
import { userOpFromJson } from '../utils/userOp'

mockSonner()
const { default: useUserOpSigning, OUTDATED_USEROP_MESSAGE } = await import('./useUserOpSigning')
const { default: useSendUserOp } = await import('./useSendUserOp')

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

// The hashes here are the EntryPoint's own function of the op, unlike above.
describe('the stored op and hash of a UserOp', () => {
  const hashOfStored = () => userOpHashOf(userOpFromJson(saved!.request.userOpJson!), ENTRY_POINT)

  // Signs `existing` as the page would, at an EntryPoint nonce that can move.
  const page = async (existing: MultiSigTransactionRequest) => {
    let move: (nonce: bigint) => void = () => {}
    const hook = await mountHook(() => {
      const [nonce, setNonce] = useState(1n)
      move = setNonce
      return useUserOpSigning({
        wallet: WALLET,
        entryPoint: ENTRY_POINT,
        args: existing.request,
        description: existing.description,
        existingRequest: existing,
        existingRequestId: existing.id,
        nonce
      })
    })
    unmount = hook.unmount
    await until(() => hook.result.current.userOpSigningHash != null, 'the hashes')
    return {
      hook: hook.result,
      moveNonce: async (nonce: bigint) => {
        await act(async () => move(nonce))
        await settle()
      }
    }
  }

  beforeEach(() => answerUserOpHash(chain, ENTRY_POINT))

  it('are those of the op the owner was asked to sign, if the nonce moves meanwhile', async () => {
    let answerWallet: () => void = () => {}
    const held = new Promise<void>((resolve) => (answerWallet = resolve))
    const inner = globalThis.fetch
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (/"(eth_sign|personal_sign)"/.test(String(init?.body))) await held
      return inner(input as string, init)
    }) as typeof fetch
    const { hook, moveNonce } = await page(request(OTHER, []))
    const askedFor = hook.current.userOpHash
    await act(async () => hook.current.signMessage())
    await moveNonce(2n)
    await until(() => hook.current.userOpHash != null && hook.current.userOpHash !== askedFor, 'the new hash')
    await act(async () => answerWallet())
    await until(() => saved != null, 'the save')
    expect(saved!.request.userOpHash).toBe(askedFor!)
    expect(saved!.request.userOpJson!.nonce).toBe('0x1')
    expect(saved!.request.userOpNonce).toBe('0x1')
    expect(hashOfStored()).toBe(askedFor!)
  })

  it('stay together through sign, a moved nonce, reset, sign again and send', async () => {
    const first = await page(request(OTHER, []))
    await sign(first.hook)
    await until(() => saved != null, 'the first save')
    const signedOnce = saved!
    expect(hashOfStored()).toBe(signedOnce.request.userOpHash!)
    await unmount()

    const later = await page(signedOnce)
    await later.moveNonce(2n)
    await until(() => later.hook.current.prepareError === OUTDATED_USEROP_MESSAGE, 'the reset notice')
    await unmount()

    // A reset drops the signatures and leaves the old op and hashes behind.
    saved = undefined
    const reset = await page({ ...signedOnce, signatures: [], ownerSigners: [] })
    await reset.moveNonce(2n)
    await until(() => reset.hook.current.userOp?.nonce === 2n && reset.hook.current.userOpSigningHash != null, 'op 2')
    await sign(reset.hook)
    await until(() => saved != null, 'the second save')
    const signedAgain = saved!
    expect(signedAgain.request.userOpNonce).toBe('0x2')
    expect(hashOfStored()).toBe(signedAgain.request.userOpHash!)
    await unmount()

    let sent: any
    const inner = globalThis.fetch
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (!String(input).startsWith('http://mock.bundler')) return inner(input as string, init)
      const { method, params } = JSON.parse(String(init?.body))
      if (method === 'eth_sendUserOperation') sent = params[0]
      const result =
        method === 'eth_estimateUserOperationGas'
          ? { callGasLimit: '1', verificationGasLimit: '1', preVerificationGas: '1' }
          : method === 'eth_sendUserOperation'
            ? signedAgain.request.userOpHash
            : sent == null
              ? null
              : { success: true, userOpHash: signedAgain.request.userOpHash, receipt: {} }
      return new Response(JSON.stringify({ result }))
    }) as typeof fetch
    const sender = await mountHook(() =>
      useSendUserOp({
        request: signedAgain,
        entryPoint: ENTRY_POINT,
        bundlerUrl: 'http://mock.bundler',
        walletVersion: '0.5.0'
      })
    )
    unmount = sender.unmount
    await act(async () => void (await sender.result.current.send()))
    expect(userOpHashOf(toPackedUserOperation(fromRpc(sent)), ENTRY_POINT)).toBe(signedAgain.request.userOpHash!)
  })
})
