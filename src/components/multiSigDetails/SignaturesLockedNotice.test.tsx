// Run with `bun test src/components/`. An owner opening a request on a wallet
// nobody saved: the API keeps the signatures from them until it is.
import React, { act } from 'react'
import type { Abi } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { answer, installMockChain, mockSonner, mount, OWNER, until } from '../../test/mockChain'
import { click } from '../../test/miniDom'
import type { MultiSig } from '../../models/MultiSigs'

mockSonner()

const WALLET = '0x1111111111111111111111111111111111111111' as const
const OTHER = '0x3333333333333333333333333333333333333333' as const
const abi = MyMultiSigExtended as Abi

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

// A signed-in OWNER against an API that shares signatures once the saved row
// lists them.
const setup = async (onChainOwners: readonly string[]) => {
  const { default: Notice } = await import('./SignaturesLockedNotice')
  const { default: useMultiSigs } = await import('../../states/multiSigs')
  const { SIWE_SESSION_EVENT } = await import('../../utils/siwe')
  useMultiSigs.setState({ multiSigs: [] })
  const { chain, restore } = installMockChain()
  const reads: [string, unknown][] = [
    ['name', 'Treasury'],
    ['version', '0.5.3'],
    ['threshold', 2],
    ['ownerCount', BigInt(onChainOwners.length)],
    ['nonce', 0n],
    ['getOwners', onChainOwners],
    ['allowOnlyOwnerRequest', false]
  ]
  reads.forEach(([name, value]) => answer(chain, abi, name, () => value))

  const saved: MultiSig[] = []
  const rpcFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String((input as { url?: string }).url ?? input)
    const json = (body: object) => new Response(JSON.stringify(body))
    if (url === '/api/siwe/session') return json({ address: OWNER })
    if (url === '/api/multisig-wallets') {
      saved.push(JSON.parse(String(init!.body)))
      return json({ message: 'Add content done' })
    }
    if (url === '/api/multisig-requests/request')
      return json({ content: [{ signaturesRedacted: !saved.some((w) => w.owners.includes(OWNER)) }] })
    return rpcFetch(input as string, init)
  }) as unknown as typeof fetch

  const view = await mount(() => <Notice isOwner requestId='request' multiSigAddress={WALLET} />)
  // The mini DOM delivers no events, so record what gets dispatched.
  let announced = 0
  window.dispatchEvent = (event) => {
    if (event.type === SIWE_SESSION_EVENT) announced++
    return true
  }
  await act(async () => void click(view.container, 'Sign in to load signatures'))
  return {
    saved,
    view,
    announced: () => announced,
    stored: () => useMultiSigs.getState().multiSigs,
    close: async () => {
      await view.unmount()
      restore()
    }
  }
}

describe('SignaturesLockedNotice on an unsaved wallet', () => {
  it('saves the wallet with its on-chain owners and announces the access', async () => {
    const { saved, stored, announced, close } = await setup([OTHER, OWNER])
    await until(() => announced() === 1, 'the refetch event')
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ address: WALLET, owners: [OTHER, OWNER], threshold: 2, walletType: 'extended' })
    expect(stored().map((w) => w.address)).toEqual([WALLET])
    await close()
  })

  it('says why and saves nothing when the wallet is not an owner on chain', async () => {
    const { saved, view, announced, close } = await setup([OTHER])
    await until(() => view.container.textContent.includes('is not an owner'), 'the error')
    expect(saved).toEqual([])
    expect(announced()).toBe(0)
    await close()
  })
})
