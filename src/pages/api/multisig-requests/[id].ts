import { desc, eq, sql } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../../../lib/db/neon'
import { multisigRequests, multisigWallets } from '../../../lib/db/schema'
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
  resolveReader,
  withSignatureAccess
} from '../../../lib/api/signatureAccess'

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
  const rows = await db
    .select({ request: multisigRequests, walletOwners: multisigWallets.owners })
    .from(multisigRequests)
    .leftJoin(multisigWallets, sql`LOWER(${multisigWallets.address}) = LOWER(${multisigRequests.multiSigAddress})`)
    .where(eq(multisigRequests.id, id))
    .orderBy(desc(multisigWallets.id))
    .limit(1)
  if (rows.length === 0) return res.status(404).json({ message: 'Data not found' })
  return res.status(200).json({
    message: 'Data retrieved',
    // Raw signatures only for the wallet's owners (see signatureAccess.ts).
    content: [withSignatureAccess(rowToMultiSigRequest(rows[0].request), reader.caller, rows[0].walletOwners)]
  })
}

const patchHandler = withVerifiedAsOwner(parseIdParam, async (req, res, callerAddress, id) => {
  const db = getDb()
  const existingRows = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  if (existingRows.length === 0) {
    return res.status(404).json({ message: 'Data not found' })
  }
  const existing = existingRows[0]
  const patch = parseBody(req) as Record<string, unknown>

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
  const nextRequest = keepSignatureBlob(existing, patch)

  const execFlipped = nextExecuted && !existing.isExecuted
  const signaturesReset =
    Array.isArray(patch.signatures) && (patch.signatures as unknown[]).length === 0 && existing.signatures.length > 0
  const newSignatureCount = Array.isArray(patch.signatures) ? (patch.signatures as unknown[]).length : null
  const signatureAdded = newSignatureCount != null && newSignatureCount > existing.signatures.length
  // The caller is the user behind an added signature or the execution.
  const callerUserId = execFlipped || signatureAdded ? await ensureUserId(callerAddress) : null

  await db
    .update(multisigRequests)
    .set({
      request: nextRequest,
      signatures: (patch.signatures as string[]) ?? existing.signatures ?? [],
      ownerSigners: (patch.ownerSigners as string[]) ?? existing.ownerSigners ?? [],
      dateExecuted: (patch.dateExecuted as string) ?? existing.dateExecuted ?? '',
      isExecuted: nextExecuted,
      isSuccessful: nextSuccessful,
      isActive: (patch.isActive as boolean) ?? existing.isActive ?? true,
      isCancelled: nextCancelled,
      ...(execFlipped && callerUserId != null ? { executedByUserId: callerUserId } : {})
    })
    .where(eq(multisigRequests.id, id))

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
  let cascade: CascadeResult = { cancelledIds: [] }
  if (execFlipped || signaturesReset) {
    const walletRows = await db
      .select({ nonce: multisigWallets.nonce })
      .from(multisigWallets)
      .leftJoin(multisigRequests, sql`LOWER(${multisigWallets.address}) = LOWER(${multisigRequests.multiSigAddress})`)
      .where(eq(multisigRequests.id, id))
      .limit(1)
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
      walletRows[0]?.nonce ?? null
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
      previousSignatureCount: existing.signatures.length
    })
  } else if (newSignatureCount != null && newSignatureCount > existing.signatures.length) {
    await trackTransactionSigned({
      requestId: id,
      multiSigAddress: existing.multiSigAddress,
      signatureCount: newSignatureCount
    })
  }

  // "Ready to execute" email: only on the signature update that crosses the
  // wallet threshold, so later signatures don't re-send it. Best-effort; the
  // wallet lookup is one indexed read and the sends run detached.
  if (!execFlipped && !signaturesReset && newSignatureCount != null && newSignatureCount > existing.signatures.length) {
    const walletRows = await db
      .select({
        name: multisigWallets.name,
        chainName: multisigWallets.chainName,
        owners: multisigWallets.owners,
        threshold: multisigWallets.threshold,
        chainId: multisigWallets.chainId
      })
      .from(multisigWallets)
      .where(sql`LOWER(${multisigWallets.address}) = LOWER(${existing.multiSigAddress})`)
      .orderBy(desc(multisigWallets.id))
      .limit(1)
    const wallet = walletRows[0]
    if (wallet != null && existing.signatures.length < wallet.threshold && newSignatureCount >= wallet.threshold) {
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
    content: rowToMultiSigRequest(updated[0]),
    cascade
  })
}, { apiKeyScope: 'sign' })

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
