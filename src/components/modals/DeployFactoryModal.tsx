import React, { useEffect } from 'react'
import { type Chain } from 'viem/chains'
import { useQueryClient } from '@tanstack/react-query'
import { useAccount, useChainId, useSwitchChain } from 'wagmi'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { CheckCircleIcon, ExternalLinkIcon } from '../icons/ChakraIcons'
import NetworkIcon from '../icons/NetworkIcon'
import contractConstants from 'mymultisig-contract/constants'
import useDeployFactory, { DEPLOY_STEP_LABELS } from '../../hooks/useDeployFactory'
import deployArtifacts from '../../constants/factoryDeployArtifacts.json'
import {
  FACTORY_DEPLOYMENT_PLAN,
  PREDICTED_FACTORY_ADDRESS,
  type FactoryDeployError
} from '../../utils/factoryDeploy'
import AddressRow from '../common/AddressRow'
import useMultiSigs from '../../states/multiSigs'
import { persistFactory } from '../../utils/accountSync'
import { type UndeployedStatus } from '../../constants/networkStatus'
import { FACTORY_CODE_QUERY_KEY } from '../../hooks/useNetworkStatus'
import { OWN_FACTORY_QUERY_KEY } from '../../hooks/useFactory'

const statusExplanation: Record<UndeployedStatus, (name: string) => string> = {
  planned: (name) =>
    `Support for ${name} is planned but the factory contract that creates multisig wallets is not deployed there yet. Anyone can deploy it.`,
  'not-supported': (name) =>
    `${name} is not supported: MyMultiSig ships no factory contract to create multisig wallets there. If you need it, you can deploy it yourself.`
}

interface DeployFactoryModalProps {
  chain: Chain
  status: UndeployedStatus
  open: boolean
  onOpenChange: (open: boolean) => void
}

const DeployFactoryModal: React.FC<DeployFactoryModalProps> = ({ chain, status, open, onOpenChange }) => {
  const { isConnected, address } = useAccount()
  const currentChainId = useChainId()
  const { switchChain, isPending: isSwitching } = useSwitchChain()
  const { deploy, reset, error, isPending, isRunning, step, totalSteps, isDeployed, deployedAddress, hash } =
    useDeployFactory(chain.id, chain.name)
  const { saveMultiSigFactory } = useMultiSigs()
  const queryClient = useQueryClient()

  const chainSupport = error?.name === 'FactoryDeployError' ? (error as FactoryDeployError).chainSupport : undefined
  const onCorrectChain = currentChainId === chain.id
  const explorerUrl = chain.blockExplorers?.default?.url

  // Make the network usable locally right away; the GitHub issue below gets it
  // shipped for everyone.
  useEffect(() => {
    if (isDeployed && deployedAddress != null && address != null) {
      const factory = {
        chainId: chain.id,
        chainName: chain.name,
        address: deployedAddress,
        name: contractConstants.CONTRACT_FACTORY_NAME,
        version: deployArtifacts.factoryVersion,
        multiSigCount: 0
      }
      saveMultiSigFactory(factory, address)
      persistFactory(factory, address)
      // Drops an earlier "no code there" answer for this network.
      void queryClient.invalidateQueries({ queryKey: [FACTORY_CODE_QUERY_KEY, chain.id] })
      // The same for the Create and Import pages, which check again.
      void queryClient.invalidateQueries({ queryKey: [OWN_FACTORY_QUERY_KEY] })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDeployed, deployedAddress])

  const registerIssueUrl =
    'https://github.com/marc-aurele-besner/mymultisig-contract/issues/new' +
    `?title=${encodeURIComponent(`Register MyMultiSigFactory deployment on ${chain.name}`)}` +
    `&body=${encodeURIComponent(
      `Network: ${chain.name} (chainId ${chain.id})\nFactory address: ${deployedAddress ?? ''}\nFactory version: ${deployArtifacts.factoryVersion}\nLast deployment tx: ${hash ?? 'none (already deployed)'}\n${FACTORY_DEPLOYMENT_PLAN.map((s) => `\n${s.name}: ${s.address}`).join('')}\n\nDeployed from mymultisig.app through the CREATE2 proxy with the bytecode built from ${deployArtifacts.sourceCommit} (tag ${deployArtifacts.sourceTag ?? 'none'}).`
    )}`

  const close = (nextOpen: boolean) => {
    if (!nextOpen) reset()
    onOpenChange(nextOpen)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent showClose={true} className="max-w-[480px] border-border bg-card/98 backdrop-blur-xl">
        <DialogHeader className="pb-2 pt-6">
          <DialogTitle className="flex items-center gap-3">
            <NetworkIcon chainId={chain.id} name={chain.name} size={28} />
            <span className="font-display text-xl font-bold tracking-tight text-foreground">
              Deploy the factory on {chain.name}
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4 pb-6">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {statusExplanation[status](chain.name)}
          </p>

          {isDeployed && deployedAddress ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-muted/30 p-4">
              <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <CheckCircleIcon className="h-4 w-4 text-primary" />
                Factory deployed
              </span>
              <span className="break-all font-mono text-xs text-muted-foreground">{deployedAddress}</span>
              <div className="flex flex-wrap gap-3">
                {explorerUrl && (
                  <Button variant="outline" size="sm" asChild>
                    <a
                      href={`${explorerUrl}/address/${deployedAddress}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="gap-1.5"
                    >
                      View on explorer
                      <ExternalLinkIcon className="h-3 w-3" />
                    </a>
                  </Button>
                )}
                <Button size="sm" asChild>
                  <a href={registerIssueUrl} target="_blank" rel="noopener noreferrer" className="gap-1.5">
                    Register this deployment
                    <ExternalLinkIcon className="h-3 w-3" />
                  </a>
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Registering opens a GitHub issue so the address ships with the next app release and the
                network becomes active for everyone.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
                <span className="text-xs text-muted-foreground">
                  The factory (version {deployArtifacts.factoryVersion}) will be at
                </span>
                <AddressRow address={PREDICTED_FACTORY_ADDRESS} full />
              </div>
              {error && (
                <p role="alert" className="break-words text-sm text-destructive">
                  {error.name === 'FactoryDeployError'
                    ? error.message
                    : 'The deployment stopped. Run it again to resume: contracts already deployed are skipped.'}
                </p>
              )}
              {!isConnected ? (
                <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
                  Connect a wallet (top right) to deploy. Deploying costs gas on {chain.name}.
                </p>
              ) : !onCorrectChain ? (
                <Button
                  size="lg"
                  disabled={isSwitching}
                  onClick={() => switchChain({ chainId: chain.id })}
                  className="w-full"
                >
                  {isSwitching ? 'Switching…' : `Switch to ${chain.name}`}
                </Button>
              ) : (
                <Button
                  size="lg"
                  disabled={isRunning || chainSupport === 'unsupported'}
                  onClick={deploy}
                  className="w-full"
                >
                  {isRunning
                    ? step === 0
                      ? `Checking ${chain.name}…`
                      : isPending
                        ? `Confirm in your wallet… (${step}/${totalSteps})`
                        : `${DEPLOY_STEP_LABELS[step - 1]}… (${step}/${totalSteps})`
                    : chainSupport === 'unsupported'
                      ? `Cannot deploy on ${chain.name}`
                      : chainSupport === 'unknown'
                        ? 'Try again'
                        : 'Deploy the factory'}
                </Button>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                Deploys the open-source MyMultiSig deployers and factory (solc {deployArtifacts.solc},{' '}
                {deployArtifacts.evmVersion}) from your wallet in up to {totalSteps} transactions; contracts
                already on {chain.name} are skipped. Gas is the only cost.
              </p>
              {!onCorrectChain && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    switchChain({ chainId: chain.id })
                    close(false)
                  }}
                >
                  Switch to {chain.name} without deploying
                </Button>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default DeployFactoryModal
