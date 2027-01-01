import { encodeFunctionData, type Abi } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { SESSION_KEY_MODULE_ADDRESS } from '../constants/abi/sessionKeyModule'
import { decodeSessionKeyGrant, encodeGrantSessionKey, grantBreadth, grantRejections } from './sessionKeys'
import { batchStepsDiffer, batchStepsNotice, decodeBatchSessionKeyGrants } from './batchSessionKeyGrant'
import { encodeUserOpCallData } from './userOp'
import { decodeUserOpSessionKeyGrant } from './userOpSessionKeyGrant'

const WALLET = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'
const TARGET = '0x3333333333333333333333333333333333333333'
const KEY = '0x4444444444444444444444444444444444444444'
const NOW = 1_800_000_000

const data = encodeGrantSessionKey({
  key: KEY,
  validAfter: 0,
  validUntil: NOW + 3600,
  ethBudgetWei: '1000',
  targets: [TARGET],
  selectors: ['0xa9059cbb']
})
const call = { to: SESSION_KEY_MODULE_ADDRESS as string, data: data as string }

describe('decodeSessionKeyGrant', () => {
  it('decodes a grant to the module', () => {
    expect(decodeSessionKeyGrant(call)).toEqual({
      key: KEY,
      validAfter: 0,
      validUntil: NOW + 3600,
      ethBudget: 1000n,
      targets: [TARGET],
      selectors: ['0xa9059cbb']
    })
    expect(decodeSessionKeyGrant({ to: call.to.toLowerCase(), data: call.data })).not.toBeNull()
  })

  it('claims nothing for another target with the same selector', () => {
    expect(decodeSessionKeyGrant({ ...call, to: OTHER })).toBeNull()
    // The superseded module deployment.
    expect(decodeSessionKeyGrant({ ...call, to: '0xB0983D6b5585AB735D4d46c6E1b3F2Ae8633ca85' })).toBeNull()
  })

  it('claims nothing for malformed calldata', () => {
    for (const bad of [
      '0x',
      data.slice(0, 10),
      data.slice(0, -64),
      `${data}00`,
      // Dirty padding above the key address.
      `${data.slice(0, 10)}f${data.slice(11)}`,
      '0xdeadbeef',
      'not hex'
    ]) {
      expect(decodeSessionKeyGrant({ ...call, data: bad })).toBeNull()
    }
  })

  it('claims nothing for a DELEGATECALL', () => {
    expect(decodeSessionKeyGrant({ ...call, operation: '1' })).toBeNull()
  })
})

describe('decodeUserOpSessionKeyGrant', () => {
  const request = { to: SESSION_KEY_MODULE_ADDRESS, data, value: '0', txnGas: '1', signatures: '' }
  const json = (to: `0x${string}`) =>
    ({ callData: encodeUserOpCallData({ wallet: WALLET, to, value: 0n, data }) }) as never

  it('requires the stored UserOp to make the same call', () => {
    const same = { ...request, userOpJson: json(SESSION_KEY_MODULE_ADDRESS) }
    expect(decodeUserOpSessionKeyGrant({ multiSigAddress: WALLET, request: same })).not.toBeNull()
    const differs = { ...request, userOpJson: json(OTHER) }
    expect(decodeUserOpSessionKeyGrant({ multiSigAddress: WALLET, request: differs })).toBeNull()
  })
})

describe('decodeBatchSessionKeyGrants', () => {
  const grantModule = SESSION_KEY_MODULE_ADDRESS
  const steps = [OTHER, grantModule].map((to) => ({ to: to as `0x${string}`, value: '0', data, txnGas: '1' }))
  const encode = (functionName: string, gas: bigint[] = [1n, 1n]) =>
    encodeFunctionData({
      abi: MyMultiSigExtended as Abi,
      functionName,
      args: [steps.map((s) => s.to), [0n, 0n], steps.map((s) => s.data), gas]
    })
  const request = { to: WALLET, value: '0', data: encode('multiRequest'), txnGas: '1', signatures: '' }
  const decode = (changes: object) =>
    decodeBatchSessionKeyGrants({ multiSigAddress: WALLET, request: { ...request, ...changes } as never })

  it('decodes only the steps that call the module', () => {
    for (const functionName of ['multiRequest', 'multiRequestStrict']) {
      const found = decode({ data: encode(functionName), batchSteps: steps })
      expect(found.map((g) => [g.index, g.grant.key])).toEqual([[1, KEY]])
    }
  })

  it('says when the stored steps are not the signed ones', () => {
    const differ = (changes: object) =>
      batchStepsDiffer({ multiSigAddress: WALLET, request: { ...request, ...changes } as never })

    expect(differ({ batchSteps: steps })).toBe(false)
    expect(differ({ batchSteps: undefined })).toBe(false)
    // Older rows may hold an amount as a number.
    expect(differ({ batchSteps: steps.map((s) => ({ ...s, value: 0, txnGas: 1 })) })).toBe(false)
    // Amounts are stored as typed.
    expect(differ({ batchSteps: steps.map((s) => ({ ...s, value: '00', txnGas: '01' })) })).toBe(false)
    for (const txnGas of ['0x1', '1.0', ' 1', '', '02']) {
      expect(differ({ batchSteps: [steps[0], { ...steps[1], txnGas }] })).toBe(true)
    }
    // A stored step may leave the gas limit out.
    expect(differ({ batchSteps: steps.map(({ txnGas, ...rest }) => rest) })).toBe(false)
    expect(differ({ batchSteps: [steps[0], { ...steps[1], txnGas: null }] })).toBe(false)
    for (const field of ['to', 'value', 'data']) {
      expect(differ({ batchSteps: [steps[0], { ...steps[1], [field]: undefined }] })).toBe(true)
    }
    for (const batchSteps of [[steps[1]], [steps[0], null], {}, 'not a list']) {
      expect(differ({ batchSteps })).toBe(true)
    }
    expect(differ({ to: undefined, batchSteps: steps })).toBe(true)
  })

  it('says that a batch call it cannot read is not readable, whatever is stored', () => {
    const notice = (changes: object) =>
      batchStepsNotice({ multiSigAddress: WALLET, request: { ...request, ...changes } as never })

    const unreadable = [`${request.data}00`, `${encode('multiRequestStrict')}00`, encode('multiRequest', [1n])]
    for (const bad of [...unreadable, request.data.slice(0, 10)]) {
      for (const batchSteps of [undefined, [], steps]) {
        expect(notice({ data: bad, batchSteps })).toContain('cannot be read as a batch')
      }
    }
    // Not a batch call of the wallet at all.
    for (const changes of [{ data: '0x' }, { data: '0xdeadbeef' }, { data: undefined }, { to: OTHER }]) {
      for (const batchSteps of [undefined, []]) {
        expect(notice({ data: `${request.data}00`, ...changes, batchSteps })).toBeNull()
      }
    }
    expect(notice({ data: `${request.data}00`, operation: '1' })).toBeNull()
    expect(notice({})).toBeNull()
  })

  it('claims nothing unless the wallet CALLs a well-formed batch on itself', () => {
    expect(decode({ to: OTHER, batchSteps: steps })).toEqual([])
    expect(decode({ to: undefined, batchSteps: steps })).toEqual([])
    expect(decode({ operation: '1' })).toEqual([])
    expect(decode({ data: `${request.data}00` })).toEqual([])
    expect(decode({ data: encode('multiRequest', [1n]) })).toEqual([])
    // Stored steps alone claim nothing.
    expect(decode({ data: '0x', batchSteps: steps })).toEqual([])
  })
})

describe('grant warnings', () => {
  const grant = decodeSessionKeyGrant(call)!
  const wallet = { wallet: WALLET, value: '0' }

  it('accepts a live, narrow grant', () => {
    expect(grantRejections(grant, wallet, NOW)).toEqual([])
  })

  it('flags an expired window', () => {
    expect(grantRejections(grant, wallet, NOW + 3600)).toHaveLength(1)
  })

  it('flags what makes a grant wide', () => {
    expect(grantBreadth(grant, NOW, 10_000n)).toHaveLength(1) // transfer is allowed
    const wide = { ...grant, selectors: [], validUntil: NOW + 90 * 86400, targets: Array(6).fill(TARGET) }
    expect(grantBreadth(wide, NOW, 1000n)).toHaveLength(4)
  })
})
