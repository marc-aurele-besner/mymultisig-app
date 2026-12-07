import { desc, sql } from 'drizzle-orm'

import { getDb } from '../../../lib/db/neon'
import { users } from '../../../lib/db/schema'
import { isVerifiedAdmin } from '../../../lib/auth/siwe'
import { withSession } from '../../../lib/api/middleware'

// GET /api/admin/users
// Every wallet that connected to the app (signed in with SIWE), newest
// activity first, with its activity across the relations: multisigs it
// saved first, multisigs it is an owner of, requests it submitted, requests
// it signed and requests it executed. Admins only (ADMIN_ADDRESSES); a
// signed-in non-admin gets 403, no session 401.
const handler = withSession(async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ message: 'Method not allowed' })
  }
  if (!isVerifiedAdmin(req)) {
    return res.status(403).json({ message: 'Only MyMultiSig admins can view users' })
  }
  const db = getDb()
  const rows = await db
    .select({
      id: users.id,
      address: users.address,
      firstSeenAt: users.firstSeenAt,
      lastSeenAt: users.lastSeenAt,
      signInCount: users.signInCount,
      // Correlated subqueries name their tables explicitly: drizzle renders
      // columns unqualified in a single-table select, which would make
      // "id" resolve to the inner table.
      multisigsCreated: sql<number>`(SELECT COUNT(*) FROM multisig_wallets w WHERE w.created_by_user_id = users.id)::int`,
      multisigsOwned: sql<number>`(SELECT COUNT(*) FROM multisig_wallets w WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(w.owners) AS o WHERE LOWER(o) = users.address
      ))::int`,
      requestsSubmitted: sql<number>`(SELECT COUNT(*) FROM multisig_requests r WHERE r.submitter_user_id = users.id)::int`,
      requestsSigned: sql<number>`(SELECT COUNT(*) FROM request_signatures s WHERE s.user_id = users.id)::int`,
      requestsExecuted: sql<number>`(SELECT COUNT(*) FROM multisig_requests r WHERE r.executed_by_user_id = users.id)::int`
    })
    .from(users)
    .orderBy(desc(users.lastSeenAt))
  return res.status(200).json({
    message: 'Data retrieved',
    content: rows.map((row) => ({
      id: String(row.id),
      address: String(row.address),
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      signInCount: Number(row.signInCount),
      multisigsCreated: Number(row.multisigsCreated),
      multisigsOwned: Number(row.multisigsOwned),
      requestsSubmitted: Number(row.requestsSubmitted),
      requestsSigned: Number(row.requestsSigned),
      requestsExecuted: Number(row.requestsExecuted)
    }))
  })
})

export default handler
