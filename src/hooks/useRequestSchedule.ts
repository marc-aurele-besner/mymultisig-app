import { useQuery } from '@tanstack/react-query'
import { hashTypedData, type Abi } from 'viem'
import { useChainId, useChains, usePublicClient, useReadContract } from 'wagmi'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { JsonFragment } from '@ethersproject/abi'

import { MultiSigTransactionRequest } from '../models/MultiSigs'
import useWalletType from './useWalletType'
import { isModernWallet } from '../utils/contractVersions'
import { buildTransactionTypedData } from '../utils/transactionTypedData'
import { findSchedule, signaturesApprove } from '../utils/scheduleLookup'

// Sentinel scheduledReadyAt writes after executeScheduled to block replays.
export const SCHEDULE_EXECUTED_SENTINEL = 2n ** 256n - 1n

// 'off': nothing to look up (not a timelock-capable wallet, or the request is
// done). 'checking' and 'failed' mean unknown: never offer Schedule on them.
export type ScheduleStatus = 'off' | 'checking' | 'none' | 'scheduled' | 'executed' | 'failed'

// Whether, and at which nonce, this request is scheduled on chain.
const useRequestSchedule = (multiSigAddress: `0x${string}`, request: MultiSigTransactionRequest | null) => {
  const chainId = useChainId()
  const chain = useChains().find((c) => c.id === chainId)
  const publicClient = usePublicClient({ chainId: chain?.id })
  const { walletType } = useWalletType(multiSigAddress)
  const base = {
    chainId: chain?.id,
    address: multiSigAddress,
    abi: MyMultiSigExtended as JsonFragment[]
  }
  const applies =
    request != null &&
    multiSigAddress !== '0x' &&
    walletType === 'extended' &&
    !request.isExecuted &&
    request.request.mode !== 'userop'

  const {
    data: version,
    isError: versionError,
    refetch: refetchVersion
  } = useReadContract({ ...base, functionName: 'version', query: { enabled: applies } })
  const {
    data: name,
    isError: nameError,
    refetch: refetchName
  } = useReadContract({ ...base, functionName: 'name', query: { enabled: applies } })
  const {
    data: nonce,
    isError: nonceError,
    refetch: refetchNonce
  } = useReadContract({
    ...base,
    functionName: 'nonce',
    // Another owner may schedule while this page is open.
    query: { enabled: applies, refetchInterval: 15_000 }
  })
  const modern = version != null && isModernWallet(String(version))
  const ready = applies && modern && name != null && nonce != null && publicClient != null

  const query = useQuery({
    queryKey: [
      'requestSchedule',
      chain?.id,
      multiSigAddress,
      request?.id,
      request?.request.scheduledNonce,
      request?.signatures.length,
      String(nonce)
    ],
    enabled: ready,
    queryFn: async () => {
      const { request: args, signatures, ownerSigners } = request!
      return findSchedule({
        pinned: args.txnNonce != null && args.txnNonce !== '' ? BigInt(args.txnNonce) : undefined,
        recorded: args.scheduledNonce,
        currentNonce: BigInt(nonce as bigint),
        hashAt: (at) =>
          hashTypedData(
            buildTransactionTypedData({
              domain: {
                name: String(name),
                version: String(version),
                chainId: chain!.id,
                verifyingContract: multiSigAddress
              },
              args,
              nonce: at,
              walletVersion: String(version),
              isExtended: true
            }) as Parameters<typeof hashTypedData>[0]
          ),
        readyAt: async (hashes) =>
          (await publicClient!.multicall({
            allowFailure: false,
            contracts: hashes.map((hash) => ({
              address: multiSigAddress,
              abi: MyMultiSigExtended as Abi,
              functionName: 'scheduledReadyAt',
              args: [hash]
            }))
          })) as bigint[],
        approves: async (hash) => {
          if (await signaturesApprove(hash, signatures, ownerSigners)) return true
          const approved = await publicClient!.readContract({
            address: multiSigAddress,
            abi: MyMultiSigExtended as Abi,
            functionName: 'getApprovedOwners',
            args: [hash]
          })
          return (approved as string[]).length > 0
        }
      })
    }
  })

  const found = query.data ?? null
  const status: ScheduleStatus = !applies
    ? 'off'
    : version != null && !modern
      ? 'off'
      : query.isError || nonceError || versionError || nameError
        ? 'failed'
        : query.data === undefined
          ? 'checking'
          : found == null
            ? 'none'
            : found.readyAt === SCHEDULE_EXECUTED_SENTINEL
              ? 'executed'
              : 'scheduled'

  return {
    status,
    nonce: found?.nonce,
    hash: found?.hash,
    readyAt: found?.readyAt,
    currentNonce: nonce != null ? BigInt(nonce as bigint) : undefined,
    refetchNonce,
    refetch: () => {
      void refetchVersion()
      void refetchName()
      void refetchNonce()
      void query.refetch()
    }
  }
}

export default useRequestSchedule
