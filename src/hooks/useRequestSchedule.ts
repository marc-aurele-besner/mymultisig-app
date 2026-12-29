import { useQuery } from '@tanstack/react-query'
import { hashTypedData, type Abi } from 'viem'
import { useChainId, useChains, usePublicClient, useReadContract } from 'wagmi'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { JsonFragment } from '@ethersproject/abi'

import { MultiSigTransactionRequest } from '../models/MultiSigs'
import useWalletType from './useWalletType'
import { isModernWallet } from '../utils/contractVersions'
import { buildTransactionTypedData } from '../utils/transactionTypedData'
import { findSchedule, signaturesApprove, SCHEDULE_EXECUTED_SENTINEL } from '../utils/scheduleLookup'

export { SCHEDULE_EXECUTED_SENTINEL }

// 'off': nothing to look up (not a timelock-capable wallet, or the request is
// done). 'checking' and 'failed' mean unknown: never offer Schedule on them,
// nor advise a reset. 'unconfirmed': a call identical to this request is (or
// was) scheduled, and the chain cannot say whether this request's approvals
// did it.
export type ScheduleStatus = 'off' | 'checking' | 'none' | 'scheduled' | 'executed' | 'unconfirmed' | 'failed'

// Whether, and at which nonce, this request is scheduled on chain.
const useRequestSchedule = (multiSigAddress: `0x${string}`, request: MultiSigTransactionRequest | null) => {
  const chainId = useChainId()
  const chain = useChains().find((c) => c.id === chainId)
  const publicClient = usePublicClient({ chainId: chain?.id })
  const { walletType, status: walletTypeStatus, retry: retryWalletType } = useWalletType(multiSigAddress)
  const base = {
    chainId: chain?.id,
    address: multiSigAddress,
    abi: MyMultiSigExtended as JsonFragment[]
  }
  const open = request != null && multiSigAddress !== '0x' && !request.isExecuted && request.request.mode !== 'userop'
  const applies = open && walletType === 'extended'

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
    // The nonce is part of the key: keep the last answer about this request on
    // screen while the new one is read.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === chain?.id &&
      previousQuery?.queryKey[2] === multiSigAddress &&
      previousQuery?.queryKey[3] === request?.id
        ? previous
        : undefined,
    // executeScheduled by another owner moves no nonce, so a live schedule is
    // polled.
    refetchInterval: (q) =>
      q.state.data != null && q.state.data.readyAt !== SCHEDULE_EXECUTED_SENTINEL ? 15_000 : false,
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
  const failed = query.isError || nonceError || versionError || nameError
  // A schedule already found stays shown when a later read fails. An unknown
  // wallet type is not a simple wallet: the lookup has not run yet.
  const status: ScheduleStatus =
    open && walletTypeStatus !== 'known'
      ? walletTypeStatus
      : !applies || (version != null && !modern)
        ? 'off'
        : found != null
          ? !found.confirmed
            ? 'unconfirmed'
            : found.readyAt === SCHEDULE_EXECUTED_SENTINEL
              ? 'executed'
              : 'scheduled'
          : failed
            ? 'failed'
            : query.data === undefined
              ? 'checking'
              : 'none'

  return {
    status,
    // The answer shown is the one for the previous nonce or signatures.
    isStale: query.isPlaceholderData,
    nonce: found?.nonce,
    hash: found?.hash,
    readyAt: found?.readyAt,
    currentNonce: nonce != null ? BigInt(nonce as bigint) : undefined,
    refetchNonce,
    refetch: () => {
      if (walletType == null) return retryWalletType()
      void refetchVersion()
      void refetchName()
      void refetchNonce()
      void query.refetch()
    }
  }
}

export default useRequestSchedule
