// Run with `bun test src/hooks/useSendUserOp.test.tsx`. The bundler gets the op
// the owners signed; estimates and paymaster settings only inform.
import { act } from 'react'
import { toPackedUserOperation } from 'viem/account-abstraction'

import { answerUserOpHash, userOpHashOf } from '../test/entryPointHash'
import { allText, installMockChain, mockSonner, mountHook, toasts, until, type MockChain } from '../test/mockChain'
import { changedSignedField } from '../lib/api/signedFields'
import { keepSignatureBlob } from '../lib/api/signatureAccess'
import type { MultiSigTransactionRequest, PackedUserOpJson } from '../models/MultiSigs'
import { fromRpc } from '../test/fromRpc'
import { DEFAULT_USEROP_GAS, buildPackedUserOp, userOpToJson } from '../utils/userOp'
import type { RpcUserOp } from '../utils/userOpRpc'

mockSonner()
const { default: useSendUserOp, NO_PAYMASTER_MESSAGE } = await import('./useSendUserOp')

const WALLET = '0x1111111111111111111111111111111111111111' as const
const ENTRY_POINT = '0x3333333333333333333333333333333333333333' as const
const OWNER = '0x4444444444444444444444444444444444444444' as const

const signedOp = buildPackedUserOp({ sender: WALLET, nonce: 1n, callData: '0xb61d27f6', gas: DEFAULT_USEROP_GAS })
const signedHash = userOpHashOf(signedOp, ENTRY_POINT)

// The signed limits, as a bundler would estimate them.
const enough = { callGasLimit: '200000', verificationGasLimit: '180000', preVerificationGas: '50000' }

const request = (userOpJson: PackedUserOpJson = userOpToJson(signedOp)): MultiSigTransactionRequest => ({
  id: '6f1c1d2e-0000-4000-8000-000000000001',
  multiSigAddress: WALLET,
  request: {
    to: OWNER,
    value: '1',
    data: '0x',
    txnGas: '50000',
    signatures: '0xb10b',
    mode: 'userop',
    userOpHash: signedHash,
    userOpSigningHash: `0x${'cd'.repeat(32)}`,
    userOpJson,
    userOpNonce: userOpJson.nonce
  },
  description: 'send 1 wei',
  submitter: OWNER,
  signatures: [`0x${'44'.repeat(64)}1b`],
  ownerSigners: [OWNER],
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
let estimate: Record<string, string> | Error
let sendError: string | undefined
let saveStatus: number
let sent: RpcUserOp[]
let patches: any[]
let paymasterCalls: number
let lookups: number
let estimated: RpcUserOp | undefined
// The op ran before this send, its result unsaved.
let alreadyMined: boolean
// Receipt polls answered "still pending" after the send.
let pendingPolls: number
let pollError: number | undefined
let notice: string | undefined

beforeEach(() => {
  ;({ chain, restore } = installMockChain())
  answerUserOpHash(chain, ENTRY_POINT)
  estimate = enough
  sendError = undefined
  saveStatus = 200
  sent = []
  patches = []
  paymasterCalls = 0
  lookups = 0
  estimated = undefined
  alreadyMined = false
  pendingPolls = 0
  pollError = undefined
  toasts.length = 0
  const rpcFetch = globalThis.fetch
  const json = (body: object, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String((input as { url?: string }).url ?? input)
    if (url.includes('/api/')) {
      patches.push(JSON.parse(String(init?.body)))
      return json({ message: saveStatus === 200 ? 'Data updated' : 'Database is down' }, saveStatus)
    }
    if (url.startsWith('http://mock.paymaster')) {
      paymasterCalls++
      return json({ result: { paymasterAndData: `0x${'99'.repeat(20)}`, callGasLimit: '1' } })
    }
    if (!url.startsWith('http://mock.bundler')) return rpcFetch(input as string, init)
    const { method, params } = JSON.parse(String(init?.body))
    if (method === 'eth_estimateUserOperationGas') {
      estimated = params[0]
      return estimate instanceof Error ? json({ error: { message: estimate.message } }) : json({ result: estimate })
    }
    if (method === 'eth_sendUserOperation') {
      if (sendError != null) return json({ error: { message: sendError } })
      sent.push(params[0])
      return json({ result: signedHash })
    }
    lookups++
    if (!alreadyMined) {
      if (sent.length === 0) return json({ result: null })
      if (pollError != null) return json({}, pollError)
      if (pendingPolls-- > 0) return json({ result: null })
    }
    return json({
      result: {
        userOpHash: signedHash,
        success: true,
        receipt: { transactionHash: `0x${'ab'.repeat(32)}`, blockHash: `0x${'33'.repeat(32)}`, blockNumber: '0x65' }
      }
    })
  }) as unknown as typeof fetch
})
afterEach(async () => {
  await unmount()
  unmount = async () => {}
  restore()
})

const send = async (existing = request(), paymasterUrl?: string) => {
  const hook = await mountHook(() =>
    useSendUserOp({
      request: existing,
      entryPoint: ENTRY_POINT,
      bundlerUrl: 'http://mock.bundler',
      paymasterUrl,
      walletVersion: '0.5.0'
    })
  )
  unmount = hook.unmount
  notice = hook.result.current.notice
  await act(async () => void (await hook.result.current.send()))
  return hook.result.current.state
}

// Hashed as a bundler would: packed again from the unpacked fields.
const sentHash = () => userOpHashOf(toPackedUserOperation(fromRpc(sent[0]!)), ENTRY_POINT)
const reasonOf = (state: Awaited<ReturnType<typeof send>>) => (state.status === 'failed' ? state.reason : '')

describe('sending a signed UserOp', () => {
  it('sends the signed op when the estimate differs', async () => {
    estimate = { callGasLimit: '90000', verificationGasLimit: '100000', preVerificationGas: '40000' }
    expect((await send()).status).toBe('mined')
    expect(sentHash()).toBe(signedHash)
    expect(sent[0]!.signature).not.toBe('0x')
  })

  it('does not add paymaster data after signing, and says who pays', async () => {
    expect((await send(request(), 'http://mock.paymaster')).status).toBe('mined')
    expect(sentHash()).toBe(signedHash)
    expect(paymasterCalls).toBe(0)
    expect(notice).toBe(NO_PAYMASTER_MESSAGE)
  })

  it('sends the signed op when the bundler cannot estimate', async () => {
    estimate = new Error('estimation unavailable')
    expect((await send()).status).toBe('mined')
    expect(sentHash()).toBe(signedHash)
  })

  it.each(['callGasLimit', 'verificationGasLimit', 'preVerificationGas'])(
    'sends nothing when the signed %s looks too low',
    async (field) => {
      estimate = { ...enough, [field]: '900000' }
      const reason = reasonOf(await send())
      expect(reason).toContain(field)
      expect(reason).toContain('sign again')
      expect(sent).toHaveLength(0)
      expect(patches).toHaveLength(0)
    }
  )

  it('sends nothing when the stored op is not the one that was hashed', async () => {
    const reason = reasonOf(await send(request(userOpToJson({ ...signedOp, nonce: 0n }))))
    expect(reason).toContain('sign again')
    expect(sent).toHaveLength(0)
  })

  it('rebuilds an op stored with its leading zeros dropped', async () => {
    const stored = userOpToJson(signedOp)
    const short = (word: string) => `0x${BigInt(word).toString(16)}` as const
    await send(request({ ...stored, accountGasLimits: short(stored.accountGasLimits), gasFees: short(stored.gasFees) }))
    expect(sentHash()).toBe(signedHash)
  })

  it.each([
    ['AA32 paymaster expired or not due', 'paymaster data'],
    ['AA25 invalid account nonce', 'nonce']
  ])('explains a bundler answer of %s', async (answer, word) => {
    sendError = answer
    const reason = reasonOf(await send())
    expect(reason).toContain(word)
    expect(reason).toContain('sign again')
  })

  it('estimates the op with the signatures it will be sent with', async () => {
    await send()
    expect(estimated!.signature).not.toBe('0x')
    expect(estimated).toEqual(sent[0]!)
  })

  it('keeps polling while the op is pending, then saves the result', async () => {
    pendingPolls = 1
    expect((await send()).status).toBe('mined')
    await until(() => patches.length > 0, 'the save')
    expect(patches[0]).toMatchObject({ isExecuted: true, isSuccessful: true })
  })

  it('does not call an accepted op a failed send when its receipt cannot be read', async () => {
    pollError = 502
    const state = await send()
    expect(state).toMatchObject({ status: 'unconfirmed', userOpHash: signedHash })
    expect(state.status === 'unconfirmed' && state.reason).toContain('accepted')
    expect(patches).toHaveLength(0)
  })

  it('saves the receipt of an op that already ran instead of sending it again', async () => {
    alreadyMined = true
    sendError = 'AA25 invalid account nonce'
    estimate = { ...enough, verificationGasLimit: '900000' }
    expect((await send()).status).toBe('mined')
    expect(sent).toHaveLength(0)
    await until(() => patches.length > 0, 'the save')
    expect(patches[0]).toMatchObject({ isExecuted: true, isSuccessful: true })
  })

  it('neither looks up nor records a receipt under a hash that is not the stored op’s', async () => {
    alreadyMined = true
    const existing = request()
    existing.request.userOpHash = `0x${'ee'.repeat(32)}`
    expect((await send(existing)).status).toBe('failed')
    expect(lookups).toBe(0)
    expect(sent).toHaveLength(0)
    expect(patches).toHaveLength(0)
  })

  it('warns that the op may have run when the nonce is refused and no receipt is found', async () => {
    sendError = 'AA25 invalid account nonce'
    expect(reasonOf(await send())).toContain('may already have run')
  })

  it('saves the receipt and the result, leaving what was signed alone', async () => {
    const existing = request()
    expect((await send(existing)).status).toBe('mined')
    await until(() => patches.length > 0, 'the save')
    expect(patches).toHaveLength(1)
    expect(patches[0]).toMatchObject({ isExecuted: true, isSuccessful: true })
    expect(patches[0].request.userOpReceipt.txHash).toBe(`0x${'ab'.repeat(32)}`)
    expect(changedSignedField(existing.request, keepSignatureBlob(existing, patches[0]))).toBeNull()
  })

  it('says so when the result cannot be saved', async () => {
    saveStatus = 503
    expect((await send()).status).toBe('mined')
    await until(() => allText().includes('not saved'), 'the error toast')
  })
})
