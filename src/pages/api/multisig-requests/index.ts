import { and, desc, eq, sql } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../../../lib/db/neon'
import { multisigRequests, multisigWallets } from '../../../lib/db/schema'
import { rowToMultiSigRequest } from '../../../lib/db/mappers'
import { ensureUserId, recordRequestSignature } from '../../../lib/db/users'
import { parseBody, parseQueryString, withSession, withVerifiedAs } from '../../../lib/api/middleware'
import { resolveReader, withSignatureAccess } from '../../../lib/api/signatureAccess'
import { explorerUrlForChain } from '../../../lib/notifications/chains'
import { notifyNewRequest, notifyReadyToExecute } from '../../../lib/notifications/dispatcher'
import { notifyNeedsSignature, notifyThresholdReached } from '../../../lib/email/notifier'
import { trackTransactionCreated } from '../../../lib/channlize/events'
import { pinnedNonceNumeric } from '../../../lib/api/cascade'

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
// After a successful insert, the handler fires notifyNewRequest (Slack /
// Discord / Telegram fan-out) via void .catch — fire-and-forget so
// notification latency and failures never block the user's request-create
// response, matching the `app_uninstalled` cleanup pattern at
// src/pages/api/slack/events.ts:59-66. The wallet row's chainId +
// threshold + chainName feed the notification payload; the request row
// has no chain context of its own (verified in the schema — column is
// deliberately absent).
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

    // A pinned nonce is a plain non-negative integer; anything else would
    // break the numeric queue ordering and the cascade.
    const pinnedNonce = (doc.request as Record<string, unknown> | undefined)?.txnNonce ?? doc.txnNonce
    if (pinnedNonce != null && pinnedNonce !== '' && (typeof pinnedNonce !== 'string' || !/^\d+$/.test(pinnedNonce))) {
      return res.status(400).json({ message: 'txnNonce must be a non-negative integer string' })
    }

    const wallets = await db
      .select({
        allowOnlyOwnerRequest: multisigWallets.allowOnlyOwnerRequest,
        owners: multisigWallets.owners,
        chainId: multisigWallets.chainId,
        chainName: multisigWallets.chainName,
        name: multisigWallets.name,
        threshold: multisigWallets.threshold
      })
      .from(multisigWallets)
      .where(sql`LOWER(${multisigWallets.address}) = LOWER(${String(doc.multiSigAddress)})`)
      .orderBy(desc(multisigWallets.id))
      .limit(1)
    const walletRow = wallets[0]
    if (walletRow != null && walletRow.allowOnlyOwnerRequest) {
      const owners = (walletRow.owners ?? []).map((o: string) => o.toLowerCase())
      if (owners.length > 0 && !owners.includes(String(doc.submitter ?? '').toLowerCase())) {
        return res.status(403).json({ message: 'This wallet only accepts requests from its owners' })
      }
    }

    const submitterUserId = await ensureUserId(callerAddress)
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
        dateExecuted: (doc.dateExecuted as string) ?? '',
        isActive: (doc.isActive as boolean) ?? true,
        isExecuted: (doc.isExecuted as boolean) ?? false,
        isCancelled: (doc.isCancelled as boolean) ?? false,
        isConfirmed: (doc.isConfirmed as boolean) ?? false,
        isSuccessful: (doc.isSuccessful as boolean) ?? false,
        // Pin the queue column when the request was built against an explicit
        // txnNonce (Extended wallets). Empty/undefined becomes NULL — unpinned
        // requests whose effective nonce resolves to the wallet's current
        // nonce at read time.
        txnNonce: (() => {
          const fromRequest = (doc.request as Record<string, unknown> | undefined)?.txnNonce
          if (typeof fromRequest === 'string' && fromRequest !== '') return fromRequest
          if (typeof doc.txnNonce === 'string' && doc.txnNonce !== '') return doc.txnNonce
          return null
        })(),
        dateCancelled: '',
        cancelledBy: '',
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
        chainId: walletRow?.chainId ?? null,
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
        dateExecuted: (doc.dateExecuted as string) ?? '',
        isActive: (doc.isActive as boolean) ?? true,
        isExecuted: (doc.isExecuted as boolean) ?? false,
        isCancelled: (doc.isCancelled as boolean) ?? false,
        isConfirmed: (doc.isConfirmed as boolean) ?? false,
        isSuccessful: (doc.isSuccessful as boolean) ?? false,
        txnNonce: ((doc.request as Record<string, unknown> | undefined)?.txnNonce as string | null) ?? null,
        dateCancelled: '',
        cancelledBy: '',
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
  // LEFT JOIN reads the wallet nonce in the same query so the list view
  // can show a "Next" badge without a second round-trip. The join is
  // LOWER-case-insensitive because users paste addresses mixed-case.
  const rows = await db
    .select({
      request: multisigRequests,
      walletNonce: multisigWallets.nonce,
      walletOwners: multisigWallets.owners
    })
    .from(multisigRequests)
    .leftJoin(multisigWallets, sql`LOWER(${multisigWallets.address}) = LOWER(${multisigRequests.multiSigAddress})`)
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
  return res.status(200).json({
    message: 'Data retrieved',
    // Raw signatures only for the wallet's owners (see signatureAccess.ts).
    content: rows.map((row) => withSignatureAccess(rowToMultiSigRequest(row.request), reader.caller, row.walletOwners)),
    walletNonce: rows[0]?.walletNonce ?? null
  })
}

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === 'GET') return listHandler(req, res)
  if (req.method === 'POST') return createHandler(req, res)
  res.setHeader('Allow', 'GET, POST')
  return res.status(405).json({ message: 'Method not allowed' })
}

export default handler
