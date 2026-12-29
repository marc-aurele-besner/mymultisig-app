import { createPublicClient, http, type PublicClient } from 'viem'

import { alchemyNetworkSlug } from '../../constants/alchemyNetworks'
import networks from '../../constants/networks'

// The server's own view of a chain, for facts a client must not be believed
// about. null for a chain the app does not support. Short timeout: these reads
// sit inside a request handler.
export const serverClient = (chainId: number): PublicClient | null => {
  const chain = networks.find((c) => c.id === chainId)
  if (chain == null) return null
  const key = process.env.ALCHEMY_API_KEY ?? process.env.NEXT_PUBLIC_ALCHEMY_API_KEY
  const slug = alchemyNetworkSlug(chainId)
  const url = key && slug ? `https://${slug}.g.alchemy.com/v2/${key}` : undefined
  return createPublicClient({ chain, transport: http(url, { timeout: 3000, retryCount: 1 }) })
}
