// CREATE2 deployment of the factory and its three wallet deployers, mirroring
// mymultisig-contract scripts/deployProduction.ts: same proxy, salts and init
// code, so a deployment from the app lands on the canonical addresses.
// The salts and bytecode come from scripts/regenerate-factory-artifacts.mjs.
import { concat, encodeAbiParameters, getContractAddress, keccak256, type Address, type Hex } from 'viem'

import artifacts from '../constants/factoryDeployArtifacts.json'

export const FACTORY_CONTRACT_NAMES = [
  'MyMultiSigDeployer',
  'MyMultiSigExtendedDeployer',
  'MyMultiSigAdvancedDeployer',
  'MyMultiSigFactory'
] as const

export type FactoryContractName = (typeof FACTORY_CONTRACT_NAMES)[number]

export interface FactoryDeploymentStep {
  name: FactoryContractName
  address: Address
  // Calldata for the proxy: the 32-byte salt followed by the init code.
  data: Hex
}

export const CREATE2_PROXY = artifacts.create2.proxy as Address

const predict = (): FactoryDeploymentStep[] => {
  const addresses: Partial<Record<FactoryContractName, Address>> = {}
  return FACTORY_CONTRACT_NAMES.map((name) => {
    const { salt, bytecode, constructorArgs } = artifacts.contracts[name]
    const args = (constructorArgs as FactoryContractName[]).map((dependency) => addresses[dependency] as Address)
    const initCode = concat([
      bytecode as Hex,
      encodeAbiParameters(
        args.map(() => ({ type: 'address' })),
        args
      )
    ])
    const address = getContractAddress({ opcode: 'CREATE2', from: CREATE2_PROXY, salt: salt as Hex, bytecode: initCode })
    addresses[name] = address
    return { name, address, data: concat([salt as Hex, initCode]) }
  })
}

// Addresses depend only on the artifacts, so one plan serves every chain.
export const FACTORY_DEPLOYMENT_PLAN = predict()

export const PREDICTED_FACTORY_ADDRESS = FACTORY_DEPLOYMENT_PLAN[FACTORY_DEPLOYMENT_PLAN.length - 1].address

// An error whose message is written for the person deploying.
export class FactoryDeployError extends Error {
  name = 'FactoryDeployError'
}

export interface FactoryDeployClient {
  getCode: (address: Address) => Promise<Hex | undefined>
  // Sends the step to the proxy and resolves once it is mined.
  send: (step: FactoryDeploymentStep) => Promise<void>
  // The factory's three deployer immutables, simple / extended / advanced.
  readFactoryDeployers: (factory: Address) => Promise<readonly Address[]>
}

export interface FactoryDeployOptions {
  // Called before each contract, whether it is sent or already on chain.
  onStep?: (step: FactoryDeploymentStep, index: number, alreadyDeployed: boolean) => void
  // How long to wait for an RPC node that lags behind the receipt.
  codeRetries?: number
  codeRetryDelayMs?: number
}

const hasCode = (code: Hex | undefined): code is Hex => code != null && code !== '0x'

export const deployFactoryContracts = async (
  client: FactoryDeployClient,
  { onStep, codeRetries = 5, codeRetryDelayMs = 1500 }: FactoryDeployOptions = {}
): Promise<Address> => {
  const proxyCode = await client.getCode(CREATE2_PROXY)
  if (!hasCode(proxyCode))
    throw new FactoryDeployError(
      `The CREATE2 proxy ${CREATE2_PROXY} has no code on this network. It has to be deployed there before the factory can be. Nothing was sent.`
    )
  if (keccak256(proxyCode) !== artifacts.create2.proxyCodeHash)
    throw new FactoryDeployError(
      `The code at the CREATE2 proxy address ${CREATE2_PROXY} is not the expected proxy. Nothing was sent.`
    )

  const waitForCode = async (address: Address) => {
    for (let attempt = 0; ; attempt++) {
      if (hasCode(await client.getCode(address))) return true
      if (attempt >= codeRetries) return false
      await new Promise((resolve) => setTimeout(resolve, codeRetryDelayMs))
    }
  }

  for (const [index, step] of FACTORY_DEPLOYMENT_PLAN.entries()) {
    // CREATE2 ties the address to the init code: code there is this contract,
    // left by an earlier run or another person.
    const alreadyDeployed = hasCode(await client.getCode(step.address))
    onStep?.(step, index, alreadyDeployed)
    if (alreadyDeployed) continue
    await client.send(step)
    if (!(await waitForCode(step.address)))
      throw new FactoryDeployError(`${step.name} has no code at ${step.address} after its deployment transaction.`)
  }

  const [simple, extended, advanced, factory] = FACTORY_DEPLOYMENT_PLAN.map((step) => step.address)
  const deployers = await client.readFactoryDeployers(factory)
  const expected = [simple, extended, advanced]
  if (expected.some((address, i) => deployers[i]?.toLowerCase() !== address.toLowerCase()))
    throw new FactoryDeployError(`The factory at ${factory} does not point at the expected deployers.`)
  return factory
}
