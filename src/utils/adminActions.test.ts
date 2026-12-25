import { decodeFunctionData, encodeFunctionData, Abi } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import {
  ADMIN_ACTIONS,
  ALLOWLIST_LOCKOUT_MESSAGE,
  AdminActionContext,
  buildAdminRequest,
  decodeSelfCall,
  validateAdminAction
} from './adminActions'
import { SESSION_KEY_MODULE_ADDRESS } from '../constants/abi/sessionKeyModule'
import { KNOWN_MODULES } from '../constants/knownModules'
import networks from '../constants/networks'
import { UNKNOWN_MODULE_MESSAGE, enabledModules, isKnownModule, keepModuleAck, moduleAckToken } from './moduleSafety'

const abi = MyMultiSigExtended as Abi
const WALLET = '0x1111111111111111111111111111111111111111'
const BOB = '0x2222222222222222222222222222222222222222'

const action = (id: string) => {
  const found = ADMIN_ACTIONS.find((a) => a.id === id)
  if (!found) throw new Error(`missing action ${id}`)
  return found
}
const setAllowedTarget = action('setAllowedTarget')
const disableAllowlist = action('disableAllowlist')
const addOwner = action('addOwner')

const ctx = (over: Partial<AdminActionContext> = {}): AdminActionContext => ({
  threshold: 1,
  ownerCount: 2,
  walletAddress: WALLET,
  allowlistEnabled: false,
  selfAllowed: false,
  ...over
})

describe('setAllowedTarget lockout protection', () => {
  it('bundles allowing the wallet itself with the first allowed target', () => {
    const values = { target: BOB, allowed: 'true' }
    expect(validateAdminAction(setAllowedTarget, values, ctx())).toBeNull()

    const request = buildAdminRequest(setAllowedTarget, values, ctx())
    const decoded = decodeFunctionData({ abi, data: request.data })
    expect(decoded.functionName).toBe('multiRequestStrict')
    const [to, value, data] = decoded.args as [string[], bigint[], `0x${string}`[], bigint[]]
    expect(to.map((a) => a.toLowerCase())).toEqual([WALLET, WALLET])
    expect(value).toEqual([0n, 0n])

    // The wallet must be allowed before (or with) the other target.
    const inner = data.map((d) => decodeFunctionData({ abi, data: d }))
    expect(inner[0].functionName).toBe('setAllowedTarget')
    expect((inner[0].args?.[0] as string).toLowerCase()).toBe(WALLET)
    expect(inner[0].args?.[1]).toBe(true)
    expect((inner[1].args?.[0] as string).toLowerCase()).toBe(BOB)
    expect(inner[1].args?.[1]).toBe(true)
    expect(request.txnGas).toBeDefined()
  })

  it('sends a plain call once the wallet is already on its allowlist', () => {
    const request = buildAdminRequest(
      setAllowedTarget,
      { target: BOB, allowed: 'true' },
      ctx({ allowlistEnabled: true, selfAllowed: true })
    )
    expect(decodeFunctionData({ abi, data: request.data }).functionName).toBe('setAllowedTarget')
  })

  it('sends a plain call when allowing the wallet itself', () => {
    const request = buildAdminRequest(setAllowedTarget, { target: WALLET, allowed: 'true' }, ctx())
    expect(decodeFunctionData({ abi, data: request.data }).functionName).toBe('setAllowedTarget')
  })

  it('refuses to remove the wallet from its own active allowlist', () => {
    expect(
      validateAdminAction(
        setAllowedTarget,
        { target: WALLET, allowed: 'false' },
        ctx({ allowlistEnabled: true, selfAllowed: true })
      )
    ).toMatch(/lock it out/)
  })

  it('waits for the allowlist state before allowing a target', () => {
    expect(
      validateAdminAction(setAllowedTarget, { target: BOB, allowed: 'true' }, ctx({ selfAllowed: undefined }))
    ).not.toBeNull()
  })

  it('blocks every admin action on a wallet that is already locked out', () => {
    const locked = ctx({ allowlistEnabled: true, selfAllowed: false })
    expect(validateAdminAction(disableAllowlist, {}, locked)).toBe(ALLOWLIST_LOCKOUT_MESSAGE)
    expect(validateAdminAction(addOwner, { owner: BOB }, locked)).toBe(ALLOWLIST_LOCKOUT_MESSAGE)
    expect(validateAdminAction(addOwner, { owner: BOB }, ctx())).toBeNull()
  })
})

describe('owner changes across the prevOwner cutoff', () => {
  const CAROL = '0x3333333333333333333333333333333333333333'
  const owners = [WALLET, BOB, CAROL]
  const removeOwner = action('removeOwner')
  const replaceOwner = action('replaceOwner')
  const data = (version: string, id = removeOwner) =>
    buildAdminRequest(id, { owner: BOB, oldOwner: BOB, newOwner: WALLET }, ctx({ walletVersion: version, owners }))
      .data

  it('keeps the published calldata before 0.5.3', () => {
    expect(data('0.5.2')).toBe(encodeFunctionData({ abi, functionName: 'removeOwner', args: [BOB] }))
    expect(data('0.5.2', replaceOwner)).toBe(
      encodeFunctionData({ abi, functionName: 'replaceOwner', args: [BOB, WALLET] })
    )
  })

  it('passes the previous owner from 0.5.3 and hides it when decoding', () => {
    const built = data('0.5.3')
    expect(built.slice(0, 10)).toBe('0xfbe5ce0a')
    expect(built.toLowerCase()).toContain(WALLET.slice(2))
    expect(decodeSelfCall(built)?.args).toEqual([BOB])
    expect(decodeSelfCall(data('0.5.2'))?.args).toEqual([BOB])
  })

  it('waits for the version and owners, and refuses a stranger', () => {
    const values = { owner: BOB }
    const base = { threshold: 1, ownerCount: 3 }
    expect(validateAdminAction(removeOwner, values, ctx(base))).toMatch(/version/)
    expect(validateAdminAction(removeOwner, values, ctx({ ...base, walletVersion: '0.5.3' }))).toMatch(/owners/)
    expect(
      validateAdminAction(removeOwner, values, ctx({ ...base, walletVersion: '0.5.3', owners: [WALLET, CAROL] }))
    ).toMatch(/not an owner/)
  })
})

describe('enableModule known module list', () => {
  const enableModule = action('enableModule')
  const CHAIN = 11155111
  const UNLISTED_CHAIN = 31337
  const UNKNOWN = '0x3333333333333333333333333333333333333333'
  const check = (module: string, over: Partial<AdminActionContext> = {}) =>
    validateAdminAction(enableModule, { module }, ctx({ chainId: CHAIN, ...over }))
  const ackFor = (module: string) => moduleAckToken(CHAIN, WALLET, [module])

  it('passes a known address without the override', () => {
    expect(check(SESSION_KEY_MODULE_ADDRESS)).toBeNull()
    expect(check(SESSION_KEY_MODULE_ADDRESS.toLowerCase())).toBeNull()
  })

  it('lists the session-key module on every network the app supports', () => {
    for (const chain of networks) expect(isKnownModule(chain.id, SESSION_KEY_MODULE_ADDRESS)).toBe(true)
    expect(Object.keys(KNOWN_MODULES)).toHaveLength(networks.length)
  })

  it('refuses an unknown address without the override and passes it with it', () => {
    expect(check(UNKNOWN)).toBe(UNKNOWN_MODULE_MESSAGE)
    expect(check(UNKNOWN, { moduleAck: ackFor(UNKNOWN) })).toBeNull()
  })

  it('clears the override when the address changes', () => {
    const other = '0x4444444444444444444444444444444444444444'
    expect(check(other, { moduleAck: ackFor(UNKNOWN) })).toBe(UNKNOWN_MODULE_MESSAGE)
    const cleared = keepModuleAck(ackFor(UNKNOWN), ackFor(other))
    expect(cleared).toBe('')
    // Going back to the first address asks again.
    expect(check(UNKNOWN, { moduleAck: keepModuleAck(cleared, ackFor(UNKNOWN)) })).toBe(UNKNOWN_MODULE_MESSAGE)
  })

  it('treats the same address on another chain as unknown', () => {
    expect(isKnownModule(UNLISTED_CHAIN, SESSION_KEY_MODULE_ADDRESS)).toBe(false)
    expect(check(SESSION_KEY_MODULE_ADDRESS, { chainId: UNLISTED_CHAIN })).toBe(UNKNOWN_MODULE_MESSAGE)
    expect(check(SESSION_KEY_MODULE_ADDRESS, { chainId: undefined })).toBe(UNKNOWN_MODULE_MESSAGE)
    // An override given on one chain does not carry over.
    expect(check(UNKNOWN, { chainId: UNLISTED_CHAIN, moduleAck: ackFor(UNKNOWN) })).toBe(UNKNOWN_MODULE_MESSAGE)
  })

  it('refuses the zero address even with the override', () => {
    const zero = '0x0000000000000000000000000000000000000000'
    expect(check(zero, { moduleAck: ackFor(zero) })).toMatch(/zero address/)
  })

  it('finds enableModule in calldata written with uppercase hex digits', () => {
    const upper = (data: string) => `0x${data.slice(2).toUpperCase()}`
    const enable = encodeFunctionData({ abi, functionName: 'enableModule', args: [UNKNOWN] })
    const batches = (['multiRequest', 'multiRequestStrict'] as const).map((functionName) =>
      encodeFunctionData({ abi, functionName, args: [[WALLET], [0n], [enable], [75000n]] })
    )

    for (const data of [enable, ...batches]) {
      expect(enabledModules([{ to: WALLET, data: upper(data) }], WALLET)).toEqual([UNKNOWN])
    }
  })

  it('finds enableModule in self-calls, including nested batches', () => {
    const enable = (module: string) =>
      encodeFunctionData({ abi, functionName: 'enableModule', args: [module] })
    const batch = (functionName: 'multiRequest' | 'multiRequestStrict', to: string, data: `0x${string}`) =>
      encodeFunctionData({ abi, functionName, args: [[to], [0n], [data], [75000n]] })

    expect(enabledModules([{ to: WALLET, data: enable(UNKNOWN) }], WALLET)).toEqual([UNKNOWN])
    const nested = batch('multiRequest', WALLET, batch('multiRequestStrict', WALLET, enable(UNKNOWN)))
    expect(enabledModules([{ to: WALLET, data: nested }], WALLET)).toEqual([UNKNOWN])
    expect(enabledModules([{ to: BOB, data: enable(UNKNOWN) }], WALLET)).toEqual([])
    expect(enabledModules([{ to: WALLET, data: '0x' }], WALLET)).toEqual([])
  })
})
