import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useChainId, useChains, useReadContract } from 'wagmi'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { JsonFragment } from '@ethersproject/abi'

import { MultiSigTransactionRequest } from '../models/MultiSigs'
import { useNotification } from './notifications'
import useFinalizeTransaction from './useFinalizeTransaction'
import useRecordExecution from './useRecordExecution'
import useRequestSchedule from './useRequestSchedule'
import useMultiSigs from '../states/multiSigs'
import { patchMultiSigRequest } from '../utils'
import { isOnOtherChain } from '../utils/requestChain'
import { transactionValidUntil } from '../utils/transactionTypedData'

export type RequestSchedule = ReturnType<typeof useRequestSchedule>

// 0.5.0 Extended wallets with a timelock: sensitive calls (self-calls at a
// registered selector, or value above the configured threshold) revert on the
// direct execTransaction path with SensitiveCallRequiresDelay and must go
// schedule -> wait timelockDelay -> executeScheduled instead. The schedule is
// keyed by the transaction hash and consumes the owner signatures and the
// nonce at scheduleTransaction time; executeScheduled needs no signatures (the
// schedule entry is the authorization). cancelScheduled is onlyThis, so
// cancelling is itself a multisig request (see useCancelSchedule).
const useScheduledTransaction = (
  multiSigAddress: `0x${string}`,
  request: MultiSigTransactionRequest,
  scheduled: RequestSchedule,
  enabled: boolean
) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { notificationInfo, notificationError, notificationSuccess } = useNotification()
  const { updateMultiSigTransactionRequest } = useMultiSigs()
  const otherChain = isOnOtherChain(request, chain?.id)
  const base = {
    chainId: chain?.id,
    address: multiSigAddress,
    abi: MyMultiSigExtended as JsonFragment[]
  }

  const { data: timelockDelay } = useReadContract({
    ...base,
    functionName: 'timelockDelay',
    query: { enabled, retry: false }
  })
  // Sensitivity preview: self-calls check their selector registration; any
  // call checks the wei threshold. Best effort — the wallet remains the
  // authority (it reverts NotSensitive / SensitiveCallRequiresDelay).
  // Rows stored before the API checked the call can lack `to` or `data`, or
  // hold something else than a string there.
  const { to, data } = request.request
  const isSelfCall = typeof to === 'string' && to.toLowerCase() === multiSigAddress.toLowerCase()
  const selector = typeof data === 'string' && data.length >= 10 ? (data.slice(0, 10) as `0x${string}`) : null
  const { data: sensitiveSelector } = useReadContract({
    ...base,
    functionName: 'isSensitiveSelector',
    args: [selector ?? '0x00000000'],
    query: { enabled: enabled && isSelfCall && selector != null, retry: false }
  })
  const { data: sensitiveValueThreshold } = useReadContract({
    ...base,
    functionName: 'sensitiveValueThreshold',
    query: { enabled, retry: false }
  })

  const pinned = request.request.txnNonce != null && request.request.txnNonce !== ''
  const txnNonce = pinned ? BigInt(request.request.txnNonce!) : (scheduled.nonce ?? scheduled.currentNonce)
  const scheduleArgs =
    txnNonce != null
      ? ([
          request.request.to,
          BigInt(request.request.value || '0'),
          request.request.data,
          BigInt(request.request.txnGas || '0'),
          txnNonce,
          transactionValidUntil(request.request)
        ] as const)
      : undefined

  const signatures = (request.request.signatures || '0x') as `0x${string}`
  const schedule = useFinalizeTransaction(
    {
      ...base,
      functionName: 'scheduleTransaction',
      args: [...(scheduleArgs ?? []), signatures]
    },
    notificationInfo,
    notificationSuccess,
    notificationError,
    otherChain
  )
  const executeScheduled = useFinalizeTransaction(
    {
      ...base,
      functionName: 'executeScheduled',
      args: scheduleArgs ?? []
    },
    notificationInfo,
    notificationSuccess,
    notificationError,
    otherChain
  )

  // An identical call scheduled from another request shares its hash, so an
  // unconfirmed schedule that is run from here marks no request. Kept from the
  // click: the lookup reads again while the transaction is pending.
  const [confirmedWhenSent, setConfirmedWhenSent] = useState(false)
  useRecordExecution(
    multiSigAddress,
    request,
    request.id,
    executeScheduled.isFinal,
    executeScheduled.dataFinal,
    confirmedWhenSent
  )

  // A failure is read back too: the revert may be because someone else got
  // there first.
  const { isFinal: scheduleMined, failure: scheduleFailure } = schedule
  const { isFinal: executionMined, failure: executionFailure } = executeScheduled
  const { refetch } = scheduled
  useEffect(() => {
    if (scheduleMined || executionMined || scheduleFailure != null || executionFailure != null) refetch()
    // refetch is recreated per render; the receipts are the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleMined, executionMined, scheduleFailure, executionFailure])

  // An unpinned request's nonce moves as soon as this is mined, so it is saved
  // on the request before the transaction is sent: a closed or reloaded tab
  // cannot lose it. Readers check it against scheduledReadyAt, so a rejected
  // or reverted attempt leaves a harmless value behind.
  const sendSchedule = async () => {
    if (otherChain) return
    // Someone else may have scheduled or executed since this page was read.
    const { data: freshNonce } = await scheduled.refetchNonce()
    if (freshNonce == null || BigInt(freshNonce as bigint) !== scheduled.currentNonce)
      return void toast('Not scheduled', {
        description: 'The wallet nonce could not be confirmed. Check and try again.'
      })
    if (!pinned) {
      // Only the field that changes: this page's copy of the signature blob may
      // be one another owner has since reset.
      const changed = { scheduledNonce: String(txnNonce) }
      try {
        await patchMultiSigRequest(request.id, { request: changed })
        updateMultiSigTransactionRequest(request.id, { ...request, request: { ...request.request, ...changed } })
      } catch (e) {
        // The chain lookup still finds the schedule from the signatures.
        console.error('could not record the schedule nonce', e)
      }
    }
    schedule.writeContract()
  }

  const timelockEnabled = timelockDelay != null && BigInt(timelockDelay as bigint) > 0n
  const valueSensitive =
    sensitiveValueThreshold != null &&
    BigInt(sensitiveValueThreshold as bigint) > 0n &&
    BigInt(request.request.value || '0') >= BigInt(sensitiveValueThreshold as bigint)
  const looksSensitive = (isSelfCall && Boolean(sensitiveSelector)) || valueSensitive

  return {
    // Timelock surface missing (pre-0.5.0 or simple wallet) -> stays false.
    timelockEnabled,
    timelockDelay: timelockDelay != null ? BigInt(timelockDelay as bigint) : undefined,
    looksSensitive,
    ready: scheduleArgs != null,
    schedule,
    sendSchedule,
    executeScheduled: {
      ...executeScheduled,
      writeContract: () => {
        setConfirmedWhenSent(scheduled.status === 'scheduled')
        executeScheduled.writeContract()
      }
    }
  }
}

export default useScheduledTransaction
