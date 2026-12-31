import React from 'react'
import { useChainId, useChains, useSwitchChain } from 'wagmi'
import { Button } from '@/components/ui/button'

import { chainNameOf, isOtherChain } from '../../utils/requestChain'

interface RequestChainNoticeProps {
  // The chain the request records (see utils/requestChain).
  requestChainId: number | undefined
}

// Says which network a request belongs to when that is not the connected one,
// and offers to switch to it, or that the request records none. Renders nothing
// for a request of the connected chain.
const RequestChainNotice: React.FC<RequestChainNoticeProps> = ({ requestChainId }) => {
  const chainId = useChainId()
  const chains = useChains()
  const { switchChain, isPending } = useSwitchChain()
  const connected = chainNameOf(chains, chainId)

  if (requestChainId == null)
    return (
      <p role='note' className='rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground'>
        The network of this request is not recorded: it was saved by an older version of the app or of the SDK. Make
        sure {connected} is the network it is meant for before you sign or run it.
      </p>
    )
  if (!isOtherChain(requestChainId, chainId)) return null

  const name = chainNameOf(chains, requestChainId)
  const supported = chains.some((chain) => chain.id === requestChainId)
  return (
    <div
      role='alert'
      className='flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4'
    >
      <p className='text-sm text-foreground'>
        This request belongs to <span className='font-semibold'>{name}</span>, and you are on {connected}. It cannot be
        signed or run from here.
      </p>
      {supported && (
        <Button size='sm' disabled={isPending} onClick={() => switchChain({ chainId: requestChainId })}>
          Switch to {name}
        </Button>
      )}
    </div>
  )
}

export default RequestChainNotice
