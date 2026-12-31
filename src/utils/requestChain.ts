// A stored request belongs to the chain it records (`request.chainId`): it is
// signed and run there only. Requests stored by older clients record none; they
// are left usable, and the views say the chain is not recorded.

type ChainTagged = { request?: unknown }

// The recorded chain, or undefined when the request records none. A value that
// is not a chain id is returned as is (or NaN), so it matches no chain.
export const recordedChainId = (request: ChainTagged | null | undefined): number | undefined => {
  const chainId = (request?.request as { chainId?: unknown } | null | undefined)?.chainId
  return chainId == null ? undefined : Number(chainId)
}

export const isOtherChain = (requestChainId: number | undefined, connectedChainId: number | undefined): boolean =>
  requestChainId != null && requestChainId !== connectedChainId

export const isOnOtherChain = (
  request: ChainTagged | null | undefined,
  connectedChainId: number | undefined
): boolean => isOtherChain(recordedChainId(request), connectedChainId)

export const chainNameOf = (chains: readonly { id: number; name: string }[], chainId: number): string =>
  chains.find((chain) => chain.id === chainId)?.name ??
  (Number.isFinite(chainId) ? `chain ${chainId}` : 'an unknown network')

export const CHAIN_NOT_RECORDED_LABEL = 'Network not recorded'
