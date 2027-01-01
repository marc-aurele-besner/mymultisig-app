// Cascade invalidation. When a request is reset, executed (success or
// failure), or manually cancelled, other active requests in the same wallet
// have their signatures wiped and are marked cancelled. This is the on-chain
// queue semantics that the issue requests: "Auto reset all requests
// signatures if one request is reset or fail in queue."
//
// Implementation: a single UPDATE…RETURNING scoped to the same wallet
// address (case-insensitive), with the cascade predicate inlined as
// SQL. This is atomic, bounded by the (multi_sig_address, is_active)
// index, and avoids the round-trip-plus-JS-filter alternative that
// would race against concurrent cascades. UserOp requests are left out on
// both sides (they use the EntryPoint nonce, not the wallet's transaction
// nonce): none is cancelled, and none cancels another request.
//
// Execution ('executed' / 'failed' — a TxFailure still consumes the nonce):
//   every other request is cancelled. Executing at effective nonce E moves
//   the wallet nonce past E, so requests pinned at or below E and unpinned
//   requests (signed at a wallet nonce no higher than E) can never execute;
//   requests pinned above E are reset so owners re-confirm the queue.
//   An execution through the timelock (executeScheduled) moves no nonce, so it
//   cancels nothing. The server reads that from the chain (see timelock.ts),
//   and cancels nothing either when the chain cannot be read.
//
// Under every trigger a request whose timelock schedule is live on chain is
// left alone: it can still run. So is one whose schedule has run (see
// recordScheduled.ts), and one whose schedule cannot be read.
//
// Reset / manual cancel (nothing changed on-chain):
//   - Unpinned source (effective nonce = walletNonce): every other unpinned
//     request and everything pinned above the wallet nonce — the issue's
//     "all requests in queue after it" semantic.
//   - Pinned source: requests pinned strictly above the source's nonce.
//     Unpinned requests are kept: they execute at the wallet's current
//     nonce, not at the pinned slot.
//
// txn_nonce is a TEXT column, so nonces are compared through
// pinnedNonceNumeric (numeric cast) — a text comparison would rank '10'
// below '9'.

import { and, eq, inArray, isNull, notInArray, or, sql, SQL } from 'drizzle-orm'

import { getDb } from '../db/neon'
import { multisigRequests, requestSignatures } from '../db/schema'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'
import { executionPath, scheduledIds } from './timelock'

export type CascadeTrigger = 'executed' | 'failed' | 'reset' | 'cancelled'

export type CascadeResult = {
  cancelledIds: string[]
  // Why an execution, or a reset of outdated signatures, cancelled nothing.
  skipped?: 'timelock' | 'unverified' | 'stale'
}

export type CascadeSource = {
  id: string
  multiSigAddress: string
  txnNonce: string | null | undefined
  // The stored call, never one sent by the caller: its mode says whether the
  // request cascades at all. An execution trigger adds its executionTxHash.
  request: unknown
}

const DIGITS = /^\d+$/

// The stored `request` JSON with the combined signature blob emptied. A write
// that clears the signature columns must clear it too: the signatures in the
// blob stay valid on-chain while the nonce has not moved.
export const requestWithoutBlob = (): SQL => sql`${multisigRequests.request} || '{"signatures":""}'::jsonb`

// txn_nonce as a number, or NULL when unpinned (or not a plain integer).
export const pinnedNonceNumeric = (): SQL =>
  sql`(CASE WHEN ${multisigRequests.txnNonce} ~ '^[0-9]+$' THEN (${multisigRequests.txnNonce})::numeric END)`

const isPinned = (txnNonce: string | null | undefined): txnNonce is string => txnNonce != null && DIGITS.test(txnNonce)

// The cascade a request's stored state calls for: executed (or failed),
// cancelled, or reset (live but with no signatures left). null for a live
// request that still holds signatures.
export const triggerFromState = (source: {
  isExecuted: boolean
  isSuccessful: boolean
  isCancelled: boolean
  signatures: string[]
}): CascadeTrigger | null => {
  if (source.isExecuted) return source.isSuccessful ? 'executed' : 'failed'
  if (source.isCancelled) return 'cancelled'
  if ((source.signatures ?? []).length === 0) return 'reset'
  return null
}

export const cascadePredicate = (source: CascadeSource, trigger: CascadeTrigger, walletNonce: string): SQL => {
  // Execution consumes the source nonce (and, on Extended wallets, every
  // nonce below a pinned one), so nothing else in the queue survives as-is.
  if (trigger === 'executed' || trigger === 'failed') return sql`TRUE`
  if (isPinned(source.txnNonce)) return sql`${pinnedNonceNumeric()} > ${source.txnNonce}::numeric`
  // or() parenthesises its terms, which and() in cascadeInvalidate does not do
  // for a raw fragment: the OR must stay inside the wallet's own conditions.
  return or(isNull(multisigRequests.txnNonce), sql`${pinnedNonceNumeric()} > ${walletNonce}::numeric`) as SQL
}

// Which of the wallet's requests a cascade may touch: those of the source's
// chain, plus rows with no chain only when the caller owns the wallet wherever
// it is deployed. A null chainId means the caller was checked on all of them.
export type CascadeScope = { chainId: number | null; includeUntagged: boolean }

export const chainPredicate = ({ chainId, includeUntagged }: CascadeScope): SQL | undefined => {
  if (chainId == null) return undefined
  const column = sql`(${multisigRequests.request}->>'chainId')`
  const tagged = sql`${column} = ${String(chainId)}`
  return includeUntagged ? sql`(${tagged} OR ${column} is null)` : tagged
}

export const cascadeInvalidate = async (
  source: CascadeSource,
  trigger: CascadeTrigger,
  walletNonce: number | bigint | null,
  scope: CascadeScope
): Promise<CascadeResult> => {
  // A UserOp uses the EntryPoint nonce: whatever happens to it, the wallet
  // nonce the other requests are signed at is not its business.
  if ((source.request as MultiSigExecTransactionArgs).mode === 'userop') return { cancelledIds: [] }

  if (trigger === 'executed' || trigger === 'failed') {
    const path = await executionPath(
      source.multiSigAddress,
      source.request as MultiSigExecTransactionArgs,
      scope.chainId
    )
    if (path !== 'direct') return { cancelledIds: [], skipped: path }
  }

  const db = getDb()
  const walletNonceStr = walletNonce != null ? String(walletNonce) : '0'
  const targets = and(
    sql`LOWER(${multisigRequests.multiSigAddress}) = LOWER(${source.multiSigAddress})`,
    eq(multisigRequests.isActive, true),
    eq(multisigRequests.isExecuted, false),
    eq(multisigRequests.isCancelled, false),
    sql`(${multisigRequests.id}) <> ${source.id}`,
    // UserOps use the EntryPoint nonce — exclude from wallet-nonce cascade.
    sql`(${multisigRequests.request}->>'mode') IS DISTINCT FROM 'userop'`,
    chainPredicate(scope),
    cascadePredicate(source, trigger, walletNonceStr)
  )

  const candidates = await db.select().from(multisigRequests).where(targets)
  if (candidates.length === 0) return { cancelledIds: [] }
  const scheduled = await scheduledIds(
    source.multiSigAddress,
    candidates.map((row) => ({
      id: row.id,
      request: row.request as unknown as MultiSigExecTransactionArgs,
      signatures: row.signatures,
      ownerSigners: row.ownerSigners as `0x${string}`[]
    }))
  )

  const cancelled = await db
    .update(multisigRequests)
    .set({
      request: requestWithoutBlob(),
      signatures: [],
      ownerSigners: [],
      isActive: false,
      isCancelled: true,
      cancelledBy: 'cascade',
      dateCancelled: new Date().toISOString()
    })
    .where(scheduled.length > 0 ? and(targets, notInArray(multisigRequests.id, scheduled)) : targets)
    .returning({ id: multisigRequests.id })

  // The cancelled rows lost their signatures, so their signer links go too.
  const cancelledIds = cancelled.map((row) => row.id)
  if (cancelledIds.length > 0) {
    try {
      await db.delete(requestSignatures).where(inArray(requestSignatures.requestId, cancelledIds))
    } catch (e) {
      console.error('cascade signature cleanup failed', (e as Error).message)
    }
  }

  return { cancelledIds }
}
