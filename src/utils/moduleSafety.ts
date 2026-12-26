import { decodeFunctionData, type Abi } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { KNOWN_MODULES } from '../constants/knownModules'

// Rules for enabling a module: a known address for the wallet's chain passes,
// any other one needs an explicit acknowledgement from the person proposing it.

export const UNKNOWN_MODULE_MESSAGE =
  'This address is not a known module on this network. Check the box below to enable it anyway.'

export const isKnownModule = (chainId: number | undefined, module: string): boolean =>
  chainId != null && (KNOWN_MODULES[chainId] ?? []).some((known) => known.toLowerCase() === module.toLowerCase())

// What an acknowledgement was given for. It names the chain, the wallet and
// the modules, so it never carries over to anything else.
export const moduleAckToken = (chainId: number | undefined, wallet: string, modules: readonly string[]): string =>
  modules.length === 0 ? '' : `${chainId}:${wallet}:${modules.join(',')}`.toLowerCase()

// Drops an acknowledgement once what it was given for changes, so typing the
// previous address again asks for it again.
export const keepModuleAck = (ack: string, token: string): string => (ack === token ? ack : '')

export type Call = { to: string; data: string }

// Module addresses that `calls` would enable on `wallet`, including calls
// nested in multiRequest / multiRequestStrict batches the wallet sends to
// itself. enableModule is onlyThis, so only self-calls matter.
export const enabledModules = (calls: readonly Call[], wallet: string): string[] =>
  calls.flatMap(({ to, data }) => {
    if (to.toLowerCase() !== wallet.toLowerCase()) return []
    let decoded: { functionName: string; args?: readonly unknown[] }
    try {
      // viem matches the selector as a lowercase string, but pasted calldata may
      // use uppercase hex, which the wallet reads as the same bytes.
      decoded = decodeFunctionData({ abi: MyMultiSigExtended as Abi, data: data.toLowerCase() as `0x${string}` })
    } catch {
      return []
    }
    const args = decoded.args ?? []
    if (decoded.functionName === 'enableModule') return [String(args[0])]
    if (decoded.functionName === 'multiRequest' || decoded.functionName === 'multiRequestStrict') {
      const targets = args[0] as readonly string[]
      const payloads = args[2] as readonly string[]
      return enabledModules(
        targets.map((target, i) => ({ to: target, data: payloads[i] ?? '0x' })),
        wallet
      )
    }
    return []
  })
