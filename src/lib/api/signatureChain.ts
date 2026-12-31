// Whether signatures being added to a request were made for its chain: an ECDSA
// one has to recover to the signer named beside it over the request's EIP-712
// payload on `request.chainId`. Requests without a chain, UserOps and signatures
// of another shape are left to the wallet, as are signers that are contracts
// (EIP-1271), whose signatures recover to nobody.

import { isAddress, isAddressEqual, recoverTypedDataAddress, type Address } from 'viem'

import { buildTransactionTypedData } from '@mymultisig/protocol'
import { hasCode, readWalletFields } from '../chain/walletChain'
import { candidateNonces, ECDSA_SIGNATURE, requestChainId, type StoredArgs } from './requestAccess'

export type AddedSignature = { signature: unknown; signer: unknown }

export type SignatureVerdict = 'ok' | 'mismatch' | 'unknown'

export const WRONG_CHAIN_SIGNATURE_MESSAGE =
  'A signature does not recover to its signer for the chain of this request. Switch to that chain and sign again.'

export const UNCHECKED_SIGNATURE_MESSAGE =
  'Could not read the wallet on the chain of this request to check the signature. Nothing was saved; try again in a moment.'

// No client adds more than one at a time.
const MAX_ADDED = 50
// The signer's RPC may be ahead of the server's by a block or two.
const NONCES_AHEAD = 2n

export const checkAddedSignatures = async (
  multiSigAddress: string,
  request: unknown,
  txnNonce: string | null | undefined,
  added: AddedSignature[]
): Promise<SignatureVerdict> => {
  const chainId = requestChainId(request)
  const args = request as StoredArgs
  if (chainId == null || args.mode === 'userop' || !isAddress(multiSigAddress, { strict: false })) return 'ok'
  const ecdsa = added.filter(({ signature }) => typeof signature === 'string' && ECDSA_SIGNATURE.test(signature))
  if (ecdsa.length === 0) return 'ok'
  if (ecdsa.length > MAX_ADDED) return 'mismatch'

  const wallet = multiSigAddress.toLowerCase() as Address
  try {
    const fields = await readWalletFields(chainId, wallet, ['name', 'version', 'nonce', 'allowOnlyOwnerRequest'])
    // No wallet to judge against on that chain.
    if (fields.name == null || fields.version == null || fields.nonce == null) return 'ok'
    const current = BigInt(fields.nonce)
    const row = { multiSigAddress, request, txnNonce }
    const nonces = candidateNonces(row, args, current)
    if (!(txnNonce || args.txnNonce))
      for (let ahead = 1n; ahead <= NONCES_AHEAD; ahead++) nonces.push(current + ahead)

    for (const { signature, signer } of ecdsa) {
      const named = typeof signer === 'string' && isAddress(signer, { strict: false }) ? (signer as Address) : null
      if (named == null) return 'mismatch'
      let recovered = false
      let judged = false
      for (const nonce of nonces) {
        try {
          const typedData = buildTransactionTypedData({
            domain: { name: fields.name, version: fields.version, chainId, verifyingContract: wallet },
            args,
            nonce,
            walletVersion: fields.version,
            isExtended: fields.allowOnlyOwnerRequest != null
          })
          const found = await recoverTypedDataAddress({ ...typedData, signature } as any)
          judged = true
          if (isAddressEqual(found, named)) {
            recovered = true
            break
          }
        } catch {
          // A signature with no point on the curve, or a stored call that
          // cannot be hashed.
        }
      }
      if (recovered || (await hasCode(chainId, named))) continue
      // An older row whose call cannot be hashed is not judged.
      if (!judged && !canHash(args)) continue
      return 'mismatch'
    }
    return 'ok'
  } catch (e) {
    console.error('could not check an added signature', (e as Error).message)
    return 'unknown'
  }
}

const canHash = (args: StoredArgs): boolean => {
  try {
    buildTransactionTypedData({
      domain: { name: '', version: '0.5.0', chainId: 1, verifyingContract: '0x0000000000000000000000000000000000000000' },
      args,
      nonce: 0n,
      walletVersion: '0.5.0',
      isExtended: false
    })
    return true
  } catch {
    return false
  }
}
