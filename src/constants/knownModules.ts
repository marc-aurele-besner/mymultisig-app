import {
  arbitrum,
  arbitrumGoerli,
  avalanche,
  avalancheFuji,
  bsc,
  bscTestnet,
  gnosis,
  gnosisChiado,
  goerli,
  mainnet,
  optimism,
  optimismGoerli,
  polygon,
  polygonMumbai,
  sepolia
} from 'viem/chains'

import { SESSION_KEY_MODULE_ADDRESS } from './abi/sessionKeyModule'

// Module addresses the app enables without an explicit override, per chain. A
// module moves the wallet's funds without owner signatures, so only add an
// address whose code is known on that chain. A chain that is not listed has no
// known module.
//
// SessionKeyModule is deployed with CREATE2 from fixed init code, so whatever
// sits at this address on these chains is that module (or nothing yet).
const sessionKeyModule: readonly string[] = [SESSION_KEY_MODULE_ADDRESS]

export const KNOWN_MODULES: Readonly<Record<number, readonly string[]>> = {
  [mainnet.id]: sessionKeyModule,
  [sepolia.id]: sessionKeyModule,
  [goerli.id]: sessionKeyModule,
  [polygon.id]: sessionKeyModule,
  [polygonMumbai.id]: sessionKeyModule,
  [optimism.id]: sessionKeyModule,
  [optimismGoerli.id]: sessionKeyModule,
  [arbitrum.id]: sessionKeyModule,
  [arbitrumGoerli.id]: sessionKeyModule,
  [avalanche.id]: sessionKeyModule,
  [avalancheFuji.id]: sessionKeyModule,
  [bsc.id]: sessionKeyModule,
  [bscTestnet.id]: sessionKeyModule,
  [gnosis.id]: sessionKeyModule,
  [gnosisChiado.id]: sessionKeyModule
}
