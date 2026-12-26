import { describe, expect, it } from 'vitest'
import { getContractAddress, size, slice, type Address, type Hex } from 'viem'

import artifacts from '../constants/factoryDeployArtifacts.json'
// Addresses computed by mymultisig-contract's own scripts/lib/create2.ts.
import expected from './factoryCreate2.expected.json'
import {
  CREATE2_PROXY,
  FACTORY_CONTRACT_NAMES,
  FACTORY_DEPLOYMENT_PLAN,
  PREDICTED_FACTORY_ADDRESS,
  deployFactoryContracts,
  type FactoryDeploymentStep
} from './factoryDeploy'

const [simple, extended, advanced, factory] = FACTORY_DEPLOYMENT_PLAN.map((step) => step.address)

// A chain that only knows the proxy: a transaction to it puts code at the
// CREATE2 address its calldata (salt ++ init code) describes.
const fakeChain = (proxyCode: Hex | undefined = artifacts.create2.proxyRuntimeCode as Hex) => {
  const code = new Map<Address, Hex>()
  if (proxyCode) code.set(CREATE2_PROXY, proxyCode)
  const sent: string[] = []
  const chain = {
    code,
    sent,
    failOn: undefined as string | undefined,
    getCode: async (address: Address) => code.get(address),
    send: async ({ name, data }: FactoryDeploymentStep) => {
      if (name === chain.failOn) throw new Error('User rejected the request')
      sent.push(name)
      const address = getContractAddress({
        opcode: 'CREATE2',
        from: CREATE2_PROXY,
        salt: slice(data, 0, 32),
        bytecode: slice(data, 32, size(data))
      })
      code.set(address, '0x60')
    },
    readFactoryDeployers: async (): Promise<Address[]> => [simple, extended, advanced]
  }
  return chain
}

describe('factory CREATE2 deployment', () => {
  it('predicts the addresses of the contract repo helpers for the same commit', () => {
    expect(expected.sourceCommit).toBe(artifacts.sourceCommit)
    expect(Object.fromEntries(FACTORY_DEPLOYMENT_PLAN.map((s) => [s.name, s.address]))).toEqual(expected.addresses)
    expect(PREDICTED_FACTORY_ADDRESS).toBe(expected.addresses.MyMultiSigFactory)
  })

  it('deploys the four contracts in dependency order', async () => {
    const chain = fakeChain()
    await expect(deployFactoryContracts(chain)).resolves.toBe(factory)
    expect(chain.sent).toEqual([...FACTORY_CONTRACT_NAMES])
  })

  it('skips contracts that already have code', async () => {
    const chain = fakeChain()
    chain.code.set(simple, '0x60')
    chain.code.set(advanced, '0x60')
    const skipped: string[] = []
    await deployFactoryContracts(chain, {
      onStep: ({ name }, _index, alreadyDeployed) => alreadyDeployed && skipped.push(name)
    })
    expect(chain.sent).toEqual(['MyMultiSigExtendedDeployer', 'MyMultiSigFactory'])
    expect(skipped).toEqual(['MyMultiSigDeployer', 'MyMultiSigAdvancedDeployer'])
  })

  it('sends nothing when the factory is already deployed', async () => {
    const chain = fakeChain()
    for (const { address } of FACTORY_DEPLOYMENT_PLAN) chain.code.set(address, '0x60')
    await expect(deployFactoryContracts(chain)).resolves.toBe(factory)
    expect(chain.sent).toEqual([])
  })

  it('stops before sending when the proxy is missing', async () => {
    const chain = fakeChain()
    chain.code.delete(CREATE2_PROXY)
    await expect(deployFactoryContracts(chain)).rejects.toThrow('has no code on this network')
    expect(chain.sent).toEqual([])
  })

  it('stops before sending when the proxy holds other code', async () => {
    const chain = fakeChain('0x6001')
    await expect(deployFactoryContracts(chain)).rejects.toThrow('is not the expected proxy')
    expect(chain.sent).toEqual([])
  })

  it('resumes an interrupted run', async () => {
    const chain = fakeChain()
    chain.failOn = 'MyMultiSigAdvancedDeployer'
    await expect(deployFactoryContracts(chain)).rejects.toThrow('User rejected')
    expect(chain.sent).toEqual(['MyMultiSigDeployer', 'MyMultiSigExtendedDeployer'])

    chain.failOn = undefined
    chain.sent.length = 0
    await expect(deployFactoryContracts(chain)).resolves.toBe(factory)
    expect(chain.sent).toEqual(['MyMultiSigAdvancedDeployer', 'MyMultiSigFactory'])
  })

  it('fails when a mined transaction leaves no code', async () => {
    const chain = fakeChain()
    chain.send = async () => {}
    await expect(deployFactoryContracts(chain, { codeRetries: 1, codeRetryDelayMs: 0 })).rejects.toThrow(
      'MyMultiSigDeployer has no code'
    )
  })

  it('fails when the factory points at other deployers', async () => {
    const chain = fakeChain()
    chain.readFactoryDeployers = async () => [simple, advanced, extended]
    await expect(deployFactoryContracts(chain)).rejects.toThrow('does not point at the expected deployers')
  })
})
