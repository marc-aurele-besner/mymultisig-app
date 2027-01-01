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
export const WALK_DEPTH = 100n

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

// Calls folded into one multicall.
const CALLS_PER_READ = 250

// Collects what is asked for in one tick and reads it together.
const batched = <K, V>(run: (keys: K[]) => Promise<V[]>) => {
  let queue: K[] = []
  let flush: Promise<V[]> | null = null
  return async (keys: K[]): Promise<V[]> => {
    const start = queue.length
    queue.push(...keys)
    flush ??= new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
      const batch = queue
      queue = []
      flush = null
      return run(batch)
    })
    return (await flush).slice(start, start + keys.length)
  }
}

// Keeps the answer for each hash: one that was asked for is not read again.
const remember = <T>(kept: Map<`0x${string}`, Promise<T>>, hashes: `0x${string}`[], read: Promise<T[]>) =>
  hashes.forEach((hash, i) => {
    const answer = read.then((values) => values[i]!)
    // Only those that are asked for have to hear that it failed.
    answer.catch(() => {})
    kept.set(hash, answer)
  })

// The chain reads of one wallet's schedules. `spend` is called before each RPC
// request and may refuse it by throwing. What was read stays with the reader, so
// rows and later calls that share a hash do not read it again.
export const scheduleReader = (client: PublicClient, wallet: `0x${string}`, spend: () => void = () => {}) => {
  // Every request is paid for before the first is made, so that a refusal
  // leaves none running unheard.
  const multicall = async <T>(functionName: string, hashes: `0x${string}`[]): Promise<T[]> => {
    const chunks: `0x${string}`[][] = []
    for (let i = 0; i < hashes.length; i += CALLS_PER_READ) chunks.push(hashes.slice(i, i + CALLS_PER_READ))
    chunks.forEach(() => spend())
    const values = await Promise.all(
      chunks.map(
        (chunk) =>
          client.multicall({
            allowFailure: false,
            batchSize: 0,
            contracts: chunk.map((hash) => ({ address: wallet, abi, functionName, args: [hash] }))
          }) as Promise<unknown[]>
      )
    )
    return values.flat() as T[]
  }

  // Hashes that read as scheduled: the ones whose approvals may be asked for.
  const scheduled = new Set<`0x${string}`>()
  const readScheduled = batched(async (hashes: `0x${string}`[]) => {
    const values = await multicall<bigint>('scheduledReadyAt', hashes)
    hashes.forEach((hash, i) => {
      if (values[i]! > 0n) scheduled.add(hash)
    })
    return values
  })
  const readyAts = new Map<`0x${string}`, Promise<bigint>>()
  const readyAt = (hashes: `0x${string}`[]) => {
    const unread = Array.from(new Set(hashes.filter((hash) => !readyAts.has(hash))))
    if (unread.length > 0) remember(readyAts, unread, readScheduled(unread))
    return Promise.all(hashes.map((hash) => readyAts.get(hash)!))
  }

  const readApprovals = batched(async (hashes: `0x${string}`[]): Promise<(readonly string[])[]> => {
    if (client.chain?.contracts?.multicall3 != null) return multicall('getApprovedOwners', hashes)
    hashes.forEach(() => spend())
    return Promise.all(
      hashes.map((hash) => {
        return client.readContract({
          address: wallet,
          abi,
          functionName: 'getApprovedOwners',
          args: [hash]
        }) as Promise<readonly string[]>
      })
    )
  })
  const approvals = new Map<`0x${string}`, Promise<readonly string[]>>()
  const approvedOwners = (hash: `0x${string}`) => {
    if (!approvals.has(hash)) {
      // With it, every schedule seen so far that was not asked about.
      const wanted = [hash, ...Array.from(scheduled).filter((other) => other !== hash && !approvals.has(other))]
      remember(approvals, wanted, readApprovals(wanted))
    }
    return approvals.get(hash)!
  }

  let head: ReturnType<typeof readHead> | undefined
  const readHead = () => {
    spend()
    return client.multicall({
      contracts: ['name', 'version', 'nonce', 'timelockDelay'].map((functionName) => ({
        address: wallet,
        abi,
        functionName
      }))
    })
  }

  return { head: () => (head ??= readHead()), readyAt, approvedOwners }
}

export type ScheduleReader = ReturnType<typeof scheduleReader>

type ReadOptions = {
  walkPast?: boolean
  // Shared by the calls of one read, when there are several.
  reader?: ScheduleReader
  // Whether a row's own signatures are for a hash, for a caller that bounds the
  // recoveries. signaturesApprove when not given.
  approves?: (hash: `0x${string}`, row: ScheduleRow) => Promise<boolean>
  // Keeps one row's failure to itself: the row is left out and the others are
  // returned. `unread` when it was the chain that could not be read.
  onRowError?: (id: string, error: unknown, unread: boolean) => void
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
  {
    walkPast = false,
    reader = scheduleReader(client, wallet),
    approves = (hash, row) => signaturesApprove(hash, row.signatures, row.ownerSigners),
    onRowError
  }: ReadOptions = {}
): Promise<Record<string, FoundSchedule>> => {
  const open = rows.filter(
    ({ request }) => request.mode !== 'userop' && (request.chainId == null || request.chainId === chainId)
  )
  if (open.length === 0) return {}

  const [name, version, nonce, delay] = await reader.head()
  if (nonce!.status !== 'success') {
    // No wallet at this address on this chain, or the chain is unreachable.
    const code = await client.getCode({ address: wallet })
    if (code == null || code === '0x') return {}
    throw nonce!.error
  }
  // Only modern Extended wallets have a timelock.
  if (name!.status !== 'success' || version!.status !== 'success' || delay!.status !== 'success') return {}
  if (!isModernWallet(String(version!.result))) return {}

  const unread = new WeakSet<object>()
  const fromChain = <T>(read: Promise<T>) =>
    read.catch((error) => {
      if (error instanceof Object) unread.add(error)
      throw error
    })
  // Identical calls hash once per nonce.
  const hashes = new Map<string, Map<bigint, `0x${string}`>>()
  const now = BigInt(Math.floor(Date.now() / 1000))
  const entries = await Promise.all(
    open.map(async (row) => {
      try {
        const { request: args } = row
        const computeHash = scheduleHashAt({
          chainId,
          wallet,
          name: String(name!.result),
          version: String(version!.result),
          args
        })
        const call = JSON.stringify([args.to, args.value, args.data, args.txnGas, args.validUntil, args.operation])
        let ofCall = hashes.get(call)
        if (ofCall == null) hashes.set(call, (ofCall = new Map()))
        const hashAt = (nonce: bigint) => {
          let hash = ofCall.get(nonce)
          if (hash == null) ofCall.set(nonce, (hash = computeHash(nonce)))
          return hash
        }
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
          readyAt: (wanted) => fromChain(reader.readyAt(wanted)),
          approves: async (hash) =>
            (await approves(hash, row)) || (await fromChain(reader.approvedOwners(hash))).length > 0
        })
        if (found == null) return null
        const validUntil = transactionValidUntil(args)
        if (found.readyAt !== SCHEDULE_EXECUTED_SENTINEL && validUntil !== 0n && validUntil < now) return null
        return [row.id, found] as const
      } catch (error) {
        if (onRowError == null) throw error
        onRowError(row.id, error, error instanceof Object && unread.has(error))
        return null
      }
    })
  )
  return Object.fromEntries(entries.filter((entry) => entry != null))
}
