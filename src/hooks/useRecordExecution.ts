import { useEffect, useRef } from 'react'
import { parseEventLogs, type Abi, type TransactionReceipt } from 'viem'
import { useChainId, useChains } from 'wagmi'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { LegacyTransactionFailedEvent } from '../constants/abi/legacy'

import { MultiSigExecTransactionArgs, MultiSigTransactionRequest } from '../models/MultiSigs'
import { useNotificationWarning } from './notifications'
import useMultiSigs from '../states/multiSigs'
import { patchMultiSigRequest } from '../utils'
import { applyAdminActionToMultiSig } from '../utils/adminActions'
import { signedBatchCalls, signedBatchMode, unreadableBatch } from '../utils/batchSessionKeyGrant'
import persistMultiSigWalletPatch from '../utils/persistWallet'

// Every outcome event any wallet generation can emit: the Extended ABI is a
// superset of the base one for 0.5.0, MyMultiSig carries the pre-0.5.0 shapes,
// and the legacy fragment covers the original TransactionFailed.
const outcomeEventsAbi = [
  ...(MyMultiSigExtended as Abi),
  ...(MyMultiSig as Abi),
  ...(LegacyTransactionFailedEvent as unknown as Abi)
].filter((item) => item.type === 'event')

// Marks a request executed from the receipt of the transaction that ran it:
// execTransaction, or executeScheduled for a timelocked request.
const useRecordExecution = (
  multiSigAddress: `0x${string}`,
  existingRequest: MultiSigTransactionRequest,
  existingRequestId: string,
  isFinal: boolean,
  dataFinal: TransactionReceipt | undefined,
  // False when the call that ran cannot be tied to this request: the wallet's
  // owners and threshold are still mirrored, but no request is marked.
  markRequest = true
) => {
  const chainId = useChainId()
  const chain = useChains().find((c) => c.id === chainId)
  const notificationEndOfLife = useNotificationWarning('Wallet approaching end of life')
  const { updateMultiSigTransactionRequest, updateMultiSig, multiSigs } = useMultiSigs()

  const markExecuted = (isSuccessful: boolean, requestPatch?: Partial<MultiSigExecTransactionArgs>) => {
    if (!chain || !existingRequestId) return
    // Always record the execution transaction hash so every viewer can open
    // it on the explorer and confirm what actually happened on-chain.
    const executionTxHash = dataFinal?.transactionHash
    const patch = {
      request: {
        ...existingRequest.request,
        ...requestPatch,
        ...(executionTxHash != null ? { executionTxHash } : {})
      },
      dateExecuted: new Date().toISOString(),
      isExecuted: true,
      isSuccessful
    }
    if (markRequest) {
      patchMultiSigRequest(existingRequestId, patch).then(() => {
        // The server now returns { content, cascade } — apply both so the
        // local Zustand mirrors what every other client will see on their
        // next refresh.
        updateMultiSigTransactionRequest(existingRequest.id, { ...existingRequest, ...patch })
      })
    }
    // Owner/threshold operations are self-calls; once executed, mirror their
    // effect onto the locally stored wallet and into Neon (there is no
    // getOwners() to re-read; useAdminEventSync covers changes made by other
    // clients via the OwnerAdded/OwnerRemoved/ThresholdChanged events).
    //
    // Downstream-cascade invalidation moved server-side: PATCH now runs
    // cascadeInvalidate when isExecuted flips, so every client converges
    // on the next refresh. The previous client-side cancelStaleRequests
    // only saw the local Zustand store and missed requests opened in
    // other sessions.
    if (isSuccessful && existingRequest.request.to.toLowerCase() === multiSigAddress.toLowerCase()) {
      const stored = multiSigs.find((m) => m.address.toLowerCase() === multiSigAddress.toLowerCase())
      if (stored) {
        const walletPatch = applyAdminActionToMultiSig(existingRequest.request.data, stored)
        if (walletPatch) {
          updateMultiSig(multiSigAddress, walletPatch)
          persistMultiSigWalletPatch(chain.id, multiSigAddress, walletPatch)
        }
      }
    }
  }

  // Outcome events come from this transaction's own receipt. Polling seven
  // event watchers per mounted button hammered the RPC, and the watchers also
  // picked up events from other transactions on the same wallet.
  const processedReceipt = useRef<string | null>(null)
  useEffect(() => {
    if (!isFinal || dataFinal == null || processedReceipt.current === dataFinal.transactionHash) return
    processedReceipt.current = dataFinal.transactionHash
    const walletLogs = dataFinal.logs.filter((log) => log.address.toLowerCase() === multiSigAddress.toLowerCase())
    const events = parseEventLogs({ abi: outcomeEventsAbi, logs: walletLogs }) as unknown as {
      eventName: string
      args: Record<string, any>
    }[]
    // An Extended wallet emits TransactionExecutedOp / TxFailureOp alongside the
    // base event, never instead of it. Handling the twin too would record the
    // execution twice and run the server's cascade twice.
    // A signed atomic batch reverts as a whole and logs no results: reaching
    // TransactionExecuted means every signed step succeeded, and a
    // MultiRequestExecuted then comes from a batch one of those steps ran.
    const atomicCalls = signedBatchMode(existingRequest) === 'atomic' ? signedBatchCalls(existingRequest) : null
    // A best-effort batch logs its results after its steps, so the last of these
    // is its own. Its handler then owns the one status write. A batch call that
    // cannot be read records success only: whose results were logged is unknown.
    const batchEvent =
      atomicCalls == null && !unreadableBatch(existingRequest)
        ? events.filter((event) => event.eventName === 'MultiRequestExecuted').pop()
        : undefined
    events.forEach((event) => {
      const { eventName, args: eventArgs } = event
      switch (eventName) {
        case 'TransactionExecuted':
          console.log(eventName, eventArgs.sender, eventArgs.to, eventArgs.value, eventArgs.txnNonce)
          if (batchEvent == null) {
            markExecuted(
              true,
              atomicCalls != null
                ? { batchResults: atomicCalls.map(() => ({ success: true, returnData: '0x' })) }
                : undefined
            )
          }
          break
        // MyMultiSig >= 0.1.x emits TxFailure (with the raw revert payload);
        // older deployments emit TransactionFailed.
        case 'TxFailure':
        case 'TransactionFailed':
          console.log(eventName, eventArgs.sender, eventArgs.to, eventArgs.value, eventArgs.txnNonce, eventArgs.reason)
          markExecuted(false)
          break
        // Batch requests: capture the per-call outcome arrays so the request
        // detail view can show which legs failed.
        case 'MultiRequestExecuted': {
          if (event !== batchEvent) break
          const successes: boolean[] = eventArgs.successes ?? []
          const returnData: string[] = eventArgs.returnData ?? []
          console.log('MultiRequestExecuted', eventArgs.txNonce, successes)
          markExecuted(true, {
            batchResults: successes.map((success, i) => ({ success, returnData: returnData[i] ?? '0x' }))
          })
          break
        }
        case 'ContractEndOfLife':
          console.log('ContractEndOfLife', eventArgs.txNonceLefts)
          notificationEndOfLife(
            `Only ${String(eventArgs.txNonceLefts ?? 'a few')} transaction nonces remain on this wallet. Plan a migration to a new wallet.`
          )
          break
      }
    })
    // markExecuted is recreated per render; the receipt is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFinal, dataFinal])
}

export default useRecordExecution
