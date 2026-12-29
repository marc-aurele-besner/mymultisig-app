// Which factory the Create and Import pages use: the bundled one of the chain,
// else one the connected account deployed there. Saved data (localStorage, the
// account's database rows) is never trusted on its own: see verifySavedFactory.
import type { Address, Hex } from 'viem'

import artifacts from '../constants/factoryDeployArtifacts.json'
import type { MultiSigFactory } from '../models/MultiSigs'
import { FACTORY_CONTRACT_NAMES, PREDICTED_FACTORY_ADDRESS } from './factoryDeploy'

export type VerifiedFactory =
  | { status: 'own'; factory: MultiSigFactory }
  // `reason` is written for the person looking at the page. `unanswered`: the
  // chain did not say, so this is no verdict on the factory.
  | { status: 'refused'; reason: string; unanswered?: true }

interface SelectFactoryArgs {
  chainId: number | undefined
  account: string | undefined
  bundled: MultiSigFactory[]
  saved: MultiSigFactory[]
}

// The bundled factory wins; the saved ones only matter on a chain without it.
export const selectFactory = ({ chainId, account, bundled, saved }: SelectFactoryArgs) => {
  const shipped = bundled.find((f) => f.chainId === chainId)
  if (shipped != null || account == null) return { bundled: shipped, candidates: [] as MultiSigFactory[] }
  const owner = account.toLowerCase()
  return {
    bundled: undefined,
    candidates: saved.filter((f) => f.chainId === chainId && f.savedBy?.includes(owner))
  }
}

const isPredicted = (factory: MultiSigFactory) => factory.address.toLowerCase() === PREDICTED_FACTORY_ADDRESS.toLowerCase()

// Whether the account saved a factory on this chain that verifySavedFactory can
// accept, i.e. the chain is worth asking for its code.
export const hasOwnCandidate = (args: SelectFactoryArgs) => selectFactory(args).candidates.some(isPredicted)

// The address a check is about. It does not change when more records are saved
// next to the one that can pass.
export const checkedAddress = (candidates: MultiSigFactory[]) =>
  (candidates.find(isPredicted) ?? candidates[0])?.address.toLowerCase()

const shorten = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`

// The only factory that can be verified is the one this app deploys: CREATE2
// ties its address to the init code in the artifacts, so code at that address
// is that factory. The name and version come from the artifacts too, never
// from the saved record.
export const verifySavedFactory = async (
  candidates: MultiSigFactory[],
  getCode: (address: Address) => Promise<Hex | undefined>
): Promise<VerifiedFactory> => {
  const saved = candidates.find(isPredicted)
  if (saved == null)
    return {
      status: 'refused',
      reason: `The factory saved for this network (${shorten(String(candidates[0]?.address))}) is not the one this app deploys, so it cannot be verified and is not used. You can deploy the factory again from the network picker.`
    }

  let code: Hex | undefined
  try {
    code = await getCode(PREDICTED_FACTORY_ADDRESS)
  } catch {
    return {
      status: 'refused',
      unanswered: true,
      reason: 'Your factory could not be checked because the network did not answer. It is not used until the check passes.'
    }
  }
  if (code == null || code === '0x')
    return {
      status: 'refused',
      reason: `There is no contract at ${shorten(PREDICTED_FACTORY_ADDRESS)} on this network, so the factory saved there is not used. You can deploy it again from the network picker.`
    }

  return {
    status: 'own',
    factory: {
      chainId: saved.chainId,
      chainName: saved.chainName,
      address: PREDICTED_FACTORY_ADDRESS,
      name: FACTORY_CONTRACT_NAMES[3],
      version: artifacts.factoryVersion,
      multiSigCount: 0
    }
  }
}
