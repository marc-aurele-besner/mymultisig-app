import React, { useState } from 'react'
import { useAccount, useChainId, usePublicClient, useSignMessage } from 'wagmi'
import { Button } from '@/components/ui/button'

import useMultiSigs from '../../states/multiSigs'
import { loadSignatures } from '../../utils/loadSignatures'
import { announceSession, ensureSiweSession } from '../../utils/siwe'

interface SignaturesLockedNoticeProps {
  // The connected wallet is an owner of this multisig: it gets a sign-in
  // button, everyone else an explanation.
  isOwner: boolean
  // The server could not check ownership on chain: signing in again would not help.
  unverified?: boolean
  requestId: string
  multiSigAddress: `0x${string}`
}

// Shown in place of the sign / execute actions when the request was loaded
// without its signatures. The request reads only share raw signatures with
// the wallet's signed-in owners, because anyone holding them could submit
// the transaction. The session event makes the request views refetch.
const SignaturesLockedNotice: React.FC<SignaturesLockedNoticeProps> = ({
  isOwner,
  unverified,
  requestId,
  multiSigAddress
}) => {
  const { address } = useAccount()
  const chainId = useChainId()
  const { signMessageAsync } = useSignMessage()
  const client = usePublicClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (unverified) {
    return (
      <div className='flex flex-col gap-2'>
        <p className='text-sm text-muted-foreground'>
          The collected signatures are hidden because wallet ownership could not be checked on chain just now. Try again
          in a moment.
        </p>
        <div>
          <Button variant='outline' onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      </div>
    )
  }

  if (!isOwner) {
    return (
      <p className='text-sm text-muted-foreground'>
        Only owners of this wallet can see the collected signatures, so signing and executing happen from an owner
        wallet.
      </p>
    )
  }

  const load = async () => {
    if (address == null || client == null) return
    setPending(true)
    setError(null)
    try {
      if (!(await ensureSiweSession(address, chainId, signMessageAsync)))
        throw new Error('Sign-in was declined or failed. Try again.')
      const saved = await loadSignatures({ client, requestId, multiSigAddress, owner: address })
      const { multiSigs, addMultiSig } = useMultiSigs.getState()
      if (
        saved != null &&
        !multiSigs.some((m) => m.chainId === saved.chainId && m.address.toLowerCase() === saved.address.toLowerCase())
      )
        addMultiSig(saved)
      // Also when the session already existed, which announces nothing.
      announceSession()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setPending(false)
  }

  return (
    <div className='flex flex-col gap-2'>
      <p className='text-sm text-muted-foreground'>
        Collected signatures are only shared with signed-in owners. Sign in with this wallet to load them before you
        sign or execute. It is free and sends no transaction. A multisig not yet saved in MyMultiSig is added to your
        wallets.
      </p>
      <div>
        <Button variant='default' onClick={() => void load()} disabled={address == null || pending}>
          {pending ? 'Loading signatures…' : 'Sign in to load signatures'}
        </Button>
      </div>
      {error != null && <p className='text-sm text-destructive'>{error}</p>}
    </div>
  )
}

export default SignaturesLockedNotice
