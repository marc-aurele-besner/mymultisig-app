// Runs INSIDE a temporary mymultisig-contract clone, copied there as
// scripts/zz_exportFactoryArtifacts.ts by ../regenerate-factory-artifacts.mjs.
// It is compiled and run with `hardhat run`, the same build deployProduction.ts
// gets, and uses that repo's own CREATE2 helpers. Everything happens on the
// in-process simulated network: nothing is broadcast and no key is read.
import hre from 'hardhat'
import { readFileSync, writeFileSync } from 'node:fs'
import { concat, getBytes, hexlify, Interface, keccak256 } from 'ethers'
import extendedConstants from '../constants/extended'
import {
  CREATE2_PROXY_CODE_HASH,
  CREATE2_PROXY_RUNTIME_CODE,
  deploymentSalt,
  predictCreate2Address,
  proxyCalldata,
} from './lib/create2'

// Deployment order and constructor wiring of scripts/deployProduction.ts.
const CONTRACTS: [string, string[]][] = [
  ['MyMultiSigDeployer', []],
  ['MyMultiSigExtendedDeployer', []],
  ['MyMultiSigAdvancedDeployer', ['MyMultiSigExtendedDeployer']],
  ['MyMultiSigFactory', ['MyMultiSigDeployer', 'MyMultiSigExtendedDeployer', 'MyMultiSigAdvancedDeployer']],
]

async function main() {
  const out = process.env.ARTIFACTS_OUT
  if (!out) throw new Error('ARTIFACTS_OUT is not set')

  const { ethers } = await hre.network.getOrCreate()
  const provider = ethers.provider
  const proxy = extendedConstants.CANONICAL_CREATE2_DEPLOYER
  if ((await provider.getCode(proxy)) === '0x') await provider.send('hardhat_setCode', [proxy, CREATE2_PROXY_RUNTIME_CODE])
  if (keccak256(await provider.getCode(proxy)) !== CREATE2_PROXY_CODE_HASH) throw new Error('Unexpected proxy code')
  const [signer] = await ethers.getSigners()

  const contracts: Record<string, unknown> = {}
  const addresses: Record<string, string> = {}
  const builds = new Set<string>()
  let factoryAbi: any

  for (const [name, constructorArgs] of CONTRACTS) {
    const artifact: any = await hre.artifacts.readArtifact(name)
    const buildInfoPath = await hre.artifacts.getBuildInfoPath(artifact.buildInfoId)
    if (!buildInfoPath) throw new Error(`${name}: no build info`)
    const buildInfo = JSON.parse(readFileSync(buildInfoPath, 'utf8'))
    const { optimizer, viaIR, evmVersion } = buildInfo.input.settings
    builds.add(
      JSON.stringify({
        solc: buildInfo.solcVersion,
        solcLongVersion: buildInfo.solcLongVersion,
        viaIR: viaIR === true,
        evmVersion,
        optimizer: { enabled: optimizer?.enabled === true, runs: optimizer?.runs },
      }),
    )

    const initCode = concat([
      artifact.bytecode,
      new Interface(artifact.abi).encodeDeploy(constructorArgs.map((dependency) => addresses[dependency])),
    ])
    const salt = deploymentSalt(name)
    addresses[name] = predictCreate2Address(salt, initCode)
    const receipt = await (await signer.sendTransaction({ to: proxy, data: proxyCalldata(salt, initCode) })).wait()
    const deployed = await provider.getCode(addresses[name])
    if (receipt?.status !== 1 || deployed === '0x') throw new Error(`${name}: not deployed at ${addresses[name]}`)

    if (name === 'MyMultiSigFactory') factoryAbi = artifact.abi
    contracts[name] = {
      salt: hexlify(salt),
      constructorArgs,
      deployedBytecodeSize: getBytes(artifact.deployedBytecode).length,
      bytecode: artifact.bytecode,
    }
  }
  if (builds.size !== 1) throw new Error(`The contracts were built with different settings: ${[...builds]}`)

  const factory = new ethers.Contract(addresses.MyMultiSigFactory, factoryAbi, provider)
  writeFileSync(
    out,
    JSON.stringify({
      build: JSON.parse([...builds][0]),
      factoryVersion: await factory.version(),
      create2: { proxy, proxyCodeHash: CREATE2_PROXY_CODE_HASH, proxyRuntimeCode: CREATE2_PROXY_RUNTIME_CODE },
      contracts,
      addresses,
    }),
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
