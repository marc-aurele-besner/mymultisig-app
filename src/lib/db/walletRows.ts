import { and, desc, eq, sql } from 'drizzle-orm'

import { getDb } from './neon'
import { multisigWallets } from './schema'

// The saved row of a wallet on a chain, or its newest row when the chain is
// unknown. For labels, nonces and notifications only: ownership is read on
// chain (see lib/api/requestAccess.ts).
export const findWalletRow = async (address: string, chainId: number | null) => {
  const sameAddress = sql`LOWER(${multisigWallets.address}) = LOWER(${address})`
  const rows = await getDb()
    .select()
    .from(multisigWallets)
    .where(chainId == null ? sameAddress : and(eq(multisigWallets.chainId, chainId), sameAddress))
    .orderBy(desc(multisigWallets.id))
    .limit(1)
  return rows[0]
}
