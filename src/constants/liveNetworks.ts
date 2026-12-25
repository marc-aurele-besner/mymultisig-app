import type { Chain } from 'viem/chains'

import networks from './networks'
import multiSigFactories from './multiSigFactory'
import { getNetworkStatus } from './networkStatus'

// What public copy may claim about networks. The network picker lists every
// chain the app can connect to; a wallet can only be created where a factory is
// deployed. Everything here is derived from the contract package, so the site
// starts naming a mainnet the day its factory ships.

// Testnets their operators have shut down. A factory address may still be
// listed for one of them (Goerli), but nobody can use it.
const RETIRED_CHAIN_IDS = new Set<number>([5, 80001, 420, 421613])

export const isRetiredChain = (chainId: number): boolean => RETIRED_CHAIN_IDS.has(chainId)

export const liveNetworks: Chain[] = networks.filter(
  (chain) => getNetworkStatus(chain.id) === 'active' && !isRetiredChain(chain.id)
)

export const plannedNetworks: Chain[] = networks.filter((chain) => getNetworkStatus(chain.id) === 'planned')

export const otherTestnets: Chain[] = networks.filter(
  (chain) => getNetworkStatus(chain.id) === 'not-supported' && !isRetiredChain(chain.id)
)

export const factoryAddressOn = (chainId: number): string | undefined =>
  multiSigFactories.find((factory) => factory.chainId === chainId)?.address

const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

// "Sepolia (a testnet)" while only testnets are live, plain names afterwards.
export const liveNetworkNames = listFormat.format(
  liveNetworks.map((chain) => (chain.testnet ? `${chain.name} (a testnet)` : chain.name))
)

export const plannedNetworkNames = listFormat.format(plannedNetworks.map((chain) => chain.name))

export const hasLiveMainnet = liveNetworks.some((chain) => !chain.testnet)
