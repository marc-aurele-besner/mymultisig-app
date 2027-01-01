import { and, eq, sql } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../../../lib/db/neon'
import { multisigRequests } from '../../../lib/db/schema'
import { rowToMultiSigRequest } from '../../../lib/db/mappers'
import { ensureUserId, recordRequestSignature } from '../../../lib/db/users'
import { parseBody, parseQueryString, withSession, withVerifiedAs } from '../../../lib/api/middleware'
import { mayAskFor, resolveReader, withSignatureAccess } from '../../../lib/api/signatureAccess'
import {
  ownerEverywhere,
  requestChainId,
  resolveRequestAccess,
  UNVERIFIED_MESSAGE,
  Verdict
} from '../../../lib/api/requestAccess'
import { isServerChainId } from '../../../lib/chain/rpc'
import { checkSignatures, type CheckedRow } from '../../../lib/api/signatureCheck'
import { recordScheduledExecutions } from '../../../lib/api/recordScheduled'
import { findWalletRow, findWalletRows } from '../../../lib/db/walletRows'
import { explorerUrlForChain } from '../../../lib/notifications/chains'
import { notifyNewRequest, notifyReadyToExecute } from '../../../lib/notifications/dispatcher'
import { notifyNeedsSignature, notifyThresholdReached } from '../../../lib/email/notifier'
import { trackTransactionCreated } from '../../../lib/channlize/events'
import { pinnedNonceNumeric } from '../../../lib/api/cascade'
import { isPinnedNonce, storedCallError } from '../../../lib/api/storedCall'
import { txnNonceColumn } from '../../../lib/api/requestWrite'
import {
  checkAddedSignatures,
  UNCHECKED_SIGNATURE_MESSAGE,
  WRONG_CHAIN_SIGNATURE_MESSAGE
} from '../../../lib/api/signatureChain'
import { signatureArraysError } from '../../../lib/api/signatureArrays'

// Dedicated endpoints for multisig transaction requests:
//   POST /api/multisig-requests         addMultiSigRequest
//   GET  /api/multisig-requests?…       getMultiSigRequests   (public read;
//                                       raw signatures for owners only)
//
// `addMultiSigRequest` requires the SIWE session to match the body-claimed
// `submitter`. The 403 for `allow_only_owner_request` (extended wallets that
// only accept requests from their owners) lives inside the handler because it
// needs a fresh wallet row.
//
// `request.chainId` names the chain the request belongs to and is fixed from
// here on. Clients that do not send it are handled like older rows (see
// requestAccess.ts).
//
// After a successful insert, the handler fires notifyNewRequest (Slack /
// Discord / Telegram fan-out) via void .catch — fire-and-forget so
// notification latency and failures never block the user's request-create
// response, matching the `app_uninstalled` cleanup pattern at
// src/pages/api/slack/events.ts:59-66. The wallet row's chainId +
// threshold + chainName feed the notification payload.
const createHandler = withVerifiedAs(
  (req) => (parseBody(req) as { submitter?: string }).submitter,
  async (req, res, callerAddress) => {
    const db = getDb()
    const body = parseBody(req) as Record<string, unknown>
    const doc: Record<string, unknown> = { ...body }

    // Reject garbage UUIDs from clients that don't know the column is UUID.
    // The column would 500 on a non-UUID insert otherwise.
    if (
      doc.id != null &&
      (typeof doc.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(doc.id))
    ) {
      return res.status(400).json({ message: 'id must be a UUID' })
    }

    // The queue column can be filled from beside the request: anything but a
    // plain integer would break the numeric ordering and the cascade.
    if (!isPinnedNonce(doc.txnNonce)) {
      return res.status(400).json({ message: 'txnNonce must be a uint96 as a decimal string' })
    }
    // null is stored as absent: an empty list.
    const signatureError = signatureArraysError({
      signatures: doc.signatures ?? undefined,
      ownerSigners: doc.ownerSigners ?? undefined
    })
    if (signatureError != null) return res.status(400).json({ message: signatureError })
    const callError = storedCallError(doc.request)
    if (callError != null) return res.status(400).json({ message: callError })

    const args = doc.request as Record<string, unknown>
    if ('chainId' in args && !isServerChainId(args.chainId)) {
      return res.status(400).json({ message: 'request.chainId must be a supported chain id' })
    }
    const chainId = requestChainId(args)
    // Only recording an execution adds these.
    delete args.executionTxHash
    delete args.batchResults
    delete args.userOpReceipt
    // Nor is it scheduled yet. An owner records that with PATCH.
    delete args.scheduledNonce

    const walletRow = await findWalletRow(String(doc.multiSigAddress), chainId)
    // A row saved for the request's chain decides the owners-only policy. Without
    // one, or when no chain is named, any row saved for the address turns it on.
    const policyRows =
      chainId != null && walletRow != null ? [walletRow] : await findWalletRows(String(doc.multiSigAddress))
    if (policyRows.some((row) => row.allowOnlyOwnerRequest)) {
      const { verdict } = await resolveRequestAccess(
        {
          multiSigAddress: String(doc.multiSigAddress),
          request: args,
          signatures: doc.signatures as string[] | undefined,
          txnNonce: txnNonceColumn(args)
        },
        callerAddress.toLowerCase()
      )
      if (verdict === 'unknown') return res.status(503).json({ message: UNVERIFIED_MESSAGE, retryable: true })
      if (verdict !== 'owner') {
        return res.status(403).json({ message: 'This wallet only accepts requests from its owners' })
      }
    }

    if (Array.isArray(doc.signatures)) {
      const signers = Array.isArray(doc.ownerSigners) ? (doc.ownerSigners as unknown[]) : []
      const checked = await checkAddedSignatures(
        String(doc.multiSigAddress),
        args,
        txnNonceColumn(args),
        doc.signatures.map((signature, i) => ({ signature, signer: signers[i] }))
      )
      if (checked === 'mismatch') return res.status(400).json({ message: WRONG_CHAIN_SIGNATURE_MESSAGE })
      if (checked === 'unknown')
        return res.status(503).json({ message: UNCHECKED_SIGNATURE_MESSAGE, retryable: true })
    }

    const submitterUserId = await ensureUserId(callerAddress)
    // A new request is open: whatever the body says, only the endpoints that
    // execute or cancel a request change these.
    const initialState = {
      dateExecuted: '',
      isActive: true,
      isExecuted: false,
      isCancelled: false,
      isConfirmed: false,
      isSuccessful: false,
      dateCancelled: '',
      cancelledBy: ''
    }
    const inserted = await db
      .insert(multisigRequests)
      .values({
        // Persist the client-supplied UUID when present (the browser generates
        // one optimistically so the new row appears in the list immediately).
        // Falls back to the column's uuid_generate_v4() default when missing.
        // Invalid UUIDs are rejected with 400 below before reaching this point.
        ...(typeof doc.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(doc.id)
          ? { id: doc.id }
          : {}),
        multiSigAddress: String(doc.multiSigAddress),
        request: doc.request as Record<string, unknown>,
        description: String(doc.description),
        submitter: String(doc.submitter),
        signatures: (doc.signatures as string[]) ?? [],
        ownerSigners: (doc.ownerSigners as string[]) ?? [],
        dateSubmitted: String(doc.dateSubmitted),
        ...initialState,
        // The queue column is the request's own nonce, the one that is signed:
        // a txnNonce sent beside the request is not stored.
        txnNonce: txnNonceColumn(args),
        submitterUserId
      })
      .returning({ id: multisigRequests.id })
    const insertedId = inserted[0]?.id

    // A submitter that signs while proposing is the request's first signer.
    if (insertedId != null && submitterUserId != null && ((doc.signatures as string[]) ?? []).length > 0) {
      await recordRequestSignature(insertedId, submitterUserId)
    }

    if (insertedId != null) {
      await trackTransactionCreated({
        requestId: insertedId,
        multiSigAddress: String(doc.multiSigAddress),
        chainId: chainId ?? walletRow?.chainId ?? null,
        submitter: String(doc.submitter),
        description: String(doc.description)
      })
    }

    // Fire the cross-cutting notifier. Best-effort — never blocks or
    // 5xx's the POST endpoint. Errors are caught and logged inside
    // notifyNewRequest itself; the catch here is a backstop for any
    // throw from the surrounding Promise.allSettled (shouldn't happen
    // but a defensive net costs nothing).
    if (insertedId != null && walletRow != null) {
      const persistedRequest = rowToMultiSigRequest({
        id: insertedId,
        multiSigAddress: String(doc.multiSigAddress),
        request: doc.request as Record<string, unknown>,
        description: String(doc.description),
        submitter: String(doc.submitter),
        signatures: (doc.signatures as string[]) ?? [],
        ownerSigners: (doc.ownerSigners as string[]) ?? [],
        dateSubmitted: String(doc.dateSubmitted),
        ...initialState,
        txnNonce: txnNonceColumn(args),
        createdAt: null
      } as any)
      const chatInput = {
        request: persistedRequest,
        chainId: walletRow.chainId,
        chainName: walletRow.chainName ?? null,
        threshold: walletRow.threshold,
        explorerUrl: explorerUrlForChain(walletRow.chainId)
      }
      // A request that is already at threshold on creation also gets the
      // "ready to execute" notice, posted after the new-request one so the
      // two land in order.
      const readyOnCreate = persistedRequest.signatures.length >= walletRow.threshold
      void notifyNewRequest(chatInput)
        .then(() => (readyOnCreate ? notifyReadyToExecute(chatInput) : undefined))
        .catch((e) => {
          console.error('chat notification failed', (e as Error).message)
        })

      // Email fan-out. A request that already meets the threshold on creation
      // (e.g. a 1-of-N wallet where the submitter signs) is ready to execute,
      // so owners get the ready email instead of a signature request.
      const emailWallet = {
        multiSigAddress: String(doc.multiSigAddress),
        multiSigName: walletRow.name ?? null,
        chainName: walletRow.chainName ?? null,
        owners: (walletRow.owners ?? []) as string[],
        threshold: walletRow.threshold
      }
      const emailRequest = {
        requestId: insertedId,
        description: String(doc.description),
        submitter: String(doc.submitter),
        signatureCount: ((doc.signatures as string[]) ?? []).length,
        ownerSigners: (doc.ownerSigners as string[]) ?? []
      }
      const thresholdMet = emailRequest.signatureCount >= walletRow.threshold
      const emailFanOut = thresholdMet
        ? notifyThresholdReached(emailWallet, emailRequest)
        : notifyNeedsSignature(emailWallet, emailRequest)
      void emailFanOut.catch((e) => {
        console.error('email notification failed', (e as Error).message)
      })
    }

    console.log('Add request done')
    return res.status(200).json({ message: 'Add request done', content: { id: insertedId ?? null } })
  },
  { apiKeyScope: 'propose', wallet: (req) => (parseBody(req) as { multiSigAddress?: string }).multiSigAddress }
)

const listHandler = async (req: NextApiRequest, res: NextApiResponse) => {
  const { multiSigAddress } = parseQueryString(req)
  if (multiSigAddress === '') {
    return res.status(400).json({ message: 'Missing multiSigAddress' })
  }
  const reader = await resolveReader(req)
  if (!reader.ok) return res.status(reader.status).json({ message: reader.message })
  const db = getDb()
  const rows = await db
    .select()
    .from(multisigRequests)
    .where(and(eq(multisigRequests.multiSigAddress, multiSigAddress), eq(multisigRequests.isActive, true)))
    // Queue ordering. UserOp requests (request.mode='userop') use the
    // EntryPoint nonce, not the wallet's transaction nonce — push them
    // to the end of the list. Then by effective nonce (pinned txn_nonce
    // ascending, NULLS LAST keeps unpinned requests — whose effective
    // nonce is the wallet nonce — at the top), then by submission time
    // as a tiebreaker.
    .orderBy(
      sql`(${multisigRequests.request}->>'mode') = 'userop' ASC`,
      multisigRequests.isCancelled,
      // Numeric, not text: '10' must sort after '9'.
      sql`${pinnedNonceNumeric()} ASC NULLS LAST`,
      multisigRequests.dateSubmitted
    )

  // One ownership check per chain named in the list, and one shared by all the
  // rows without a chain: never one per row. The single-request read also tries
  // the signatures of such a row.
  const verdicts = new Map<number | null, Promise<Verdict>>()
  const caller = mayAskFor(reader.caller, multiSigAddress) ? reader.caller : null
  const verdictFor = (chainId: number | null): Promise<Verdict> => {
    if (caller == null) return Promise.resolve('not-owner')
    let verdict = verdicts.get(chainId)
    if (verdict == null) {
      verdict =
        chainId == null
          ? ownerEverywhere(multiSigAddress.toLowerCase() as `0x${string}`, caller.address)
          : resolveRequestAccess({ multiSigAddress, request: { chainId } }, caller.address).then((a) => a.verdict)
      verdicts.set(chainId, verdict)
    }
    return verdict
  }
  // Raw signatures only for the wallet's owners (see signatureAccess.ts).
  const access = await Promise.all(rows.map((row) => verdictFor(requestChainId(row.request))))
  // Schedules run outside the request page are recorded before anything is judged.
  const current = await recordScheduledExecutions(
    multiSigAddress,
    rows.filter((_, i) => access[i] === 'owner')
  )
  const checks = await checkSignatures(multiSigAddress, current as CheckedRow[])
  const byId = new Map(current.map((row) => [row.id, row]))
  const content = rows.map((row, i) =>
    withSignatureAccess(rowToMultiSigRequest(byId.get(row.id) ?? row), access[i]!, checks[row.id])
  )

  // The wallet nonce lets the list view show a "Next" badge without a second
  // round-trip.
  const chainId = Number(parseQueryString(req).chainId)
  const walletRow =
    rows.length > 0 ? await findWalletRow(multiSigAddress, isServerChainId(chainId) ? chainId : null) : undefined
  return res.status(200).json({
    message: content.some((r) => r.signaturesUnverified) ? UNVERIFIED_MESSAGE : 'Data retrieved',
    content,
    walletNonce: walletRow?.nonce ?? null
  })
}

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === 'GET') return listHandler(req, res)
  if (req.method === 'POST') return createHandler(req, res)
  res.setHeader('Allow', 'GET, POST')
  return res.status(405).json({ message: 'Method not allowed' })
}

export default handler
