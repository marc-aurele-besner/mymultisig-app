import { eq, sql } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../../../../lib/db/neon'
import { multisigRequests, multisigWallets } from '../../../../lib/db/schema'
import { rowToMultiSigRequest } from '../../../../lib/db/mappers'
import { cascadeInvalidate, requestWithoutBlob } from '../../../../lib/api/cascade'
import { parseIdParam, withVerifiedAsOwner } from '../../../../lib/api/middleware'
import { trackTransactionReset } from '../../../../lib/channlize/events'
import { clearRequestSignatures } from '../../../../lib/db/users'

// POST /api/multisig-requests/[id]/reset
// Wipe the signature arrays and the combined blob on a stored request so it can be re-signed from
// scratch. Distinct from PATCH because the wire shape and intent are
// different; the empty values are server-known so the body is unused.
//
// Owner-gated (withVerifiedAsOwner) so a signed-in non-owner wallet can't
// wipe another team's progress. The reset cascades to every other active
// request in the queue with a strictly greater effective nonce so the team
// re-confirms (issue #39 "auto reset all requests signatures if one
// request is reset").
const resetHandler = withVerifiedAsOwner(parseIdParam, async (_req, res, _address, id) => {
  const db = getDb()
  const rows = await db
    .select({
      request: multisigRequests,
      nonce: multisigWallets.nonce
    })
    .from(multisigRequests)
    .leftJoin(
      multisigWallets,
      sql`LOWER(${multisigWallets.address}) = LOWER(${multisigRequests.multiSigAddress})`
    )
    .where(eq(multisigRequests.id, id))
    .limit(1)
  if (rows.length === 0) {
    return res.status(404).json({ message: 'Data not found' })
  }
  const existing = rows[0].request
  await db
    .update(multisigRequests)
    .set({ request: requestWithoutBlob(), signatures: [], ownerSigners: [] })
    .where(eq(multisigRequests.id, id))
  await clearRequestSignatures(id)

  const cascade = await cascadeInvalidate(
    {
      id: existing.id,
      multiSigAddress: existing.multiSigAddress,
      txnNonce: existing.txnNonce ?? null
    },
    'reset',
    rows[0].nonce
  )

  if (existing.signatures.length > 0) {
    await trackTransactionReset({
      requestId: id,
      multiSigAddress: existing.multiSigAddress,
      previousSignatureCount: existing.signatures.length
    })
  }

  const updated = await db.select().from(multisigRequests).where(eq(multisigRequests.id, id)).limit(1)
  return res.status(200).json({
    message: 'Data updated',
    content: rowToMultiSigRequest(updated[0]),
    cascade
  })
}, { apiKeyScope: 'manage' })

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ message: 'Method not allowed' })
  }
  return resetHandler(req, res)
}

export default handler
