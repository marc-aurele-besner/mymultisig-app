// What the server reads from a wallet contract. Every function either returns
// what the chain says or throws: "the RPC did not answer" must never be read
// as "no".

import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address, type Hex } from 'viem'

import { RPC_TIMEOUT_MS, serverClient } from './rpc'

export const walletAbi = parseAbi([
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function threshold() view returns (uint16)',
  'function ownerCount() view returns (uint16)',
  'function nonce() view returns (uint96)',
  'function getOwners() view returns (address[])',
  'function isOwner(address) view returns (bool)',
  'function allowOnlyOwnerRequest() view returns (bool)'
])

const eip1271Abi = parseAbi(['function isValidSignature(bytes32, bytes) view returns (bytes4)'])
const EIP1271_MAGIC = '0x1626ba7e'

const multicallAbi = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[])'
])
// Same address on every supported chain.
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'

const DEADLINE_MS = RPC_TIMEOUT_MS + 2_000

export const withDeadline = async <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('RPC deadline exceeded')), DEADLINE_MS)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

// viem also reports some node failures as contract reverts, so only the
// node's own revert answer counts as one.
const isRevert = (error: unknown): boolean => {
  for (let e = error as any; e != null; e = e.cause) {
    if (e.code === 3 || /execution reverted|invalid opcode/i.test(String(e.details ?? e.message ?? ''))) return true
  }
  return false
}

// The call's return data, or null when the address did not answer it (no code,
// or a revert).
const ethCall = async (chainId: number, to: Address, data: Hex, from?: Address): Promise<Hex | null> => {
  try {
    const result = await withDeadline(serverClient(chainId).call({ to, data, account: from }))
    return result.data ?? null
  } catch (error) {
    if (isRevert(error)) return null
    throw error
  }
}

export const hasCode = async (chainId: number, address: Address): Promise<boolean> => {
  const code = await withDeadline(serverClient(chainId).getCode({ address }))
  return code != null && code !== '0x'
}

// What `wallet` gets when it asks the contract `signer` about a vote (EIP-1271).
export const isValidContractSignature = async (
  chainId: number,
  signer: Address,
  wallet: Address,
  hash: Hex,
  signature: Hex
): Promise<boolean> => {
  const data = encodeFunctionData({ abi: eip1271Abi, functionName: 'isValidSignature', args: [hash, signature] })
  const result = await ethCall(chainId, signer, data, wallet)
  return result != null && result.startsWith(EIP1271_MAGIC)
}

// Several reads of one wallet in one call: each result is null when the wallet
// does not answer it.
const readMany = async (chainId: number, target: Address, calls: Hex[]): Promise<(Hex | null)[]> => {
  const data = encodeFunctionData({
    abi: multicallAbi,
    functionName: 'aggregate3',
    args: [calls.map((callData) => ({ target, allowFailure: true, callData }))]
  })
  const result = await ethCall(chainId, MULTICALL3, data)
  if (result == null) throw new Error(`Multicall3 did not answer on chain ${chainId}`)
  return decodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', data: result }).map((r) =>
    r.success && r.returnData !== '0x' ? r.returnData : null
  )
}

type ReadName = 'name' | 'version' | 'threshold' | 'ownerCount' | 'nonce' | 'getOwners' | 'allowOnlyOwnerRequest'

const decode = (functionName: ReadName | 'isOwner', data: Hex | null): any => {
  if (data == null) return null
  try {
    return decodeFunctionResult({ abi: walletAbi, functionName, data })
  } catch {
    return null
  }
}

export const readWalletFields = async <N extends ReadName>(
  chainId: number,
  wallet: Address,
  names: readonly N[]
): Promise<Record<N, any>> => {
  const results = await readMany(
    chainId,
    wallet,
    names.map((functionName) => encodeFunctionData({ abi: walletAbi, functionName: functionName as ReadName }))
  )
  return Object.fromEntries(names.map((name, i) => [name, decode(name, results[i])])) as Record<N, any>
}

// Which of `accounts` the wallet lists as owners.
export const filterOwners = async (chainId: number, wallet: Address, accounts: string[]): Promise<string[]> => {
  if (accounts.length === 0) return []
  const results = await readMany(
    chainId,
    wallet,
    accounts.map((account) =>
      encodeFunctionData({ abi: walletAbi, functionName: 'isOwner', args: [account as Address] })
    )
  )
  return accounts.filter((_, i) => decode('isOwner', results[i]) === true)
}

// Positive answers only, briefly: a removed owner loses access once it expires,
// and a new one never waits.
export const OWNER_CACHE_MS = 30_000
const MAX_CACHED = 5_000
const ownerCache = new Map<string, number>()

export const clearOwnerCache = () => ownerCache.clear()

export const cachedPositive = async (key: string, check: () => Promise<boolean>): Promise<boolean> => {
  const expires = ownerCache.get(key)
  if (expires != null && expires > Date.now()) return true
  ownerCache.delete(key)
  const result = await check()
  if (result) {
    if (ownerCache.size >= MAX_CACHED) ownerCache.clear()
    ownerCache.set(key, Date.now() + OWNER_CACHE_MS)
  }
  return result
}

export const isOwnerOnChain = (chainId: number, wallet: Address, account: string): Promise<boolean> =>
  cachedPositive(`${chainId}:${wallet}:${account}`.toLowerCase(), async () => {
    const data = encodeFunctionData({ abi: walletAbi, functionName: 'isOwner', args: [account as Address] })
    return decode('isOwner', await ethCall(chainId, wallet, data)) === true
  })
