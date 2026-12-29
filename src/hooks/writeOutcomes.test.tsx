// Run with `bun test src/hooks/`. Every write here waits for a receipt: success
// is announced only for a successful receipt of the call that was sent.
import { act } from 'react'
import { encodeAbiParameters, encodeEventTopics, parseAbiParameters, toHex, type Abi, type Hex } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import {
  allText,
  answer,
  installMockChain,
  mockSonner,
  mountHook,
  OWNER,
  SENT_HASH,
  settle,
  successes,
  toasts,
  until,
  type Fate,
  type MockChain
} from '../test/mockChain'
import { SESSION_KEY_MODULE_ADDRESS, sessionKeyModuleAbi } from '../constants/abi/sessionKeyModule'

mockSonner()
const { default: useSessionKeys } = await import('./useSessionKeys')
const { default: useSpendingAllowance } = await import('./useSpendingAllowance')
const { default: useFundMultiSig } = await import('./useFundMultiSig')
const { default: useDeployFactory } = await import('./useDeployFactory')
const { FACTORY_DEPLOYMENT_PLAN, CREATE2_PROXY, OPCODE_PROBE } = await import('../utils/factoryDeploy')

const WALLET = '0x1111111111111111111111111111111111111111' as const
const KEY = '0x4444444444444444444444444444444444444444' as const
const MODULE = SESSION_KEY_MODULE_ADDRESS.toLowerCase()

let chain: MockChain
let restore: () => void
let unmount: () => Promise<void> = async () => {}

beforeEach(() => {
  ;({ chain, restore } = installMockChain())
  toasts.length = 0
})
afterEach(async () => {
  await unmount()
  unmount = async () => {}
  restore()
})

const mounted = async <T,>(useHook: () => T) => {
  const hook = await mountHook(useHook)
  unmount = hook.unmount
  return hook.result
}

const NOT_SUCCESS: Fate[] = ['reverted', 'cancelled', 'replaced', 'unreadable']

// Runs the write and waits until it has said how it ended.
const run = async (write: () => Promise<unknown>) => {
  await act(async () => {
    await write()
  })
  await settle()
}

describe('session key revoke', () => {
  let validUntil: number
  const setup = async (fate: Fate) => {
    validUntil = 4_000_000_000
    chain.fate = fate
    chain.code.set(MODULE, '0x6000')
    chain.onMined = () => (validUntil = 0)
    answer(chain, sessionKeyModuleAbi as unknown as Abi, 'sessionKey', () => ({
      validAfter: 0,
      validUntil,
      ethBudget: 0n,
      ethSpent: 0n,
      restrictSelectors: false,
      epoch: 1n
    }))
    return mounted(() => useSessionKeys(WALLET))
  }

  it.each(['success', 'speedup'] as Fate[])('%s is announced', async (fate) => {
    const hook = await setup(fate)
    await run(() => hook.current.revoke(KEY))
    expect(successes()).toEqual(['Session key revoked'])
  })

  it.each(['reverted', 'cancelled', 'replaced'] as Fate[])('%s says the key is still active', async (fate) => {
    const hook = await setup(fate)
    await run(() => hook.current.revoke(KEY))
    expect(successes()).toEqual([])
    expect(allText()).toContain('still active')
  })

  it('an unreadable receipt says the result is unknown', async () => {
    const hook = await setup('unreadable')
    await run(() => hook.current.revoke(KEY))
    expect(successes()).toEqual([])
    expect(allText()).toContain('unknown')
    expect(allText()).toContain('treat the key as still active')
  })

  it('a successful receipt with the key still on record is not announced', async () => {
    const hook = await setup('success')
    chain.onMined = () => {}
    await run(() => hook.current.revoke(KEY))
    expect(successes()).toEqual([])
    expect(allText()).toContain('still active')
  })

  it('a revert on a key already revoked does not call it active', async () => {
    const hook = await setup('reverted')
    validUntil = 0
    await run(() => hook.current.revoke(KEY))
    expect(successes()).toEqual([])
    expect(allText()).not.toContain('still active')
    expect(allText()).toContain('already')
  })
})

describe('session key module deploy', () => {
  const setup = async (fate: Fate, leavesCode = true) => {
    chain.fate = fate
    chain.onMined = () => void (leavesCode && chain.code.set(MODULE, '0x6000'))
    return mounted(() => useSessionKeys(WALLET))
  }

  it.each(['success', 'speedup'] as Fate[])('%s is announced', async (fate) => {
    const hook = await setup(fate)
    await run(() => hook.current.deployModule())
    expect(successes()).toEqual(['Session-key module deployed on this network'])
  })

  it.each(NOT_SUCCESS)('%s is not announced', async (fate) => {
    const hook = await setup(fate)
    await run(() => hook.current.deployModule())
    expect(successes()).toEqual([])
    expect(allText()).toContain(fate === 'unreadable' ? 'unknown' : 'was not deployed')
  })

  it('a successful receipt with no code is not announced', async () => {
    const hook = await setup('success', false)
    await run(() => hook.current.deployModule())
    expect(successes()).toEqual([])
    expect(allText()).toContain('unknown')
  })
})

describe('allowance transfer', () => {
  const abi = MyMultiSigExtended as Abi
  const setup = async (fate: Fate) => {
    chain.fate = fate
    answer(chain, abi, 'name', () => 'Test')
    answer(chain, abi, 'version', () => '0.5.3')
    answer(chain, abi, 'threshold', () => 1)
    answer(chain, abi, 'ownerCount', () => 1n)
    answer(chain, abi, 'nonce', () => 0n)
    answer(chain, abi, 'isOwner', () => true)
    answer(chain, abi, 'dailySpendingLimit', () => 100n)
    answer(chain, abi, 'spendingLimitRemaining', () => 100n)
    answer(chain, abi, 'allowanceNonce', () => 0n)
    const hook = await mounted(() => useSpendingAllowance(WALLET))
    await until(() => hook.current.walletVersion != null && hook.current.remaining != null, 'wallet reads')
    return hook
  }
  const send = (hook: { current: ReturnType<typeof useSpendingAllowance> }) =>
    run(() => hook.current.spend(KEY, '1', '50000'))

  it.each(['success', 'speedup'] as Fate[])('%s is announced', async (fate) => {
    const hook = await setup(fate)
    await send(hook)
    expect(successes()).toEqual(['Allowance transfer confirmed'])
    expect(hook.current.isSuccess).toBe(true)
  })

  it.each(NOT_SUCCESS)('%s is not announced', async (fate) => {
    const hook = await setup(fate)
    await send(hook)
    expect(successes()).toEqual([])
    expect(hook.current.isSuccess).toBe(false)
    expect(allText()).toContain(fate === 'unreadable' ? 'unknown' : 'Nothing was sent')
  })

  it('a mined transaction whose inner transfer failed is not announced', async () => {
    const hook = await setup('success')
    chain.logs = [txFailureLog(WALLET)]
    await send(hook)
    expect(successes()).toEqual([])
    expect(hook.current.isSuccess).toBe(false)
    expect(allText()).toContain('Nothing was sent')
  })
})

const txFailureLog = (address: Hex) => ({
  address,
  topics: encodeEventTopics({
    abi: MyMultiSigExtended as Abi,
    eventName: 'TxFailure',
    args: { sender: OWNER, to: KEY, value: 1n }
  }),
  data: encodeAbiParameters(parseAbiParameters('bytes, uint256, uint256, bytes'), ['0x', 50_000n, 0n, '0x']),
  blockNumber: '0x65',
  logIndex: '0x0',
  transactionIndex: '0x0',
  transactionHash: SENT_HASH,
  blockHash: `0x${'33'.repeat(32)}`
})

describe('funding a wallet', () => {
  const setup = async (fate: Fate) => {
    chain.fate = fate
    const hook = await mounted(() => useFundMultiSig(WALLET))
    await act(async () => void hook.current.fundNative(1n))
    await settle(400)
    return hook
  }

  it.each(['success', 'speedup'] as Fate[])('%s is final', async (fate) => {
    const hook = await setup(fate)
    expect(hook.current.isFinal).toBe(true)
  })

  it.each(NOT_SUCCESS)('%s is not final', async (fate) => {
    const hook = await setup(fate)
    expect(hook.current.isFinal).toBe(false)
    expect(allText()).toContain(fate === 'unreadable' ? 'unknown' : 'Nothing was sent')
  })
})

describe('factory deployment', () => {
  const PROXY_CODE =
    '0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3'
  const setup = async (fate: Fate) => {
    chain.fate = fate
    chain.code.set(CREATE2_PROXY.toLowerCase(), PROXY_CODE)
    // The opcode probe is init code; the mock finds it by its first four bytes.
    chain.reads.set(OPCODE_PROBE.slice(0, 10), () => toHex(42, { size: 32 }))
    // Only the factory, the last step, is missing.
    for (const step of FACTORY_DEPLOYMENT_PLAN.slice(0, -1)) chain.code.set(step.address.toLowerCase(), '0x6000')
    const factory = FACTORY_DEPLOYMENT_PLAN[FACTORY_DEPLOYMENT_PLAN.length - 1]!
    chain.onMined = () => void chain.code.set(factory.address.toLowerCase(), '0x6000')
    const names = ['myMultiSigDeployer', 'myMultiSigExtendedDeployer', 'myMultiSigAdvancedDeployer']
    const { default: factoryAbi } = await import('mymultisig-contract/abi/MyMultiSigFactory.json')
    names.forEach((name, i) => answer(chain, factoryAbi as Abi, name, () => FACTORY_DEPLOYMENT_PLAN[i]!.address))
    const hook = await mounted(() => useDeployFactory(11155111, 'Sepolia'))
    await run(() => hook.current.deploy())
    return hook
  }

  it.each(['success', 'speedup'] as Fate[])('%s is announced', async (fate) => {
    const hook = await setup(fate)
    expect(successes()).toEqual(['Factory deployed on Sepolia'])
    expect(hook.current.isDeployed).toBe(true)
  })

  it.each(NOT_SUCCESS)('%s is not announced', async (fate) => {
    const hook = await setup(fate)
    expect(successes()).toEqual([])
    expect(hook.current.isDeployed).toBe(false)
    expect(hook.current.error?.message).toContain(fate === 'unreadable' ? 'unknown' : fate === 'reverted' ? 'reverted' : 'did not run')
  })
})
