import { decodeFunctionData, encodeFunctionData, getAddress, toFunctionSelector, type Abi } from 'viem'
import { describe, expect, it } from 'vitest'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { describeCall } from '../src/decode'
import {
  checkOwnerCalls,
  findPrevOwner,
  INVALID_PREV_OWNER_SELECTOR,
  OWNER_SENTINEL,
  PrevOwnerCallsAbi,
  resolveOwnerCalls,
  STALE_OWNERS_MESSAGE,
  takeOverOwnershipArgs,
  withOwnerCalls
} from '../src/protocol/owners'

const addr = (n: number) => getAddress(`0x${String(n).repeat(40)}`)
const WALLET = addr(9)
const [A, B, C, D] = [addr(1), addr(2), addr(3), addr(4)]
// getOwners() order: A heads the list.
const OWNERS = [A, B, C]

const legacyAbi = withOwnerCalls(MyMultiSigExtended as Abi, 'owner')
const batchAbi = MyMultiSigExtended as Abi

const remove = (owner: string) => encodeFunctionData({ abi: legacyAbi, functionName: 'removeOwner', args: [owner] })
const replace = (oldOwner: string, newOwner: string) =>
  encodeFunctionData({ abi: legacyAbi, functionName: 'replaceOwner', args: [oldOwner, newOwner] })
const newRemove = (prev: `0x${string}`, owner: `0x${string}`) =>
  encodeFunctionData({ abi: PrevOwnerCallsAbi, functionName: 'removeOwner', args: [prev, owner] })
const batch = (datas: `0x${string}`[], functionName = 'multiRequestStrict') =>
  encodeFunctionData({
    abi: batchAbi,
    functionName,
    args: [datas.map(() => WALLET), datas.map(() => 0n), datas, datas.map(() => 60000n)]
  })

const resolve = (data: `0x${string}`, version = '0.5.3', owners = OWNERS) =>
  resolveOwnerCalls({ version, wallet: WALLET, owners, calls: [{ to: WALLET, data }] })[0]
const check = (data: `0x${string}`, owners = OWNERS, version = '0.5.3') =>
  checkOwnerCalls({ version, wallet: WALLET, owners, call: { to: WALLET, data } })

const innerCalls = (data: `0x${string}`) =>
  (decodeFunctionData({ abi: batchAbi, data }).args?.[2] as `0x${string}`[]).map(
    (inner) => decodeFunctionData({ abi: PrevOwnerCallsAbi, data: inner }).args
  )

describe('prevOwner', () => {
  it('uses the selectors of the contract', () => {
    expect(toFunctionSelector('removeOwner(address,address)')).toBe('0xfbe5ce0a')
    expect(toFunctionSelector('replaceOwner(address,address,address)')).toBe('0x11273ffb')
    expect(toFunctionSelector('takeOverOwnership(address,address)')).toBe('0x5ff80a03')
    expect(toFunctionSelector('InvalidPrevOwner()')).toBe(INVALID_PREV_OWNER_SELECTOR)
  })

  it.each([
    ['first', A, OWNER_SENTINEL],
    ['middle', B, A],
    ['last', C, B]
  ])('names the entry before the %s owner', (_, owner, prev) => {
    expect(findPrevOwner(OWNERS, owner)).toBe(prev)
    expect(resolve(remove(owner))).toBe(newRemove(prev, owner))
    expect(resolve(replace(owner, D))).toBe(
      encodeFunctionData({ abi: PrevOwnerCallsAbi, functionName: 'replaceOwner', args: [prev, owner, D] })
    )
    expect(takeOverOwnershipArgs('0.5.3', OWNERS, owner)).toEqual([prev, owner])
  })

  it('ignores address casing', () => {
    expect(findPrevOwner(OWNERS, B.toLowerCase())).toBe(A)
  })

  it('leaves calldata untouched before 0.5.3', () => {
    for (const version of ['0.1.3', '0.5.0', '0.5.2']) {
      for (const data of [remove(B), replace(B, D), batch([remove(A), remove(B)])])
        expect(resolve(data, version)).toBe(data)
      expect(takeOverOwnershipArgs(version, undefined, B)).toEqual([B])
    }
    // Same bytes as the published ABI produces today.
    expect(remove(B)).toBe(encodeFunctionData({ abi: batchAbi, functionName: 'removeOwner', args: [B] }))
    expect(replace(B, D)).toBe(encodeFunctionData({ abi: batchAbi, functionName: 'replaceOwner', args: [B, D] }))
  })

  it('switches at 0.5.3 and stays switched', () => {
    for (const version of ['0.5.3', '0.6.0', '1.0.0']) expect(resolve(remove(B), version)).toBe(newRemove(A, B))
  })

  it.each(['multiRequest', 'multiRequestStrict'])('follows the list through a %s of two neighbours', (fn) => {
    // B's prevOwner is A until A is gone, then the sentinel.
    expect(innerCalls(resolve(batch([remove(A), remove(B)], fn)))).toEqual([
      [OWNER_SENTINEL, A],
      [OWNER_SENTINEL, B]
    ])
    expect(innerCalls(resolve(batch([remove(B), remove(C)], fn)))).toEqual([
      [A, B],
      [A, C]
    ])
    // A replacement takes the old owner's place.
    expect(innerCalls(resolve(batch([replace(A, D), remove(B)], fn)))).toEqual([
      [OWNER_SENTINEL, A, D],
      [D, B]
    ])
  })

  it('puts an added owner at the head of the list', () => {
    const add = encodeFunctionData({ abi: batchAbi, functionName: 'addOwner', args: [D] })
    const resolved = resolve(batch([add, remove(A)]))
    const inner = decodeFunctionData({ abi: batchAbi, data: resolved }).args?.[2] as `0x${string}`[]
    expect(inner[0]).toBe(add)
    expect(inner[1]).toBe(newRemove(D, A))
  })

  it('carries the list across separate calls', () => {
    expect(
      resolveOwnerCalls({
        version: '0.5.3',
        wallet: WALLET,
        owners: OWNERS,
        calls: [
          { to: WALLET, data: remove(A) },
          { to: WALLET, data: remove(B) }
        ]
      })
    ).toEqual([newRemove(OWNER_SENTINEL, A), newRemove(OWNER_SENTINEL, B)])
  })

  it('ignores calls to other contracts', () => {
    const data = remove(B)
    expect(resolveOwnerCalls({ version: '0.5.3', wallet: WALLET, owners: OWNERS, calls: [{ to: D, data }] })).toEqual([
      data
    ])
  })

  it('refuses to build a change for a stranger or without the list', () => {
    expect(() => resolve(remove(D))).toThrow(/not an owner/)
    expect(() =>
      resolveOwnerCalls({ version: '0.5.3', wallet: WALLET, owners: undefined, calls: [{ to: WALLET, data: remove(A) }] })
    ).toThrow(/owner list is needed/)
  })

  it('reports a stale prevOwner', () => {
    const queued = resolve(remove(B))
    expect(check(queued)).toBeNull()
    for (const owners of [[B, C], [D, B, C], [A, C]])
      expect(check(queued, owners)).toEqual({ message: STALE_OWNERS_MESSAGE, blocking: true })
  })

  it('reports a stale batch, blocking only when the whole batch reverts', () => {
    const calls = [remove(B), remove(C)]
    expect(check(resolve(batch(calls)))).toBeNull()
    expect(check(resolve(batch(calls)), [D, ...OWNERS])).toBeNull()
    expect(check(resolve(batch(calls)), [A, D, B, C])).toEqual({ message: STALE_OWNERS_MESSAGE, blocking: true })
    expect(check(resolve(batch(calls, 'multiRequest')), [A, D, B, C])).toMatchObject({ blocking: false })
  })

  it('flags a request still in the owner-only form on a 0.5.3 wallet', () => {
    expect(check(remove(B))?.message).toMatch(/names no previous owner/)
    expect(check(remove(B), OWNERS, '0.5.2')).toBeNull()
  })

  it('describes both forms without reading prevOwner as the owner', () => {
    expect(describeCall(WALLET, { to: WALLET, value: '0', data: remove(B) }).summary).toBe(
      `Wallet self-call removeOwner(${B})`
    )
    const decoded = describeCall(WALLET, { to: WALLET, value: '0', data: resolve(replace(B, D)) })
    expect(decoded.summary).toBe(`Wallet self-call replaceOwner(prevOwner: ${A}, oldOwner: ${B}, newOwner: ${D})`)
    expect(decoded.warnings[0]).toContain('replaceOwner')
  })
})
