// removeOwner, replaceOwner and takeOverOwnership changed shape in 0.5.3: owners
// are a linked list on-chain and the caller names the entry pointing at the
// owner it changes (`prevOwner`), else the wallet reverts InvalidPrevOwner.
// Both shapes are spelled out here because the installed mymultisig-contract
// ABI only carries one of them.
import { decodeFunctionData, encodeFunctionData, parseAbi, type Abi } from 'viem'

import { gteVersion } from './versions'

type Address = `0x${string}`
type Hex = `0x${string}`

export const PREV_OWNER_FROM_VERSION = '0.5.3'
export const takesPrevOwner = (version: string | undefined): boolean => gteVersion(version, PREV_OWNER_FROM_VERSION)

// getOwners() lists the head of the linked list first; the head is pointed at
// by this sentinel rather than by an owner.
export const OWNER_SENTINEL: Address = '0x0000000000000000000000000000000000000001'

export const LegacyOwnerCallsAbi = parseAbi([
  'function removeOwner(address owner)',
  'function replaceOwner(address oldOwner, address newOwner)',
  'function takeOverOwnership(address owner)'
])

export const PrevOwnerCallsAbi = parseAbi([
  'function removeOwner(address prevOwner, address owner)',
  'function replaceOwner(address prevOwner, address oldOwner, address newOwner)',
  'function takeOverOwnership(address prevOwner, address owner)',
  'error InvalidPrevOwner()'
])

export const INVALID_PREV_OWNER_SELECTOR = '0x2f9fb07c'

export const STALE_OWNERS_MESSAGE =
  'The wallet’s owners changed since this request was created, so it no longer matches the owner list on-chain. Delete it and create it again.'

const OWNER_CALL_NAMES = ['removeOwner', 'replaceOwner', 'takeOverOwnership']

// A wallet ABI with the three owner calls in the wanted shape(s). 'owner' is
// the pre-0.5.3 form, 'prevOwner' the 0.5.3 one, 'both' is for decoding.
export const withOwnerCalls = (abi: Abi, shape: 'owner' | 'prevOwner' | 'both'): Abi => [
  ...abi.filter(
    (item) =>
      !(item.type === 'function' && OWNER_CALL_NAMES.includes(item.name)) &&
      !(item.type === 'error' && item.name === 'InvalidPrevOwner')
  ),
  ...(shape === 'prevOwner' ? [] : LegacyOwnerCallsAbi),
  ...(shape === 'owner' ? [] : PrevOwnerCallsAbi)
]

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// The entry pointing at `owner`, given the list as getOwners() returns it.
export const findPrevOwner = (owners: readonly string[], owner: string): Address => {
  const index = owners.findIndex((o) => same(o, owner))
  if (index === -1) throw new Error(`${owner} is not an owner of this wallet.`)
  return index === 0 ? OWNER_SENTINEL : (owners[index - 1] as Address)
}

// Arguments of takeOverOwnership for this wallet version.
export const takeOverOwnershipArgs = (
  version: string,
  owners: readonly string[] | undefined,
  owner: Address
): readonly Address[] => {
  if (!takesPrevOwner(version)) return [owner]
  if (owners == null) throw new Error('The current owner list is needed to take over a seat.')
  return [findPrevOwner(owners, owner), owner]
}

const walkedAbi = [
  ...LegacyOwnerCallsAbi,
  ...PrevOwnerCallsAbi,
  ...parseAbi([
    'function addOwner(address owner)',
    'function multiRequest(address[] to, uint256[] value, bytes[] data, uint256[] txGas)',
    'function multiRequestStrict(address[] to, uint256[] value, bytes[] data, uint256[] txGas)'
  ])
] as Abi

export type OwnerCallProblem = {
  message: string
  // false when only one step of a best-effort batch would fail.
  blocking: boolean
}

type Walk = {
  wallet: string
  // Owner list as it will be when the next call runs.
  owners: string[]
  // Fill in prevOwner on owner-only calls (when building a request), or
  // report them (when checking a stored one).
  resolve: boolean
  problems: OwnerCallProblem[]
}

// Applies one self-call to `walk.owners`, the way the contract would, and
// returns the calldata (rewritten only when a prevOwner had to be added).
const walkCall = (walk: Walk, data: Hex, blocking: boolean): Hex => {
  let decoded: { functionName: string; args?: readonly unknown[] }
  try {
    decoded = decodeFunctionData({ abi: walkedAbi, data })
  } catch {
    return data
  }
  const { functionName } = decoded
  const args = (decoded.args ?? []) as readonly unknown[]
  const indexOf = (owner: string) => walk.owners.findIndex((o) => same(o, owner))
  const fail = (message: string) => {
    walk.problems.push({ message, blocking })
    return data
  }

  if (functionName === 'addOwner') {
    const owner = args[0] as string
    if (indexOf(owner) === -1) walk.owners.unshift(owner)
    return data
  }

  if (functionName === 'removeOwner' || functionName === 'replaceOwner') {
    const replace = functionName === 'replaceOwner'
    const hasPrev = args.length === (replace ? 3 : 2)
    const [owner, newOwner] = (hasPrev ? args.slice(1) : args) as Address[]
    if (!hasPrev && !walk.resolve)
      return fail(`This ${functionName} call names no previous owner, which this wallet version requires.`)
    const index = indexOf(owner)
    if (index === -1)
      return fail(walk.resolve ? `${owner} is not an owner of this wallet.` : STALE_OWNERS_MESSAGE)
    const prev = findPrevOwner(walk.owners, owner)
    if (hasPrev && !same(args[0] as string, prev)) return fail(STALE_OWNERS_MESSAGE)
    if (replace && indexOf(newOwner) !== -1) return fail(`${newOwner} is already an owner of this wallet.`)
    if (replace) walk.owners[index] = newOwner
    else walk.owners.splice(index, 1)
    if (hasPrev) return data
    return replace
      ? encodeFunctionData({ abi: PrevOwnerCallsAbi, functionName: 'replaceOwner', args: [prev, owner, newOwner] })
      : encodeFunctionData({ abi: PrevOwnerCallsAbi, functionName: 'removeOwner', args: [prev, owner] })
  }

  if (functionName === 'multiRequest' || functionName === 'multiRequestStrict') {
    const [to, value, datas, gas] = args as [Address[], bigint[], Hex[], bigint[]]
    let changed = false
    const next = datas.map((inner, i) => {
      if (to[i] == null || !same(to[i], walk.wallet)) return inner
      const result = walkCall(walk, inner, blocking && functionName === 'multiRequestStrict')
      if (result !== inner) changed = true
      return result
    })
    return changed ? encodeFunctionData({ abi: walkedAbi, functionName, args: [to, value, next, gas] }) : data
  }

  return data
}

type Call = { to: string; data: Hex }

// Turns the owner-only form of removeOwner / replaceOwner into what this
// wallet takes, for calls run in the given order (batches included). Wallets
// before 0.5.3 get their calldata back untouched. Throws when a call cannot
// succeed against the owner list.
export const resolveOwnerCalls = (input: {
  version: string | undefined
  wallet: string
  owners: readonly string[] | undefined
  calls: readonly Call[]
}): Hex[] => {
  const { version, wallet, owners, calls } = input
  if (!takesPrevOwner(version)) return calls.map((c) => c.data)
  const walk: Walk = { wallet, owners: [...(owners ?? [])], resolve: true, problems: [] }
  const result = calls.map((c) => (same(c.to, wallet) ? walkCall(walk, c.data, true) : c.data))
  if (walk.problems.length > 0) {
    if (owners == null) throw new Error('The current owner list is needed to build this owner change.')
    throw new Error(walk.problems[0].message)
  }
  return result
}

// Why a stored request can no longer run as signed, or null. Only meaningful
// for requests that have not executed yet.
export const checkOwnerCalls = (input: {
  version: string | undefined
  wallet: string
  owners: readonly string[] | undefined
  call: Call
}): OwnerCallProblem | null => {
  const { version, wallet, owners, call } = input
  if (!takesPrevOwner(version) || owners == null || !same(call.to, wallet)) return null
  const walk: Walk = { wallet, owners: [...owners], resolve: false, problems: [] }
  walkCall(walk, call.data, true)
  return walk.problems.find((p) => p.blocking) ?? walk.problems[0] ?? null
}
