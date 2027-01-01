import { eq } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../../../../lib/db/neon'
import { multisigRequests } from '../../../../lib/db/schema'
import { rowToMultiSigRequest } from '../../../../lib/db/mappers'
import { cascadeInvalidate } from '../../../../lib/api/cascade'
import { parseBody, parseIdParam, withVerifiedAsOwner } from '../../../../lib/api/middleware'
import { cascadeScope } from '../../../../lib/api/requestAccess'
import { withWriterAccess } from '../../../../lib/api/signatureAccess'
import { findWalletRow } from '../../../../lib/db/walletRows'
import { trackTransactionCancelled } from '../../../../lib/channlize/events'

// POST /api/multisig-requests/[id]/cancel
// Owner-initiated cancel. Distinct from reset (which only wipes signatures)
// and delete (which hard-removes). Marks the row isActive=false /
// isCancelled=true, sets dateCancelled + cancelledBy, and runs the cascade
// against the wallet's other active requests so they re-confirm.
//
// Idempotent: a second call on an already-cancelled row returns 200 with
// the existing row (no double-cascade, no timestamp bump).
//
// Body (all optional):
//   { cancelledBy?: 'owner' | 'cascade' }
// Defaults to 'owner'. The wrapper refuses non-owner wallets.

const cancelHandler = withVerifiedAsOwner(parseIdParam, async (req, res, address, id, access) => {
  const db = getDb()
  const rows = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  if (rows.length === 0) return res.status(404).json({ message: 'Data not found' })
  const existing = rows[0]

  // Already cancelled: idempotent return. Don't re-run the cascade.
  if (existing.isCancelled) {
    return res.status(200).json({
      message: 'Request already cancelled',
      content: withWriterAccess(rowToMultiSigRequest(existing), access),
      cascade: { cancelledIds: [] }
    })
  }

  // Already executed: refuse — executed requests can only be reset or
  // deleted, not cancelled.
  if (existing.isExecuted) {
    return res.status(409).json({ message: 'Cannot cancel an executed request' })
  }

  const body = parseBody(req) as { cancelledBy?: string }
  const cancelledBy = body.cancelledBy === 'cascade' ? 'cascade' : 'owner'

  await db
    .update(multisigRequests)
    .set({
      isActive: false,
      isCancelled: true,
      dateCancelled: new Date().toISOString(),
      cancelledBy
    })
    .where(eq(multisigRequests.id, id))

  const scope = await cascadeScope(existing, access, address)
  const cascade = await cascadeInvalidate(
    {
      id: existing.id,
      multiSigAddress: existing.multiSigAddress,
      txnNonce: existing.txnNonce ?? null,
      request: existing.request
    },
    'cancelled',
    (await findWalletRow(existing.multiSigAddress, scope.chainId))?.nonce ?? null,
    scope
  )

  await trackTransactionCancelled({
    requestId: id,
    multiSigAddress: existing.multiSigAddress,
    cancelledBy
  })

  const updated = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  return res.status(200).json({
    message: 'Request cancelled',
    content: withWriterAccess(rowToMultiSigRequest(updated[0]), access),
    cascade
  })
}, { apiKeyScope: 'manage' })

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ message: 'Method not allowed' })
  }
  return cancelHandler(req, res)
}

export default handler