import { and, desc, eq, sql } from 'drizzle-orm'
import { NextApiRequest, NextApiResponse } from 'next'

import { getDb } from '../../../lib/db/neon'
import { multisigWallets } from '../../../lib/db/schema'
import { rowToMultiSig } from '../../../lib/db/mappers'
import { ensureUserId } from '../../../lib/db/users'
import { trackMultisigCreated } from '../../../lib/channlize/events'
import { parseBody, parseQueryString, withSession, withVerifiedAs } from '../../../lib/api/middleware'
import { readWalletState, WalletReadError } from '../../../lib/chain/walletState'

// /api/multisig-wallets hosts three actions on one path:
//   POST   createMultiSigWallet  (idempotent upsert on (chainId, address))
//   PATCH  updateMultiSigWallet  (partial update of an existing wallet)
//   GET    getMultiSigWallets    (every wallet where the verified owner is on)
//
// The two writes have distinct shapes (POST = upsert, PATCH = partial patch)
// — splitting them on the HTTP verb keeps the URL flat while staying honest
// about the payload each call expects.
//
// Owners, threshold, owner count, nonce, type and request policy are never taken
// from the client: a saved row mirrors what the wallet reports on its chain.
// Ownership is not decided from these rows (see lib/api/requestAccess.ts).

const sendReadError = (res: NextApiResponse, error: unknown) => {
  if (!(error instanceof WalletReadError)) throw error
  return res.status(error.status).json({ message: error.message, retryable: error.status === 503 })
}

const upsertHandler = withSession(async (req, res, callerAddress) => {
  const db = getDb()
  const doc = parseBody(req) as Record<string, unknown>
  const existing = await db
    .select({ id: multisigWallets.id, owners: multisigWallets.owners })
    .from(multisigWallets)
    .where(and(eq(multisigWallets.chainId, Number(doc.chainId)), sql`LOWER(${multisigWallets.address}) = LOWER(${String(doc.address)})`))
    .limit(1)
  let state
  try {
    state = await readWalletState(Number(doc.chainId), String(doc.address), [
      ...((existing[0]?.owners as string[] | undefined) ?? []),
      ...(Array.isArray(doc.owners) ? doc.owners : []),
      callerAddress
    ])
  } catch (error) {
    return sendReadError(res, error)
  }
  const { version, ...walletPatch } = state
  if (existing.length > 0) {
    await db.update(multisigWallets).set(walletPatch).where(eq(multisigWallets.id, existing[0].id))
    console.log('Add content done (updated existing wallet)')
    return res.status(200).json({ message: 'Add content done (updated existing wallet)' })
  }
  await db.insert(multisigWallets).values({
    chainId: Number(doc.chainId),
    chainName: String(doc.chainName),
    factoryAddress: String(doc.factoryAddress),
    contractId: Number(doc.id),
    name: String(doc.name),
    version,
    address: String(doc.address),
    ...walletPatch,
    isDeployed: Boolean(doc.isDeployed ?? true),
    // The connected wallet that saved the multisig first.
    createdByUserId: await ensureUserId(callerAddress)
  })
  await trackMultisigCreated({
    address: String(doc.address),
    chainId: Number(doc.chainId),
    chainName: String(doc.chainName),
    name: String(doc.name),
    threshold: walletPatch.threshold,
    ownerCount: walletPatch.ownerCount
  })
  console.log('Add content done')
  return res.status(200).json({ message: 'Add content done' })
}, { apiKeyScope: 'manage', wallet: (req) => (parseBody(req) as { address?: string }).address })

const patchHandler = withSession(async (req, res, callerAddress) => {
  const db = getDb()
  const doc = parseBody(req) as Record<string, unknown>
  if (!doc.address || doc.chainId === undefined) {
    return res.status(400).json({ message: 'Missing wallet address or chainId' })
  }
  const rows = await db
    .select()
    .from(multisigWallets)
    .where(and(eq(multisigWallets.chainId, Number(doc.chainId)), sql`LOWER(${multisigWallets.address}) = LOWER(${String(doc.address)})`))
    .orderBy(desc(multisigWallets.id))
    .limit(1)
  if (rows.length === 0) {
    return res.status(400).json({ message: 'Unknown wallet' })
  }
  const existing = rows[0]
  let state
  try {
    state = await readWalletState(existing.chainId, existing.address, [
      ...(existing.owners ?? []),
      ...(Array.isArray(doc.owners) ? doc.owners : []),
      callerAddress
    ])
  } catch (error) {
    return sendReadError(res, error)
  }
  const { version: _version, ...walletPatch } = state
  await db.update(multisigWallets).set(walletPatch).where(eq(multisigWallets.id, existing.id))
  console.log('Update wallet done')
  return res.status(200).json({ message: 'Update wallet done' })
}, { apiKeyScope: 'manage', wallet: (req) => (parseBody(req) as { address?: string }).address })

const listHandler = withVerifiedAs(
  (req) => parseQueryString(req).ownerAddress,
  async (req, res) => {
    const db = getDb()
    const ownerAddress = parseQueryString(req).ownerAddress
    const rows = await db
      .select()
      .from(multisigWallets)
      .where(sql`EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(${multisigWallets.owners}) AS o
        WHERE LOWER(o) = LOWER(${ownerAddress})
      )`)
    return res.status(200).json({
      message: 'Data retrieved',
      content: rows.map(rowToMultiSig)
    })
  },
  { apiKeyScope: 'read' }
)

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === 'POST') return upsertHandler(req, res)
  if (req.method === 'PATCH') return patchHandler(req, res)
  if (req.method === 'GET') return listHandler(req, res)
  res.setHeader('Allow', 'GET, POST, PATCH')
  return res.status(405).json({ message: 'Method not allowed' })
}

export default handler
