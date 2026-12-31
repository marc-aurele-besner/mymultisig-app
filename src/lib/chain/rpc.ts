// The server's own RPC clients, used to decide who owns a wallet. The URL is
// always chosen here: from RPC_URL_<chainId>, else the keyed providers and the
// chain's public RPC. Nothing a client sends can influence it, and server chain
// reads use only that RPC (`ccipRead: false` on every server client).

import { createPublicClient, fallback, http, type PublicClient } from 'viem'

import networks from '../../constants/networks'
import { alchemyNetworkSlug } from '../../constants/alchemyNetworks'

// Listed in the app's network selector but shut down: no RPC answers for them,
// and counting them would leave every all-chains check undecided.
const RETIRED_CHAIN_IDS = [5, 420, 80001, 421613]

export const SERVER_CHAINS = networks.filter((chain) => !RETIRED_CHAIN_IDS.includes(chain.id))

export const isServerChainId = (value: unknown): value is number =>
  typeof value === 'number' && SERVER_CHAINS.some((chain) => chain.id === value)

export const RPC_TIMEOUT_MS = 4_000

const clients = new Map<number, PublicClient>()

export const serverClient = (chainId: number): PublicClient => {
  let client = clients.get(chainId)
  if (client == null) {
    const chain = SERVER_CHAINS.find((c) => c.id === chainId)
    if (chain == null) throw new Error(`Unsupported chain ${chainId}`)
    const options = { timeout: RPC_TIMEOUT_MS, retryCount: 0 }
    const override = process.env[`RPC_URL_${chainId}`]
    const slug = alchemyNetworkSlug(chainId)
    // || rather than ??: a copied .env.sample leaves ALCHEMY_API_KEY empty.
    const alchemyKey = process.env.ALCHEMY_API_KEY || process.env.NEXT_PUBLIC_ALCHEMY_API_KEY
    const urls = override
      ? [override]
      : [
          ...(alchemyKey && slug
            ? [`https://${slug}.g.alchemy.com/v2/${alchemyKey}`]
            : []),
          undefined // the chain's public RPC
        ]
    client = createPublicClient({
      chain,
      ccipRead: false,
      transport: fallback(
        urls.map((url) => http(url, options)),
        { retryCount: 1 }
      )
    }) as PublicClient
    clients.set(chainId, client)
  }
  return client
}
