import type { MultiSigTransactionRequest } from '../models/MultiSigs'
import { getMultiSigRequestById } from './api'

// The server shares signatures with a signed-in wallet that owns the multisig on
// chain (see lib/api/requestAccess.ts), so signing in is all an owner has to do.
// When they stay withheld, this says why.

const withheldReason = (request: MultiSigTransactionRequest, chains: readonly { id: number; name: string }[]) => {
  if (request.signaturesUnverified === true)
    return 'Wallet ownership could not be checked on chain just now. Try again in a moment.'
  const chainId = (request.request as { chainId?: unknown }).chainId
  if (typeof chainId !== 'number')
    return 'This request does not record its network, so its signatures are only shared with an account that owns the multisig on every supported network where it is deployed.'
  const name = chains.find((c) => c.id === chainId)?.name ?? `chain ${chainId}`
  return `This request is for ${name}, and this account is not an owner of the multisig there.`
}

// Call once signed in. Resolves when the request's signatures are shared with the
// session, and throws the reason when they are not.
export const loadSignatures = async ({
  requestId,
  chains
}: {
  requestId: string
  chains: readonly { id: number; name: string }[]
}): Promise<void> => {
  const data = await getMultiSigRequestById(requestId)
  const request = data?.content?.[0] as MultiSigTransactionRequest | undefined
  if (request == null) throw new Error(data?.message ?? 'The request could not be loaded.')
  if (request.signaturesRedacted === true) throw new Error(withheldReason(request, chains))
}
