import React, { Fragment, useEffect } from 'react'
import Link from 'next/link'
import { useChainId, useChains } from 'wagmi'
import { Button } from '@/components/ui/button'
import { LoadingDots } from '@/components/ui/loading-dots'
import { CheckCircleIcon, ExternalLinkIcon, SettingsIcon, AddIcon } from '../icons/ChakraIcons'

import useConfirmation from '../../hooks/useConfirmation'
import useMyMultiSigCreated from '../../hooks/useMyMultiSigCreated'
import { MultiSigConstructorArgs } from '../../models/MultiSigs'
import { extractMyMultiSigCreated } from '../../utils/multiSigCreated'
import { verifyContract } from '../../utils/api'
import { callFailureReason } from '../../utils/waitForCall'

interface ConfirmationCardProps {
  hash: `0x${string}`
  multiSigFactoryAddress: `0x${string}`
  constructorArgs: MultiSigConstructorArgs
}

interface ConfirmationDetailProps extends ConfirmationCardProps {
  // Address parsed from the receipt logs; null when parsing found no event.
  addressFromReceipt: string | null
}

// Shows the deployed wallet with next-step CTAs and triggers contract
// verification. The address comes from the receipt logs (deterministic); the
// factory event watcher only remains as a fallback for receipts whose logs
// fail to parse.
const ConfirmationWithEventDetailCard: React.FC<ConfirmationDetailProps> = ({
  multiSigFactoryAddress,
  constructorArgs,
  addressFromReceipt
}) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { multiSigAddress: addressFromWatcher } = useMyMultiSigCreated(
    multiSigFactoryAddress,
    addressFromReceipt == null
  )
  const multiSigAddress = addressFromReceipt ?? addressFromWatcher

  useEffect(() => {
    if (multiSigAddress && constructorArgs) {
      verifyContract({ contractAddress: multiSigAddress, constructorArgs })
    }
  }, [multiSigAddress, constructorArgs])

  if (!multiSigAddress) {
    return (
      <div className='flex items-center justify-center rounded-xl border border-border bg-muted/30 p-4'>
        <LoadingDots label='Waiting for the wallet address on-chain...' />
      </div>
    )
  }

  const explorerUrl = chain?.blockExplorers?.default?.url

  return (
    <div className='flex w-full flex-col gap-4'>
      <div className='flex flex-col gap-1 rounded-xl border border-border bg-muted/30 p-4'>
        <span className='text-sm text-muted-foreground'>Your multisig address</span>
        <span className='break-all font-mono text-sm font-semibold text-foreground'>{multiSigAddress}</span>
      </div>
      <div className='flex flex-col gap-2 sm:flex-row'>
        <Button size='lg' className='flex-1 gap-2' asChild>
          <Link href={`/multisig/${multiSigAddress}`}>
            <AddIcon className='h-4 w-4' />
            Open your multisig
          </Link>
        </Button>
        <Button size='lg' variant='outline' className='flex-1 gap-2' asChild>
          <Link href={`/multisig/${multiSigAddress}/settings`}>
            <SettingsIcon className='h-4 w-4' />
            Owners & settings
          </Link>
        </Button>
        {explorerUrl && (
          <Button size='lg' variant='ghost' className='gap-2' asChild>
            <a href={`${explorerUrl}/address/${multiSigAddress}`} target='_blank' rel='noopener noreferrer'>
              <ExternalLinkIcon className='h-4 w-4' />
              Explorer
            </a>
          </Button>
        )}
      </div>
    </div>
  )
}

const ConfirmationCard: React.FC<ConfirmationCardProps> = ({ hash, multiSigFactoryAddress, constructorArgs }) => {
  const { data: receipt, failure, isUnknown, isLoading, isSuccess } = useConfirmation(hash)
  const addressFromReceipt =
    receipt != null ? (extractMyMultiSigCreated(receipt.logs)?.args.contractAddress ?? null) : null

  return (
    <Fragment>
      {isLoading && (
        <div className='flex items-center justify-center rounded-xl border border-border bg-muted/30 p-4'>
          <LoadingDots label='Waiting for the deployment to confirm...' />
        </div>
      )}
      {failure && (
        <p role='alert' className='text-sm font-semibold text-destructive'>
          Your multisig was not deployed. {callFailureReason[failure]}
        </p>
      )}
      {isUnknown && (
        <p role='alert' className='break-words text-sm font-semibold text-amber-700 dark:text-amber-300'>
          The result of the deployment is unknown. Check transaction {hash} in your wallet or block explorer before
          creating the wallet again.
        </p>
      )}
      {isSuccess && (
        <Fragment>
          <div className='flex items-center gap-2'>
            <CheckCircleIcon className='h-5 w-5 animate-pop-in text-primary' />
            <p className='text-lg font-bold text-foreground'>Your multisig contract has been deployed!</p>
          </div>
          <ConfirmationWithEventDetailCard
            hash={hash}
            multiSigFactoryAddress={multiSigFactoryAddress}
            constructorArgs={constructorArgs}
            addressFromReceipt={addressFromReceipt}
          />
        </Fragment>
      )}
    </Fragment>
  )
}

export default ConfirmationCard
