// Run with `bun test src/components/`. Signing in to load the signatures of a
// request, and what is said when the API still keeps them back.
import React, { act } from 'react'

import { installMockChain, mockSonner, mount, OWNER, until } from '../../test/mockChain'
import { click } from '../../test/miniDom'

mockSonner()

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

// A signed-in OWNER against an API that answers the request read with `request`.
const setup = async (request: object) => {
  const { default: Notice } = await import('./SignaturesLockedNotice')
  const { SIWE_SESSION_EVENT } = await import('../../utils/siwe')
  const { restore } = installMockChain()

  const posted: string[] = []
  const rpcFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String((input as { url?: string }).url ?? input)
    const json = (body: object) => new Response(JSON.stringify(body))
    if (url === '/api/siwe/session') return json({ address: OWNER })
    if (url === '/api/multisig-wallets') posted.push(url)
    if (url === '/api/multisig-requests/request') return json({ content: [request] })
    return rpcFetch(input as string, init)
  }) as unknown as typeof fetch

  const view = await mount(() => <Notice isOwner requestId='request' />)
  // The mini DOM delivers no events, so record what gets dispatched.
  let announced = 0
  window.dispatchEvent = (event) => {
    if (event.type === SIWE_SESSION_EVENT) announced++
    return true
  }
  await act(async () => void click(view.container, 'Sign in to load signatures'))
  return {
    posted,
    view,
    announced: () => announced,
    close: async () => {
      await view.unmount()
      restore()
    }
  }
}

describe('SignaturesLockedNotice sign-in', () => {
  it('announces the access without saving the wallet', async () => {
    const { posted, announced, close } = await setup({ signaturesRedacted: false, request: {} })
    await until(() => announced() === 1, 'the refetch event')
    expect(posted).toEqual([])
    await close()
  })

  const withheld: [string, object, string][] = [
    ['the request is for another chain', { request: { chainId: 11155111 } }, 'This request is for '],
    ['the request records no chain', { request: {} }, 'does not record its network'],
    ['the chain could not be read', { request: {}, signaturesUnverified: true }, 'could not be checked on chain']
  ]
  withheld.forEach(([when, request, reason]) => {
    it(`says why when ${when}`, async () => {
      const { posted, view, announced, close } = await setup({ signaturesRedacted: true, ...request })
      await until(() => view.container.textContent.includes(reason), 'the reason')
      expect(posted).toEqual([])
      expect(announced()).toBe(0)
      await close()
    })
  })
})
