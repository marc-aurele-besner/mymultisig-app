import { describe, expect, it, vi } from 'vitest'

import artifacts from '../constants/factoryDeployArtifacts.json'
import type { MultiSigFactory } from '../models/MultiSigs'
import { PREDICTED_FACTORY_ADDRESS } from './factoryDeploy'
import { hasOwnCandidate, selectFactory, verifySavedFactory } from './factoryLookup'

const account = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const factory = (over: Partial<MultiSigFactory> = {}): MultiSigFactory => ({
  chainId: 10,
  chainName: 'OP Mainnet',
  address: PREDICTED_FACTORY_ADDRESS,
  name: 'MyMultiSigFactory',
  version: artifacts.factoryVersion,
  multiSigCount: 0,
  savedBy: [account.toLowerCase()],
  ...over
})
const other = '0x1111111111111111111111111111111111111111'

describe('selectFactory', () => {
  it('uses the bundled factory over a saved one', () => {
    const bundled = factory({ address: other, savedBy: undefined })
    expect(selectFactory({ chainId: 10, account, bundled: [bundled], saved: [factory()] })).toEqual({
      bundled,
      candidates: []
    })
  })

  it('offers the saved factory when the chain has no bundled one', () => {
    const saved = factory()
    const bundled = [factory({ chainId: 11155111 })]
    expect(selectFactory({ chainId: 10, account, bundled, saved: [saved] }).candidates).toEqual([saved])
  })

  it('ignores a factory saved on another chain', () => {
    expect(selectFactory({ chainId: 137, account, bundled: [], saved: [factory()] }).candidates).toEqual([])
  })

  it('ignores a factory saved by another account, or by none', () => {
    const saved = [factory({ savedBy: [other] }), factory({ savedBy: undefined })]
    expect(selectFactory({ chainId: 10, account, bundled: [], saved }).candidates).toEqual([])
    expect(selectFactory({ chainId: 10, account: undefined, bundled: [], saved: [factory()] }).candidates).toEqual([])
  })
})

describe('hasOwnCandidate', () => {
  const args = { chainId: 10, account, bundled: [] as MultiSigFactory[] }

  it('is true only for a saved factory the check can accept', () => {
    expect(hasOwnCandidate({ ...args, saved: [factory()] })).toBe(true)
    expect(hasOwnCandidate({ ...args, saved: [factory({ address: other })] })).toBe(false)
    expect(hasOwnCandidate({ ...args, saved: [factory({ savedBy: [other] })] })).toBe(false)
  })
})

describe('verifySavedFactory', () => {
  const withCode = async () => '0x60' as const

  it('accepts the factory this app deploys, taking name and version from the artifacts', async () => {
    const getCode = vi.fn(withCode)
    const tampered = factory({
      address: PREDICTED_FACTORY_ADDRESS.toLowerCase() as `0x${string}`,
      name: 'Other',
      version: '0.1.0'
    })
    await expect(verifySavedFactory([tampered], getCode)).resolves.toMatchObject({
      status: 'own',
      factory: { address: PREDICTED_FACTORY_ADDRESS, name: 'MyMultiSigFactory', version: artifacts.factoryVersion }
    })
    expect(getCode).toHaveBeenCalledWith(PREDICTED_FACTORY_ADDRESS)
  })

  it('refuses another address even though it holds code', async () => {
    const result = await verifySavedFactory([factory({ address: other })], withCode)
    expect(result).toMatchObject({ status: 'refused', reason: expect.stringContaining('not the one this app deploys') })
  })

  it('finds the verifiable factory behind an unverifiable one', async () => {
    await expect(verifySavedFactory([factory({ address: other }), factory()], withCode)).resolves.toMatchObject({
      status: 'own'
    })
  })

  it.each([undefined, '0x' as const])('refuses an address with no code (%s)', async (code) => {
    const result = await verifySavedFactory([factory()], async () => code)
    expect(result).toMatchObject({ status: 'refused', reason: expect.stringContaining('no contract') })
  })

  it('does not treat an RPC error as valid', async () => {
    const result = await verifySavedFactory([factory()], async () => {
      throw new Error('fetch failed')
    })
    expect(result).toMatchObject({ status: 'refused', reason: expect.stringContaining('did not answer') })
  })
})
