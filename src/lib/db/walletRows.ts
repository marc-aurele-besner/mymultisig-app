import { and, desc, eq, sql } from 'drizzle-orm'

import { getDb } from './neon'
import { multisigWallets } from './schema'

const sameAddress = (address: string) => sql`LOWER(${multisigWallets.address}) = LOWER(${address})`

// Every saved row of an address, on any chain.
export const findWalletRows = (address: string) => getDb().select().from(multisigWallets).where(sameAddress(address))

// The saved row of a wallet on a chain, or its newest row when the chain is
// unknown. For labels, nonces and notifications only: ownership is read on
// chain (see lib/api/requestAccess.ts).
export const findWalletRow = async (address: string, chainId: number | null) => {
  const rows = await getDb()
    .select()
    .from(multisigWallets)
    .where(chainId == null ? sameAddress(address) : and(eq(multisigWallets.chainId, chainId), sameAddress(address)))
    .orderBy(desc(multisigWallets.id))
    .limit(1)
  return rows[0]
}
