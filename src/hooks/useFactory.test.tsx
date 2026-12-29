// Run with `bun test src/hooks/`. A passed check of the factory the account
// deployed outlives an RPC that stops answering, so the Create form stays.
import { act } from 'react'
import { onlineManager } from '@tanstack/react-query'
import { optimism } from 'viem/chains'

import { installMockChain, mountHook, OWNER, settle, until, type MockChain } from '../test/mockChain'
import useMultiSigs from '../states/multiSigs'
import { PREDICTED_FACTORY_ADDRESS } from '../utils/factoryDeploy'
import useFactory, { OWN_FACTORY_QUERY_KEY } from './useFactory'

const OTHER_ACCOUNT = '0x3333333333333333333333333333333333333333' as const
const OTHER_FACTORY = '0x4444444444444444444444444444444444444444' as const
const CODE_AT = PREDICTED_FACTORY_ADDRESS.toLowerCase()

const save = (address: `0x${string}`, account: string) =>
  useMultiSigs.getState().saveMultiSigFactory(
    { chainId: optimism.id, chainName: optimism.name, address, name: 'x', version: 'x', multiSigCount: 0 },
    account
  )

let chain: MockChain
let restore: () => void
let unmount: () => Promise<void> = async () => {}

beforeEach(() => {
  ;({ chain, restore } = installMockChain())
  useMultiSigs.setState({ multiSigFactory: [] })
})
afterEach(async () => {
  await unmount()
  unmount = async () => {}
  restore()
  useMultiSigs.setState({ multiSigFactory: useMultiSigs.getInitialState().multiSigFactory })
})

const mounted = async () => {
  const hook = await mountHook(() => useFactory(), optimism)
  unmount = hook.unmount
  return hook
}
type Hook = Awaited<ReturnType<typeof mounted>>

// Every status the page was given while `change` played out.
const during = async (hook: Hook, change: () => void) => {
  const seen = new Set<string>()
  await act(async () => change())
  for (let i = 0; i < 20; i++) {
    seen.add(hook.result.current.status)
    await settle(10)
  }
  return [...seen]
}
const reconnect = () => {
  onlineManager.setOnline(false)
  onlineManager.setOnline(true)
}

const passed = async () => {
  chain.code.set(CODE_AT, '0x60')
  save(PREDICTED_FACTORY_ADDRESS, OWNER)
  const hook = await mounted()
  await until(() => hook.result.current.status === 'own', 'the first check')
  return hook
}

describe('a factory that passed the check', () => {
  it('stays when the check fails after a reconnect', async () => {
    const hook = await passed()
    chain.codeDown = true
    expect(await during(hook, reconnect)).toEqual(['own'])
  })

  it('stays while the check is pending', async () => {
    const hook = await passed()
    chain.codeHold = new Promise(() => {})
    expect(await during(hook, reconnect)).toEqual(['own'])
  })

  it('stays when another factory is saved for the chain', async () => {
    const hook = await passed()
    chain.codeHold = new Promise(() => {})
    expect(await during(hook, () => save(OTHER_FACTORY, OWNER))).toEqual(['own'])
  })

  it('is dropped once the chain answers that there is no contract', async () => {
    const hook = await passed()
    chain.code.clear()
    await act(async () => reconnect())
    await until(() => hook.result.current.status === 'refused', 'the refusal')
  })

  it('is not kept for another account that saved it too', async () => {
    const hook = await passed()
    save(PREDICTED_FACTORY_ADDRESS, OTHER_ACCOUNT)
    chain.codeDown = true
    await act(async () => void hook.config.connectors[0]!.emitter.emit('change', { accounts: [OTHER_ACCOUNT] }))
    await until(() => hook.result.current.status === 'refused', 'the other account to be refused')
  })

  it('is not offered to an account that did not save it', async () => {
    const hook = await passed()
    await act(async () => void hook.config.connectors[0]!.emitter.emit('change', { accounts: [OTHER_ACCOUNT] }))
    await until(() => hook.result.current.status === 'none', 'no factory')
  })
})

describe('a factory that never passed the check', () => {
  it('is refused while the network does not answer', async () => {
    chain.codeDown = true
    save(PREDICTED_FACTORY_ADDRESS, OWNER)
    const hook = await mounted()
    await until(() => hook.result.current.status === 'refused', 'the refusal')
  })

  it('is checked again when asked for, as after a deployment', async () => {
    save(PREDICTED_FACTORY_ADDRESS, OWNER)
    const hook = await mounted()
    await until(() => hook.result.current.status === 'refused', 'the refusal')
    chain.code.set(CODE_AT, '0x60')
    await act(() => hook.client.invalidateQueries({ queryKey: [OWN_FACTORY_QUERY_KEY] }))
    await until(() => hook.result.current.status === 'own', 'the new check')
  })
})
