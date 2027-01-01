import { and, eq, sql, type SQL } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../../../lib/db/neon'
import { multisigRequests } from '../../../lib/db/schema'
import { rowToMultiSigRequest } from '../../../lib/db/mappers'
import { clearRequestSignatures, ensureUserId, recordRequestSignature } from '../../../lib/db/users'
import { cascadeInvalidate, type CascadeResult } from '../../../lib/api/cascade'
import { notifyThresholdReached } from '../../../lib/email/notifier'
import { explorerUrlForChain } from '../../../lib/notifications/chains'
import { notifyReadyToExecute } from '../../../lib/notifications/dispatcher'
import { trackTransactionExecuted, trackTransactionReset, trackTransactionSigned } from '../../../lib/channlize/events'
import { parseBody, parseIdParam, withSession, withVerifiedAsOwner } from '../../../lib/api/middleware'
import {
  checkSignaturesPatch,
  keepSignatureBlob,
  mayAskFor,
  resolveReader,
  withSignatureAccess,
  withWriterAccess
} from '../../../lib/api/signatureAccess'
import {
  cascadeScope,
  requestChainId,
  resolveRequestAccess,
  UNVERIFIED_MESSAGE,
  Verdict
} from '../../../lib/api/requestAccess'
import { checkSignatures, SIGNATURES_UNCHECKED_MESSAGE, type CheckedRow } from '../../../lib/api/signatureCheck'
import { findOwnExecution, withExecutionResult, writeExecutionRecord } from '../../../lib/api/recordExecution'
import {
  changedSignedField,
  hasStoredSignatures,
  keepSignedFields,
  signedFieldMessage
} from '../../../lib/api/signedFields'
import { mergeIntoRequest, requestChanges, signaturesUnchanged, txnNonceColumn } from '../../../lib/api/requestWrite'
import { changesStoredCall, storedCallError } from '../../../lib/api/storedCall'
import { recordScheduledExecutions } from '../../../lib/api/recordScheduled'
import { findWalletRow } from '../../../lib/db/walletRows'
import {
  checkAddedSignatures,
  UNCHECKED_SIGNATURE_MESSAGE,
  WRONG_CHAIN_SIGNATURE_MESSAGE
} from '../../../lib/api/signatureChain'
import { listOf, signatureArraysError } from '../../../lib/api/signatureArrays'

// Per-request endpoints under /api/multisig-requests/[id]:
//   GET    getMultiSigRequestById     (public read; returns {content: [row]},
//                                     raw signatures for owners only)
//   PATCH  updateMultiSigRequest     (session required)
//   DELETE deleteMultiSigRequest     (session required)
//
// `getMultiSigRequestById` is public so the detail view can render before
// sign-in; mutations still go through `withSession`. Each handler pulls the
// captured id from req.query so the wrappers stay uniform with the rest of
// the API.

const getHandler = async (req: NextApiRequest, res: NextApiResponse) => {
  const id = parseIdParam(req)
  if (id == null) return res.status(400).json({ message: 'Missing request id' })
  const reader = await resolveReader(req)
  if (!reader.ok) return res.status(reader.status).json({ message: reader.message })
  const db = getDb()
  const rows = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  if (rows.length === 0) return res.status(404).json({ message: 'Data not found' })
  // Raw signatures only for the wallet's owners (see signatureAccess.ts).
  const verdict: Verdict = mayAskFor(reader.caller, rows[0].multiSigAddress)
    ? (await resolveRequestAccess(rows[0], reader.caller.address)).verdict
    : 'not-owner'
  // The other queued requests are read with it: an identical one decides which
  // of them a scheduled run belongs to.
  let row = rows[0]
  if (verdict === 'owner' && !row.isExecuted && !row.isCancelled) {
    const queued = await db
      .select()
      .from(multisigRequests)
      .where(and(eq(multisigRequests.multiSigAddress, row.multiSigAddress), eq(multisigRequests.isActive, true)))
    // The reader was checked on this request's chain only.
    const chainId = requestChainId(row.request)
    const current = await recordScheduledExecutions(
      row.multiSigAddress,
      queued.filter((entry) => requestChainId(entry.request) === chainId),
      id
    )
    row = current.find((entry) => entry.id === id) ?? row
  }
  const checks = verdict === 'owner' ? await checkSignatures(row.multiSigAddress, [row as CheckedRow]) : {}
  return res.status(200).json({
    message: verdict === 'unknown' ? UNVERIFIED_MESSAGE : 'Data retrieved',
    content: [withSignatureAccess(rowToMultiSigRequest(row), verdict, checks[row.id])]
  })
}

const patchHandler = withVerifiedAsOwner(parseIdParam, async (req, res, callerAddress, id, access) => {
  const db = getDb()
  const existingRows = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  if (existingRows.length === 0) {
    return res.status(404).json({ message: 'Data not found' })
  }
  const existing = existingRows[0]
  const sent = parseBody(req) as Record<string, unknown>
  // Whoever records their own execution, the logs say how it went. That covers
  // an account it removed that still counts as an owner for the moment.
  const execution = access.execution ?? (await findOwnExecution(sent, existing, callerAddress))?.execution
  const patch = execution ? withExecutionResult(sent, execution) : sent

  // The chain is fixed when the request is created: ownership is checked on it.
  const changes = patch.request as { chainId?: unknown } | null | undefined
  if (
    changes != null &&
    typeof changes === 'object' &&
    'chainId' in changes &&
    changes.chainId !== (existing.request as { chainId?: unknown }).chainId
  ) {
    return res.status(409).json({ message: 'The chain of a request cannot be changed' })
  }

  const signatureError = signatureArraysError(patch, existing)
  if (signatureError != null) return res.status(400).json({ message: signatureError })

  // State-machine guards. Once a request is cancelled or executed, those
  // flags are terminal — letting callers flip them off lets a stale
  // (cached) client resurrect a row the rest of the system considers
  // closed. 409 matches the convention used by /cancel on executed rows.
  const nextExecuted = (patch.isExecuted as boolean) ?? existing.isExecuted
  const nextCancelled = (patch.isCancelled as boolean) ?? existing.isCancelled
  const nextSuccessful = (patch.isSuccessful as boolean) ?? (patch.isSuccess as boolean) ?? existing.isSuccessful
  if (existing.isCancelled && patch.isCancelled === false) {
    return res.status(409).json({ message: 'Cannot un-cancel a cancelled request' })
  }
  if (existing.isExecuted && patch.isExecuted === false) {
    return res.status(409).json({ message: 'Cannot un-execute an executed request' })
  }
  if (existing.isSuccessful && patch.isSuccessful === false) {
    return res.status(409).json({ message: 'Cannot un-success a successful request' })
  }
  // Successful → failed would un-success too; caught above when existing is
  // already successful. Failed → successful is a legitimate correction so
  // we don't block it.

  // Signatures only grow, or drop to [] on a reset. A client working from a
  // redacted read (signatures: []) would otherwise wipe the stored ones when
  // it appends its own vote.
  const signaturesError = checkSignaturesPatch(existing, patch)
  if (signaturesError != null) return res.status(409).json({ message: signaturesError })
  let nextRequest = keepSignatureBlob(existing, patch)
  // What the stored signatures cover is fixed until a reset, which is a request
  // of its own: not even a patch that clears or adds signatures may change it.
  const signedChange = changedSignedField(existing.request, nextRequest)
  if (hasStoredSignatures(existing)) {
    if (signedChange != null) return res.status(409).json({ message: signedFieldMessage(signedChange) })
    nextRequest = keepSignedFields(existing.request, nextRequest)
  }
  // Checked only when the call changes, so a row stored before these rules can
  // still be signed, recorded as executed and cancelled.
  const callError = changesStoredCall(existing.request, nextRequest) ? storedCallError(nextRequest) : null
  if (callError != null) return res.status(400).json({ message: callError })

  // A row can hold something else than an array: it holds no signature.
  const storedSignatures = listOf(existing.signatures)

  // Signatures appended by this patch have to be made for the request's chain.
  if (Array.isArray(patch.signatures)) {
    const signers = listOf<unknown>(patch.ownerSigners ?? existing.ownerSigners)
    const stored = storedSignatures.length
    const added = (patch.signatures as unknown[])
      .slice(stored)
      .map((signature, i) => ({ signature, signer: signers[stored + i] }))
    const verdict = await checkAddedSignatures(
      existing.multiSigAddress,
      nextRequest,
      // The nonce as this patch leaves it, not the column as it was read.
      txnNonceColumn(nextRequest),
      added
    )
    if (verdict === 'mismatch') return res.status(400).json({ message: WRONG_CHAIN_SIGNATURE_MESSAGE })
    if (verdict === 'unknown') return res.status(503).json({ message: UNCHECKED_SIGNATURE_MESSAGE, retryable: true })
  }

  const execFlipped = nextExecuted && !existing.isExecuted
  const signaturesReset =
    Array.isArray(patch.signatures) && (patch.signatures as unknown[]).length === 0 && storedSignatures.length > 0
  const newSignatureCount = Array.isArray(patch.signatures) ? (patch.signatures as unknown[]).length : null
  const signatureAdded = newSignatureCount != null && newSignatureCount > storedSignatures.length
  // A reset of signatures the chain no longer accepts invalidates nothing else.
  let outdated = false
  if (signaturesReset && !execFlipped) {
    const check = (await checkSignatures(existing.multiSigAddress, [existing as CheckedRow], access.chainId))[id]
    if (check?.status === 'unknown')
      return res.status(503).json({ message: SIGNATURES_UNCHECKED_MESSAGE, retryable: true })
    outdated = check != null
  }
  // The caller is the user behind an added signature or the execution.
  const callerUserId = execFlipped || signatureAdded ? await ensureUserId(callerAddress) : null

  // An edit of those fields is only written if the row is still unsigned: a
  // signature may have been stored since it was read.
  const stillUnsigned =
    signedChange == null
      ? undefined
      : sql`${multisigRequests.signatures} = '[]'::jsonb and coalesce(${multisigRequests.request}->>'signatures', '') in ('', '0x')`
  // Only what the patch changes is written: anything else keeps what it holds by
  // then, a signature stored or a cancel made since the read included. Clients
  // send back whole records, so a value that matches the read is not a change.
  const writesSignatures = patch.signatures != null
  const changed = requestChanges(existing.request, nextRequest, writesSignatures)
  const flag = <K extends 'dateExecuted' | 'isExecuted' | 'isSuccessful' | 'isActive' | 'isCancelled'>(
    column: K,
    value: unknown
  ) => (value == null || value === existing[column] ? {} : { [column]: value })
  const named = <K extends string, V>(column: K, value: V | null | undefined) =>
    (value == null ? {} : { [column]: value }) as { [key in K]?: V }
  const columns = {
    ...(Object.keys(changed).length > 0 ? { request: mergeIntoRequest(changed) } : {}),
    ...('txnNonce' in changed ? { txnNonce: txnNonceColumn(nextRequest) } : {}),
    ...named('signatures', patch.signatures as string[] | undefined),
    ...named('ownerSigners', patch.ownerSigners as string[] | undefined),
    ...flag('dateExecuted', patch.dateExecuted),
    ...flag('isExecuted', patch.isExecuted),
    ...flag('isSuccessful', patch.isSuccessful ?? patch.isSuccess),
    ...flag('isActive', patch.isActive),
    ...flag('isCancelled', patch.isCancelled),
    ...named('executedByUserId', execFlipped ? callerUserId : null)
  }
  // Signatures and edits of what they cover are refused when either changed
  // since the read: the later of two such writes has to reload.
  const unchanged =
    writesSignatures || patch.ownerSigners != null || signedChange != null ? signaturesUnchanged(existing) : undefined
  if (Object.keys(columns).length > 0) {
    const write = (unrecorded?: SQL) =>
      db
        .update(multisigRequests)
        .set(columns)
        .where(and(eq(multisigRequests.id, id), stillUnsigned, unchanged, unrecorded))
        .returning({ id: multisigRequests.id })
    // A non-owner's record also holds only while no other request has it.
    const written = access.execution
      ? await writeExecutionRecord(
          String((nextRequest as Record<string, unknown>).executionTxHash),
          existing,
          write
        )
      : await write()
    if (written.length === 0) {
      return res.status(409).json({ message: 'The request changed while it was being saved. Reload it and try again.' })
    }
  }

  if (signaturesReset) await clearRequestSignatures(id)
  else if (signatureAdded && callerUserId != null) await recordRequestSignature(id, callerUserId)

  // Server-side cascade invalidation. The client previously ran the
  // Zustand-only cancelStaleRequests; now we mirror the invalidation
  // server-side so other clients pick it up on their next refresh.
  // Triggers:
  //   - isExecuted flipped false→true: success or fail depending on
  //     isSuccessful. cancelledBy stays '' for the source row (it's the
  //     actor, not the recipient of a cascade).
  //   - signatures dropped to [] while existing had any: a reset
  //     carried through PATCH (the dedicated /reset endpoint also runs
  //     cascade; this catches PATCH-based resets too).
  let cascade: CascadeResult = outdated ? { cancelledIds: [], skipped: 'stale' } : { cancelledIds: [] }
  if (execFlipped || (signaturesReset && !outdated)) {
    const scope = await cascadeScope(existing, access, callerAddress)
    cascade = await cascadeInvalidate(
      {
        id: existing.id,
        multiSigAddress: existing.multiSigAddress,
        txnNonce: existing.txnNonce ?? null,
        // The stored call, never one sent with this patch: only the execution
        // hash comes from the caller, and it is checked against the chain.
        request: {
          ...(existing.request as Record<string, unknown>),
          executionTxHash: (nextRequest as Record<string, unknown>).executionTxHash
        }
      },
      execFlipped ? (nextSuccessful ? 'executed' : 'failed') : 'reset',
      (await findWalletRow(existing.multiSigAddress, scope.chainId))?.nonce ?? null,
      scope
    )
  }

  if (execFlipped) {
    await trackTransactionExecuted({
      requestId: id,
      multiSigAddress: existing.multiSigAddress,
      isSuccessful: Boolean(nextSuccessful)
    })
  } else if (signaturesReset) {
    await trackTransactionReset({
      requestId: id,
      multiSigAddress: existing.multiSigAddress,
      previousSignatureCount: storedSignatures.length
    })
  } else if (newSignatureCount != null && newSignatureCount > storedSignatures.length) {
    await trackTransactionSigned({
      requestId: id,
      multiSigAddress: existing.multiSigAddress,
      signatureCount: newSignatureCount
    })
  }

  // "Ready to execute" email: only on the signature update that crosses the
  // wallet threshold, so later signatures don't re-send it. Best-effort; the
  // wallet lookup is one indexed read and the sends run detached.
  if (!execFlipped && !signaturesReset && newSignatureCount != null && newSignatureCount > storedSignatures.length) {
    const wallet = await findWalletRow(existing.multiSigAddress, access.chainId)
    if (wallet != null && storedSignatures.length < wallet.threshold && newSignatureCount >= wallet.threshold) {
      void notifyThresholdReached(
        {
          multiSigAddress: existing.multiSigAddress,
          multiSigName: wallet.name ?? null,
          chainName: wallet.chainName ?? null,
          owners: (wallet.owners ?? []) as string[],
          threshold: wallet.threshold
        },
        {
          requestId: id,
          description: existing.description,
          submitter: existing.submitter,
          signatureCount: newSignatureCount,
          ownerSigners: []
        }
      ).catch((e) => {
        console.error('email notification failed', (e as Error).message)
      })
      void notifyReadyToExecute({
        request: rowToMultiSigRequest({ ...existing, signatures: patch.signatures as string[] }),
        chainId: wallet.chainId,
        chainName: wallet.chainName ?? null,
        threshold: wallet.threshold,
        explorerUrl: explorerUrlForChain(wallet.chainId)
      }).catch((e) => {
        console.error('chat notification failed', (e as Error).message)
      })
    }
  }

  const updated = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  return res.status(200).json({
    message: 'Data updated',
    content: withWriterAccess(rowToMultiSigRequest(updated[0]), access),
    cascade
  })
}, { apiKeyScope: 'sign', alsoAllow: (req, row, address) => findOwnExecution(parseBody(req), row, address) })

const deleteHandler = withVerifiedAsOwner(parseIdParam, async (_req, res, _address, id) => {
  // Delete does NOT cascade — it is the explicit "gone" verb and wipes the
  // row from Neon. The owner check is enough.
  const db = getDb()
  await db.delete(multisigRequests).where(eq(multisigRequests.id, id))
  return res.status(200).json({
    message: 'Data deleted',
    content: 'Ref deleted'
  })
}, { apiKeyScope: 'manage' })

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === 'GET') return getHandler(req, res)
  if (req.method === 'PATCH') return patchHandler(req, res)
  if (req.method === 'DELETE') return deleteHandler(req, res)
  res.setHeader('Allow', 'GET, PATCH, DELETE')
  return res.status(405).json({ message: 'Method not allowed' })
}

export default handler
