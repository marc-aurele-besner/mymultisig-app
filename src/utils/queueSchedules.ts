// The timelock schedules of a wallet's queued requests, read together: the
// queue list and Inbox show them, and the server's cascade keeps their
// requests alive. Same lookup as the request page (scheduleLookup.ts), so all
// three agree.

import { hashTypedData, type Abi, type PublicClient } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import type { MultiSigTransactionRequest } from '../models/MultiSigs'
import { isModernWallet } from './contractVersions'
import { buildTransactionTypedData, transactionValidUntil } from './transactionTypedData'
import { findSchedule, signaturesApprove, SCHEDULE_EXECUTED_SENTINEL, type FoundSchedule } from './scheduleLookup'

const abi = MyMultiSigExtended as Abi

// How far back a schedule nobody recorded is looked for. Recorded and pinned
// nonces are read however old they are.
const WALK_DEPTH = 100n

export type ScheduleRow = Pick<MultiSigTransactionRequest, 'id' | 'request' | 'signatures' | 'ownerSigners'>

type HashContext = {
  chainId: number
  wallet: `0x${string}`
  name: string
  version: string
  args: MultiSigTransactionRequest['request']
}

// The hash a request is signed and scheduled under at `nonce`.
export const scheduleHashAt =
  ({ chainId, wallet, name, version, args }: HashContext) =>
  (nonce: bigint): `0x${string}` =>
    hashTypedData(
      buildTransactionTypedData({
        domain: { name, version, chainId, verifyingContract: wallet },
        args,
        nonce,
        walletVersion: version,
        isExtended: true
      }) as Parameters<typeof hashTypedData>[0]
    )

// Folds the scheduledReadyAt reads of every row into as few multicalls as the
// rows ask for them together.
const readyAtLoader = (client: PublicClient, wallet: `0x${string}`) => {
  let queue: `0x${string}`[] = []
  let flush: Promise<bigint[]> | null = null
  return async (hashes: `0x${string}`[]): Promise<bigint[]> => {
    const start = queue.length
    queue.push(...hashes)
    flush ??= new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
      const batch = queue
      queue = []
      flush = null
      return client.multicall({
        allowFailure: false,
        batchSize: 8_192,
        contracts: batch.map((hash) => ({ address: wallet, abi, functionName: 'scheduledReadyAt', args: [hash] }))
      }) as Promise<bigint[]>
    })
    return (await flush).slice(start, start + hashes.length)
  }
}

// `walkPast` looks for an unrecorded run even with the timelock now off.
// Schedules by request id: live ones, and those already run
// (readyAt === SCHEDULE_EXECUTED_SENTINEL). One past its deadline can never
// run and is left out, as is a row of another chain or one whose call cannot be
// hashed. Throws when the chain cannot be read.
export const readSchedules = async (
  client: PublicClient,
  chainId: number,
  wallet: `0x${string}`,
  rows: readonly ScheduleRow[],
  { walkPast = false }: { walkPast?: boolean } = {}
): Promise<Record<string, FoundSchedule>> => {
  const open = rows.filter(
    ({ request }) => request.mode !== 'userop' && (request.chainId == null || request.chainId === chainId)
  )
  if (open.length === 0) return {}

  const [name, version, nonce, delay] = await client.multicall({
    contracts: ['name', 'version', 'nonce', 'timelockDelay'].map((functionName) => ({
      address: wallet,
      abi,
      functionName
    }))
  })
  if (nonce!.status !== 'success') {
    // No wallet at this address on this chain, or the chain is unreachable.
    const code = await client.getCode({ address: wallet })
    if (code == null || code === '0x') return {}
    throw nonce!.error
  }
  // Only modern Extended wallets have a timelock.
  if (name!.status !== 'success' || version!.status !== 'success' || delay!.status !== 'success') return {}
  if (!isModernWallet(String(version!.result))) return {}

  const readyAt = readyAtLoader(client, wallet)
  const now = BigInt(Math.floor(Date.now() / 1000))
  const entries = await Promise.all(
    open.map(async (row) => {
      const { request: args, signatures, ownerSigners } = row
      const hashAt = scheduleHashAt({
        chainId,
        wallet,
        name: String(name!.result),
        version: String(version!.result),
        args
      })
      const currentNonce = BigInt(nonce!.result as bigint)
      let pinned: bigint | undefined
      try {
        pinned = args.txnNonce != null && args.txnNonce !== '' ? BigInt(args.txnNonce) : undefined
        hashAt(pinned ?? currentNonce)
      } catch {
        // A call that cannot be hashed cannot have been scheduled. Only this
        // row is skipped: chain reads below stay outside the catch.
        return null
      }
      const found = await findSchedule({
        pinned,
        recorded: args.scheduledNonce,
        currentNonce,
        // With the timelock off, nothing new can have been scheduled.
        depth: walkPast || BigInt(delay!.result as bigint) > 0n ? WALK_DEPTH : 0n,
        hashAt,
        readyAt,
        approves: async (hash) => {
          if (await signaturesApprove(hash, signatures, ownerSigners)) return true
          const approved = await client.readContract({
            address: wallet,
            abi,
            functionName: 'getApprovedOwners',
            args: [hash]
          })
          return (approved as string[]).length > 0
        }
      })
      if (found == null) return null
      const validUntil = transactionValidUntil(args)
      if (found.readyAt !== SCHEDULE_EXECUTED_SENTINEL && validUntil !== 0n && validUntil < now) return null
      return [row.id, found] as const
    })
  )
  return Object.fromEntries(entries.filter((entry) => entry != null))
}
