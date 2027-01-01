// How an executed request went, read from the wallet's logs in the receipt of
// the transaction that ran it.

import type { Hex } from 'viem'

import type { BatchResult, MultiSigTransactionRequest } from '../../models/MultiSigs'
import { signedBatchCalls, signedBatchMode, unreadableBatch } from '../../utils/batchSessionKeyGrant'

export type WalletEvent = {
  eventName: string
  args: { txHash?: Hex; txnNonce?: bigint; successes?: boolean[]; returnData?: Hex[] }
}

// The logs hold batchResults for a best-effort batch only.
export type ExecutionResult = { success: boolean; batchResults?: BatchResult[] }

// TransactionFailed is what wallets older than TxFailure emit.
const isOutcome = (e: WalletEvent) => ['TransactionExecuted', 'TxFailure', 'TransactionFailed'].includes(e.eventName)

// `events`: the wallet's own, in log order, up to the end of the execution. The
// last outcome is the execution's, or the last one at `nonce` when it is given.
// null when the logs hold none.
export const loggedResult = (events: WalletEvent[], nonce?: bigint): ExecutionResult | null => {
  const before = events.slice().reverse()
  const at = before.findIndex((e) => isOutcome(e) && (nonce === undefined || e.args.txnNonce === nonce))
  if (at < 0) return null
  // A batch logs its steps inside the call, under the wallet's nonce of that
  // moment rather than a schedule's. An earlier execution's outcome ends the
  // search.
  const inside = before.slice(at + 1)
  const end = inside.findIndex((e) => isOutcome(e) || e.eventName === 'ScheduledTransactionExecuted')
  const batch = (end < 0 ? inside : inside.slice(0, end)).find((e) => e.eventName === 'MultiRequestExecuted')
  return {
    success: before[at]!.eventName === 'TransactionExecuted',
    batchResults: batch?.args.successes?.map((success, i) => ({
      success,
      returnData: batch.args.returnData?.[i] ?? '0x'
    }))
  }
}

// The result to record for a request. An atomic batch logs no steps and ran
// them all or nothing, so any logged with it are those of a batch a step ran.
// A batch call that cannot be read gets no step results.
export const recordedResult = (
  row: Pick<MultiSigTransactionRequest, 'multiSigAddress' | 'request'>,
  logged: ExecutionResult
): ExecutionResult => {
  const atomic = signedBatchMode(row) === 'atomic'
  const batchResults = unreadableBatch(row)
    ? undefined
    : !atomic
      ? logged.batchResults
      : logged.success
        ? signedBatchCalls(row)?.map(() => ({ success: true, returnData: '0x' as const }))
        : undefined
  return { success: logged.success, ...(batchResults != null ? { batchResults } : {}) }
}
