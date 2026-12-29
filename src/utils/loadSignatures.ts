import { zeroAddress, type Abi, type PublicClient } from 'viem'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'

import type { MultiSig, MultiSigTransactionRequest } from '../models/MultiSigs'
import { createMultiSigWallet, getMultiSigRequestById } from './api'
import { detectWalletType, walletTypeQuery } from './walletType'

// The request reads share signatures with the owners on the wallet's saved row.
// A wallet created outside the app has no row (and an old row can miss an owner
// added since), so a signed-in owner stays locked out until the wallet is saved
// with the owners it has on chain.

const isRedacted = async (requestId: string): Promise<boolean> => {
  const data = await getMultiSigRequestById(requestId)
  const request = data?.content?.[0] as MultiSigTransactionRequest | undefined
  if (request == null) throw new Error(data?.message ?? 'The request could not be loaded.')
  return request.signaturesRedacted === true
}

const readWalletFromChain = async (client: PublicClient, address: `0x${string}`, owner: string): Promise<MultiSig> => {
  const chain = client.chain!
  const wallet = { address, abi: MyMultiSig as Abi }
  const [name, version, threshold, ownerCount, nonce, owners] = (await client.multicall({
    contracts: ['name', 'version', 'threshold', 'ownerCount', 'nonce', 'getOwners'].map((functionName) => ({
      ...wallet,
      functionName
    })),
    allowFailure: true
  })) as { status: 'success' | 'failure'; result?: unknown }[]
  const walletTypeProbe = await client.multicall({
    contracts: walletTypeQuery(address, chain.id).contracts,
    allowFailure: true
  })
  const walletType = detectWalletType(walletTypeProbe)

  // Wallets before 0.5.0 cannot list their owners: saving a partial list would
  // lock the other owners out.
  if (owners?.status !== 'success')
    throw new Error(`The owners of this wallet could not be read on ${chain.name}, so it cannot be saved here.`)
  const ownerList = (owners.result as readonly string[]).map(String)
  if (!ownerList.some((o) => o.toLowerCase() === owner.toLowerCase()))
    throw new Error(`This wallet is not an owner of the multisig on ${chain.name}.`)
  if (walletType == null || [name, version, threshold, ownerCount, nonce].some((r) => r?.status !== 'success'))
    throw new Error(`The wallet could not be read on ${chain.name}. Try again.`)

  return {
    chainId: chain.id,
    chainName: chain.name,
    // Unknown: the wallet was not created or imported through a factory here.
    factoryAddress: zeroAddress,
    id: 0,
    name: String(name!.result),
    version: String(version!.result),
    address,
    threshold: Number(threshold!.result),
    ownerCount: Number(ownerCount!.result),
    nonce: Number(nonce!.result),
    owners: ownerList,
    isDeployed: true,
    walletType,
    allowOnlyOwnerRequest: walletType === 'extended' && Boolean(walletTypeProbe[1]?.result)
  }
}

// Call with a session for `owner`. Resolves once the request's signatures are
// shared with it, with the wallet when it had to be saved to get there.
export const loadSignatures = async ({
  client,
  requestId,
  multiSigAddress,
  owner
}: {
  client: PublicClient
  requestId: string
  multiSigAddress: `0x${string}`
  owner: string
}): Promise<MultiSig | null> => {
  if (!(await isRedacted(requestId))) return null
  const wallet = await readWalletFromChain(client, multiSigAddress, owner)
  const saved = await createMultiSigWallet(wallet)
  if (await isRedacted(requestId))
    throw new Error(saved?.message ?? 'The signatures are still not shared with this wallet.')
  return wallet
}
