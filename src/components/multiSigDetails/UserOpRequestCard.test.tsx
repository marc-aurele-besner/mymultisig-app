// Run with `bun test src/components/`. The card approves the operation the page
// shows: it is mounted for real over a mocked chain (see test/mockChain).
import { act, useState } from 'react'
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, keccak256, toFunctionSelector } from 'viem'
import type { Abi, AbiFunction, Hex } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { EntryPointAbi } from '../../constants/abi/entryPoint'
import { SESSION_KEY_MODULE_ADDRESS } from '../../constants/abi/sessionKeyModule'
import { encodeGrantSessionKey } from '../../utils/sessionKeys'
import { DEFAULT_USEROP_GAS, buildPackedUserOp, encodeUserOpCallData, userOpToJson } from '../../utils/userOp'
import { answer, installMockChain, mockSonner, mount, settle, until, OWNER, type MockChain } from '../../test/mockChain'
import { buttons, click } from '../../test/miniDom'
import type { MultiSigTransactionRequest } from '../../models/MultiSigs'

mockSonner()
const { default: UserOpRequestCard } = await import('./UserOpRequestCard')

const WALLET = '0x1111111111111111111111111111111111111111' as const
const ENTRY_POINT = '0x3333333333333333333333333333333333333333' as const
const TARGET = '0x4444444444444444444444444444444444444444' as const
const ELSEWHERE = '0x5555555555555555555555555555555555555555' as const
const USER_OP_HASH = `0x${'ab'.repeat(32)}` as const
const SIGNING_HASH = `0x${'cd'.repeat(32)}` as const
const STORED_OTHER = `0x${'ef'.repeat(32)}` as const

const abi = MyMultiSigExtended as unknown as Abi

type Call = { to: `0x${string}`; value: string; data: `0x${string}` }
const SHOWN: Call = { to: TARGET, value: '1', data: '0x' }

const packedOp = (call: Call, sender: `0x${string}` = WALLET) =>
  buildPackedUserOp({
    sender,
    nonce: 1n,
    callData: encodeUserOpCallData({ wallet: sender, to: call.to, value: BigInt(call.value), data: call.data }),
    gas: DEFAULT_USEROP_GAS
  })

const makeRequest = ({
  shown = SHOWN,
  stored = shown,
  sender,
  userOpJson,
  userOpHash = USER_OP_HASH,
  signingHash = SIGNING_HASH,
  signers = []
}: {
  shown?: Call
  stored?: Call
  sender?: `0x${string}`
  // null: the row holds no op.
  userOpJson?: null
  userOpHash?: `0x${string}`
  signingHash?: `0x${string}`
  signers?: `0x${string}`[]
} = {}): MultiSigTransactionRequest => ({
  id: '6f1c1d2e-0000-4000-8000-000000000001',
  multiSigAddress: WALLET,
  request: {
    ...shown,
    txnGas: '50000',
    signatures: '',
    mode: 'userop',
    userOpHash,
    userOpSigningHash: signingHash,
    bundlerUrl: 'http://bundler.invalid',
    ...(userOpJson === null ? {} : { userOpJson: userOpToJson(packedOp(stored, sender)) })
  },
  description: 'a request',
  submitter: OWNER,
  signatures: signers.map(() => '0x1234'),
  ownerSigners: signers,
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
let approvals: Record<string, string[]>
let entryPointDown: boolean

// Answers from the arguments of the call, which `answer` does not look at.
const read = (from: Abi, functionName: string, result: (data: Hex) => unknown) => {
  const item = from.find((i) => i.type === 'function' && i.name === functionName) as AbiFunction
  chain.reads.set(toFunctionSelector(item), (data) =>
    encodeFunctionResult({ abi: [item], functionName, result: result(data) as never })
  )
}
const argument = (from: Abi, data: Hex) => decodeFunctionData({ abi: from, data }).args![0] as Hex

beforeEach(() => {
  ;({ chain, restore } = installMockChain())
  approvals = {}
  entryPointDown = false
  answer(chain, abi, 'name', () => 'Test')
  answer(chain, abi, 'version', () => '0.5.3')
  answer(chain, abi, 'threshold', () => 2n)
  answer(chain, abi, 'ownerCount', () => 2n)
  answer(chain, abi, 'nonce', () => 0n)
  answer(chain, abi, 'isOwner', () => true)
  answer(chain, abi, 'getOwners', () => [OWNER, ELSEWHERE])
  answer(chain, abi, 'advancedFeaturesEnabled', () => 0n)
  answer(chain, abi, 'ENTRY_POINT', () => ENTRY_POINT)
  answer(chain, EntryPointAbi as unknown as Abi, 'getNonce', () => 1n)
  // Only the op exactly as it was built hashes to USER_OP_HASH.
  const built = [SHOWN, grantCall].map((call) =>
    encodeFunctionData({ abi: EntryPointAbi, functionName: 'getUserOpHash', args: [packedOp(call)] })
  )
  read(EntryPointAbi as unknown as Abi, 'getUserOpHash', (data) => {
    if (entryPointDown) throw new Error('no code at the EntryPoint')
    return built.includes(data) ? USER_OP_HASH : keccak256(data)
  })
  read(abi, 'userOpSigningHash', (data) => {
    const hash = argument(abi, data)
    return hash === USER_OP_HASH ? SIGNING_HASH : keccak256(hash)
  })
  read(abi, 'getApprovedOwners', (data) => approvals[argument(abi, data)] ?? [])
})
afterEach(async () => {
  await unmount()
  unmount = async () => {}
  restore()
})

const grantData = encodeGrantSessionKey({
  key: ELSEWHERE,
  validAfter: 0,
  validUntil: 4_000_000_000,
  ethBudgetWei: '0',
  targets: [TARGET],
  selectors: ['0xa9059cbb']
})
const grantCall: Call = { to: SESSION_KEY_MODULE_ADDRESS, value: '0', data: grantData }

const open = async (request: MultiSigTransactionRequest) => {
  const page = await mount(() => (
    <UserOpRequestCard request={request} threshold={2} onDelete={() => {}} onReset={() => {}} />
  ))
  unmount = page.unmount
  await settle(300)
  const root = page.container
  return {
    root,
    text: () => root.textContent as string,
    has: (label: string) => buttons(root).some((b) => b.textContent === label),
    // Read-only textareas hold their text as a property, not as content.
    areas: () => JSON.stringify(textareas(root))
  }
}

const textareas = (node: any): string[] => {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'))
  const own = node.nodeName === 'TEXTAREA' && key ? [String(node[key].defaultValue ?? node[key].value)] : []
  return [...own, ...node.childNodes.flatMap(textareas)]
}

// What the DOM holds, which is what the page shows.
const shownValues = (node: any): string[] => [
  ...(node.nodeName === 'TEXTAREA' ? [String(node.value)] : []),
  ...node.childNodes.flatMap(shownValues)
]

const APPROVE = 'Approve UserOp on-chain'
const REVOKE = 'Revoke my UserOp approval'
const SEND = 'Send to bundler'

const sentCall = () => decodeFunctionData({ abi, data: chain.sent[0]!.data })

const expectNothingToApproveOrSend = (page: Awaited<ReturnType<typeof open>>) => {
  expect(page.has(APPROVE)).toBe(false)
  expect(page.has(SEND)).toBe(false)
  expect(page.has('Reset')).toBe(true)
  expect(page.has('Cancel request')).toBe(true)
  expect(page.has('Delete')).toBe(true)
}

describe('a UserOp request whose op is the call shown', () => {
  it('approves the signing hash derived on chain from the stored op', async () => {
    const page = await open(makeRequest())
    await until(() => click(page.root, APPROVE), 'the approve button')
    await until(() => chain.sent.length === 1, 'the transaction')
    expect(sentCall()).toMatchObject({ functionName: 'approveHash', args: [SIGNING_HASH] })
  })

  it('counts signatures and approvals, and offers to send', async () => {
    approvals[SIGNING_HASH] = [ELSEWHERE]
    const page = await open(makeRequest({ signers: [OWNER] }))
    expect(page.text()).toContain('2 / 2')
    expect(page.has(SEND)).toBe(true)
  })

  it('claims the session-key grant it runs', async () => {
    const page = await open(makeRequest({ shown: grantCall }))
    expect(page.text()).toContain('Session-key grant')
    expect(page.has(APPROVE)).toBe(true)
  })
})

describe('a UserOp request whose op is not the call shown', () => {
  it('offers no approval and no send for a stored hash of something else', async () => {
    approvals[STORED_OTHER] = [ELSEWHERE]
    const page = await open(makeRequest({ signingHash: STORED_OTHER, signers: [OWNER, ELSEWHERE] }))
    expectNothingToApproveOrSend(page)
    expect(page.has('Sign UserOp')).toBe(false)
    expect(page.text()).toContain('differs')
    expect(page.text()).not.toContain('2 / 2')
  })

  it('offers no approval and no send for a stored UserOp hash of something else', async () => {
    approvals[SIGNING_HASH] = [ELSEWHERE]
    const page = await open(makeRequest({ userOpHash: STORED_OTHER, signers: [OWNER] }))
    expectNothingToApproveOrSend(page)
    expect(page.has('Sign UserOp')).toBe(false)
    expect(page.text()).toContain('stored UserOp hash differs')
    expect(page.text()).toContain(STORED_OTHER)
    expect(page.text()).not.toContain('Stored signing hash')
    expect(page.text()).not.toContain('2 / 2')
  })

  it.each([
    ['there is no userOpJson', { userOpJson: null }],
    ['the sender is another account', { sender: ELSEWHERE }],
    ['the target differs', { stored: { ...SHOWN, to: ELSEWHERE } }],
    ['the value differs', { stored: { ...SHOWN, value: '2' } }],
    ['the data differs', { stored: { ...SHOWN, data: '0x1234' as const } }]
  ])('offers no approval and no send when %s', async (_, change) => {
    approvals[SIGNING_HASH] = [ELSEWHERE]
    const page = await open(makeRequest({ ...change, signers: [OWNER] }))
    expectNothingToApproveOrSend(page)
    expect(page.text()).not.toContain('2 / 2')
  })

  it('shows the calldata the stored op would run', async () => {
    const stored = { ...SHOWN, to: ELSEWHERE }
    const page = await open(makeRequest({ stored }))
    expect(page.areas()).toContain(packedOp(stored).callData)
  })

  it.each([
    ['the sender is another account', { sender: ELSEWHERE }],
    ['the stored hash differs', { signingHash: STORED_OTHER }],
    ['the stored UserOp hash differs', { userOpHash: STORED_OTHER }],
    ['there is no userOpJson', { userOpJson: null }]
  ])('claims no grant when %s, and shows raw calldata', async (_, change) => {
    const page = await open(makeRequest({ shown: grantCall, ...change }))
    expect(page.text()).not.toContain('Session-key grant')
    expect(page.areas()).toContain(grantData)
  })
})

describe('when the request changes while the card is mounted', () => {
  it('shows the data of the new one', async () => {
    let change: (request: MultiSigTransactionRequest) => void = () => {}
    const Card = () => {
      const [request, setRequest] = useState(() => makeRequest({ shown: { ...SHOWN, data: '0x1234' } }))
      change = setRequest
      return <UserOpRequestCard request={request} threshold={2} onDelete={() => {}} onReset={() => {}} />
    }
    const page = await mount(() => <Card />)
    unmount = page.unmount
    await settle(300)
    expect(shownValues(page.container)).toContain('0x1234')

    await act(async () => change(makeRequest({ shown: { ...SHOWN, data: '0x5678' } })))
    await settle(300)
    expect(shownValues(page.container)).toContain('0x5678')
    expect(shownValues(page.container)).not.toContain('0x1234')
  })
})

describe('while the hash cannot be derived', () => {
  it('offers no approval, counts nothing and says why', async () => {
    entryPointDown = true
    approvals[SIGNING_HASH] = [ELSEWHERE]
    const page = await open(makeRequest({ signers: [OWNER] }))
    expectNothingToApproveOrSend(page)
    expect(page.text()).toContain('Could not read')
    expect(page.text()).not.toContain('2 / 2')
  })
})

describe('an approval already given', () => {
  it.each([
    ['for the derived hash', SIGNING_HASH, {}],
    ['for a stored hash that differs', STORED_OTHER, { signingHash: STORED_OTHER }],
    ['while the stored UserOp hash differs', SIGNING_HASH, { userOpHash: STORED_OTHER }],
    ['while the hash cannot be derived', SIGNING_HASH, { userOpJson: null }]
  ])('can be withdrawn %s', async (_, hash, change) => {
    approvals[hash] = [OWNER]
    const page = await open(makeRequest(change))
    await until(() => click(page.root, REVOKE), 'the revoke button')
    await until(() => chain.sent.length === 1, 'the transaction')
    expect(sentCall()).toMatchObject({ functionName: 'revokeApproval', args: [hash] })
  })
})
