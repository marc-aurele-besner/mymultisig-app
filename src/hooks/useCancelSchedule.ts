import { useState } from 'react'
import { useAccount, useChainId } from 'wagmi'
import { encodeFunctionData, type Abi } from 'viem'
import { v4 } from 'uuid'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { MultiSigTransactionRequest } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { addMultiSigRequest, listMultiSigRequests } from '../utils'
import { isOtherChain } from '../utils/requestChain'

const CANCEL_GAS = '100000'

// cancelScheduled is onlyThis: an owner cannot call it from their own wallet.
// It runs as a multisig request from the wallet to itself, so this queues one
// (or finds the one already queued) for the owners to sign and execute.
const useCancelSchedule = (
  multiSigAddress: `0x${string}`,
  scheduleHash: `0x${string}` | undefined,
  // The chain the scheduled request records (see utils/requestChain).
  requestChainId: number | undefined
) => {
  const { address } = useAccount()
  const chainId = useChainId()
  const { addMultiSigTransactionRequest } = useMultiSigs()
  const [requestId, setRequestId] = useState<string | null>(null)
  const [isPending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const queueCancellation = async () => {
    if (!address || !scheduleHash || isOtherChain(requestChainId, chainId)) return
    setPending(true)
    setError(null)
    try {
      const data = encodeFunctionData({
        abi: MyMultiSigExtended as Abi,
        functionName: 'cancelScheduled',
        args: [scheduleHash]
      })
      const queued = await listMultiSigRequests(multiSigAddress)
      const existing = ((queued?.content ?? []) as MultiSigTransactionRequest[]).find(
        (r) =>
          !r.isExecuted &&
          !r.isCancelled &&
          r.request.to.toLowerCase() === multiSigAddress.toLowerCase() &&
          r.request.data === data
      )
      if (existing) {
        setRequestId(existing.id)
        return
      }
      const record: MultiSigTransactionRequest = {
        id: v4(),
        multiSigAddress,
        request: { to: multiSigAddress, value: '0', data, txnGas: CANCEL_GAS, signatures: '', chainId },
        description: `Cancel timelock schedule ${scheduleHash.slice(0, 10)}`,
        submitter: address,
        signatures: [],
        ownerSigners: [],
        dateSubmitted: Date.now().toString(),
        dateExecuted: '',
        isActive: true,
        isExecuted: false,
        isCancelled: false,
        isConfirmed: false,
        isSuccessful: false,
        txnNonce: null,
        dateCancelled: '',
        cancelledBy: ''
      }
      await addMultiSigRequest(record)
      addMultiSigTransactionRequest(record)
      setRequestId(record.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPending(false)
    }
  }

  return { queueCancellation, requestId, isPending, error }
}

export default useCancelSchedule
