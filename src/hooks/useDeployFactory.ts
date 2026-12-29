import { useState } from 'react'
import { usePublicClient, useSendTransaction } from 'wagmi'
import { zeroAddress, type Abi, type Address } from 'viem'
import { toast } from 'sonner'
import MyMultiSigFactoryAbi from 'mymultisig-contract/abi/MyMultiSigFactory.json'

import {
  CREATE2_PROXY,
  FACTORY_DEPLOYMENT_PLAN,
  FactoryDeployError,
  deployFactoryContracts
} from '../utils/factoryDeploy'
import { callFailureReason, waitForCall } from '../utils/waitForCall'

export const DEPLOY_STEP_LABELS = FACTORY_DEPLOYMENT_PLAN.map((step) => `Deploy ${step.name}`)

// The factory keeps its runtime under the EIP-170 limit by delegating wallet
// creation to three external deployer contracts, so a community deployment is
// up to four transactions to the CREATE2 proxy. Contracts already on the chain
// are skipped, which also makes an interrupted run safe to start again.
const useDeployFactory = (chainId: number, chainName: string) => {
  const publicClient = usePublicClient({ chainId })
  const { sendTransactionAsync, isPending, reset: resetSend } = useSendTransaction()
  const [step, setStep] = useState(0)
  const [isRunning, setIsRunning] = useState(false)
  const [hash, setHash] = useState<`0x${string}` | undefined>(undefined)
  const [deployedAddress, setDeployedAddress] = useState<`0x${string}` | undefined>(undefined)
  const [error, setError] = useState<Error | null>(null)
  const totalSteps = FACTORY_DEPLOYMENT_PLAN.length

  const deploy = async () => {
    if (!publicClient || isRunning) return
    setIsRunning(true)
    setError(null)
    try {
      const factory = await deployFactoryContracts(
        {
          getCode: (address) => publicClient.getCode({ address }),
          call: async (data) => (await publicClient.call({ data })).data,
          send: async ({ name, data }) => {
            const txHash = await sendTransactionAsync({ chainId, to: CREATE2_PROXY, data })
            setHash(txHash)
            const result = await waitForCall(publicClient, txHash, 120_000)
            if (result.outcome === 'unknown')
              throw new FactoryDeployError(
                `The result of the ${name} deployment is unknown. Check transaction ${txHash} in your wallet or block explorer, then run the deployment again: contracts already deployed are skipped.`
              )
            if (result.outcome === 'reverted') throw new FactoryDeployError(`The ${name} deployment reverted.`)
            if (result.outcome !== 'success')
              throw new FactoryDeployError(`The ${name} deployment did not run. ${callFailureReason[result.outcome]}`)
            // A speed-up mines under a new hash.
            setHash(result.receipt.transactionHash)
          },
          readFactoryDeployers: async (address) =>
            (await Promise.all(
              ['myMultiSigDeployer', 'myMultiSigExtendedDeployer', 'myMultiSigAdvancedDeployer'].map(
                // An explicit `account` keeps viem from routing the read
                // through Multicall3, which a new chain may not have.
                (functionName) =>
                  publicClient.readContract({
                    address,
                    abi: MyMultiSigFactoryAbi as Abi,
                    functionName,
                    account: zeroAddress
                  })
              )
            )) as Address[]
        },
        {
          onStep: ({ name }, index, alreadyDeployed) => {
            setStep(index + 1)
            toast.info(
              alreadyDeployed
                ? `${name} is already on ${chainName} (${index + 1}/${totalSteps})`
                : `Deploying ${name} on ${chainName} (${index + 1}/${totalSteps})…`
            )
          }
        }
      )
      setDeployedAddress(factory)
      toast.success(`Factory deployed on ${chainName}`)
    } catch (deployError) {
      console.error('Factory deployment error', deployError)
      setError(deployError as Error)
      toast.error(
        deployError instanceof FactoryDeployError
          ? deployError.message
          : `The factory could not be deployed on ${chainName}.`
      )
    } finally {
      setIsRunning(false)
    }
  }

  const reset = () => {
    setStep(0)
    setIsRunning(false)
    setHash(undefined)
    setDeployedAddress(undefined)
    setError(null)
    resetSend()
  }

  return {
    deploy,
    reset,
    hash,
    error,
    isPending,
    isRunning,
    step,
    totalSteps,
    isDeployed: deployedAddress != null,
    deployedAddress
  }
}

export default useDeployFactory
