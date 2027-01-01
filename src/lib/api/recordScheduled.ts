// Records a request as executed when its timelock schedule was run somewhere
// else than the request page. Everything is read from the chain by the server,
// on the request's own chain: the schedule is marked run, the transaction that
// ran it is found, and its logs show the call succeeded. Nothing a client says
// about the run is believed, and what cannot be read changes nothing.

import { createHash } from 'crypto'
import { and, eq, sql } from 'drizzle-orm'
import {
  decodeFunctionResult,
  encodeFunctionData,
  isAddress,
  parseEventLogs,
  recoverAddress,
  type Abi,
  type AbiEvent,
  type Address,
  type Hex
} from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { serverClient } from '../chain/rpc'
import { filterOwners, withDeadline } from '../chain/walletChain'
import { trackTransactionExecuted } from '../channlize/events'
import { getDb } from '../db/neon'
import { multisigRequests } from '../db/schema'
import { loggedResult, recordedResult, type ExecutionResult, type WalletEvent } from './executionResult'
import { CLOCK_TOLERANCE_MS, recordedElsewhere, writeExecutionRecord } from './recordExecution'
import { requestChainId } from './requestAccess'
import { listOf } from './signatureArrays'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'
import { isModernWallet } from '../../utils/contractVersions'
import { scheduleHashAt, scheduleReader, WALK_DEPTH, type ScheduleReader } from '../../utils/queueSchedules'
import { SCHEDULE_EXECUTED_SENTINEL, type FoundSchedule } from '../../utils/scheduleLookup'

const abi = MyMultiSigExtended as Abi
const executedEvent = abi.find(
  (item) => item.type === 'event' && item.name === 'ScheduledTransactionExecuted'
) as AbiEvent

// Anyone may be able to add a request, so the work one read asks for is
// bounded, however many there are: identical requests make the same call, whose
// schedules are read once, and what is known of their signatures is kept, so
// that a later read goes on where this one stopped. A group is only decided once
// all of it was looked at, or two of it have good evidence.
const MAX_GROUPS = 100
const GROUPS_PER_WAVE = 10
const MAX_SIGNATURES = 100
// RPC requests for one read. A lookup of one execution on an RPC that refuses
// wide log ranges takes about half of them.
const RPC_BUDGET = 60
// Signature recoveries for one read, about 1 ms of CPU each.
const RECOVERIES_PER_READ = 2_000
// Claimed signers asked about in one RPC request, and such requests in one read.
const OWNERS_PER_READ = 1_000
const OWNER_READS = 10
// Nonces named by requests (pinned or recorded) that one read looks up. One
// without a schedule is not looked up again for a while.
const NAMED_PER_READ = 1_000
const REMEMBER_MS = 10 * 60_000
const MAX_UNSCHEDULED = 100_000
const MAX_SIGNERS = 200_000
const MAX_SCANS = 100_000
// How long the answer about one execution is reused, so that one which cannot
// be recorded (the call failed, the logs are not served) is not searched for on
// every read.
const CACHE_MS = 60_000
const MAX_CACHED = 1_000
const MAX_REMEMBERED = 10_000

type Row = typeof multisigRequests.$inferSelect

// The transaction that ran a schedule.
type Execution = ExecutionResult & { txHash: Hex; time: bigint }

const argsOf = (row: Row) => row.request as unknown as MultiSigExecTransactionArgs

// A stored signature that can be recovered, beside the signer it claims.
type Pair = { signature: Hex; signer: string } | null

// A request with what could tie a run to it.
type Candidate = {
  row: Row
  pinned?: bigint
  // The nonce recorded when it was scheduled.
  recorded?: string
  pairs: Pair[]
  // Of the pairs: rows that hold the same ones share what is known of them.
  digest: string
}

class BudgetSpent extends Error {}

// Called before each RPC request of one read.
type Spend = () => void

const budget = (requests: number) => {
  let left = requests
  const state = {
    refused: false,
    spend: () => {
      if (left === 0) {
        state.refused = true
        throw new BudgetSpent('no RPC requests left for this read')
      }
      left--
    }
  }
  return state
}

// The first block at which the schedule reads as run. Needs an RPC that serves
// past state.
const executionBlock = async (chainId: number, wallet: Address, hash: Hex, spend: Spend): Promise<bigint> => {
  const client = serverClient(chainId)
  const data = encodeFunctionData({ abi, functionName: 'scheduledReadyAt', args: [hash] })
  let low = 0n
  spend()
  let high = await withDeadline(client.getBlockNumber({ cacheTime: 0 }))
  while (low < high) {
    const middle = (low + high) / 2n
    // No data before the wallet was deployed.
    spend()
    const result = (await withDeadline(client.call({ to: wallet, data, blockNumber: middle }))).data
    const run =
      result != null &&
      decodeFunctionResult({ abi, functionName: 'scheduledReadyAt', data: result }) === SCHEDULE_EXECUTED_SENTINEL
    if (run) high = middle
    else low = middle + 1n
  }
  return low
}

const executionLog = async (chainId: number, wallet: Address, hash: Hex, spend: Spend) => {
  const client = serverClient(chainId)
  const logs = async (fromBlock: bigint | 'earliest', toBlock: bigint | 'latest') => {
    spend()
    return withDeadline(
      client.getLogs({ address: wallet, event: executedEvent, args: { txHash: hash }, fromBlock, toBlock })
    )
  }
  try {
    return (await logs('earliest', 'latest'))[0]
  } catch (e) {
    if (e instanceof BudgetSpent) throw e
    // Many RPCs refuse a wide range: find the block and ask for it alone.
    const block = await executionBlock(chainId, wallet, hash, spend)
    return (await logs(block, block))[0]
  }
}

const readExecution = async (
  chainId: number,
  wallet: Address,
  { hash, nonce }: FoundSchedule,
  spend: Spend
): Promise<Execution | null> => {
  const log = await executionLog(chainId, wallet, hash, spend)
  if (log?.transactionHash == null) return null
  const client = serverClient(chainId)
  spend()
  const receipt = await withDeadline(client.getTransactionReceipt({ hash: log.transactionHash }))
  if (receipt.status !== 'success') return null
  const events = parseEventLogs({
    abi,
    logs: receipt.logs.filter((entry) => entry.address.toLowerCase() === wallet)
  }) as unknown as WalletEvent[]
  const ran = events.findIndex((e) => e.eventName === 'ScheduledTransactionExecuted' && e.args.txHash === hash)
  if (ran < 0) return null
  // executeScheduled logs how the call went just before. It stays run when the
  // call failed without revert data.
  const result = loggedResult(events.slice(0, ran), nonce)
  if (result == null) return null
  spend()
  const block = await withDeadline(client.getBlock({ blockNumber: receipt.blockNumber }))
  return { ...result, txHash: log.transactionHash, time: block.timestamp }
}

const cache = new Map<string, { expires: number; execution: Execution | null }>()
// When each group of identical requests was last looked at: those that waited
// longest go first, so that every one is reached over successive reads.
const lookedAt = new Map<string, number>()
let looks = 0
// Groups that are read on their own, having not fitted in a read with others.
const apart = new Set<string>()

export const clearExecutionCache = () => {
  cache.clear()
  lookedAt.clear()
  apart.clear()
  scans.clear()
  owners.clear()
  unscheduled.clear()
}

const cacheKey = (chainId: number, wallet: Address, hash: Hex) => `${chainId}:${wallet}:${hash}`

// What was found out about this execution a short while ago, if anything.
const cachedExecution = (chainId: number, wallet: Address, hash: Hex) => {
  const cached = cache.get(cacheKey(chainId, wallet, hash))
  return cached != null && cached.expires > Date.now() ? cached : undefined
}

const findExecution = async (chainId: number, wallet: Address, schedule: FoundSchedule, spend: Spend) => {
  const cached = cachedExecution(chainId, wallet, schedule.hash)
  if (cached != null) return cached.execution
  let execution: Execution | null = null
  try {
    execution = await readExecution(chainId, wallet, schedule, spend)
  } catch (e) {
    // Not an answer about the execution: a later read asks again.
    if (e instanceof BudgetSpent) throw e
    console.error('could not read a scheduled execution', (e as Error).message)
  }
  if (cache.size >= MAX_CACHED) cache.clear()
  cache.set(cacheKey(chainId, wallet, schedule.hash), { expires: Date.now() + CACHE_MS, execution })
  return execution
}

// Which of a set of signatures were found, or found not, to be for a hash: one
// bit each. This never goes out of date.
const scans = new Map<string, { matched: bigint; failed: bigint }>()
// Whether a claimed signer is an owner of a wallet, for a while.
const owners = new Map<string, { owner: boolean; expires: number }>()
// Used nonces that had no schedule for a group's call, and until when to say so.
const unscheduled = new Map<string, number>()

// Drops the oldest entry of a full map.
const keep = <V>(map: Map<string, V>, max: number, key: string, value: V) => {
  if (!map.has(key) && map.size >= max) map.delete(map.keys().next().value!)
  map.set(key, value)
}

// What one read may still spend, for all its groups.
type Work = { recoveries: number; ownerReads: number; named: number; asked: Set<string> }

const ownerKey = (chainId: number, wallet: Address, signer: string) => `${chainId}:${wallet}:${signer}`

const ownerOf = (chainId: number, wallet: Address, signer: string) => {
  const known = owners.get(ownerKey(chainId, wallet, signer))
  return known != null && known.expires > Date.now() ? known.owner : undefined
}

const askOwners = async (chainId: number, wallet: Address, signers: string[], work: Work, spend: Spend) => {
  spend()
  const found = new Set(await filterOwners(chainId, wallet, signers))
  for (const signer of signers) {
    const key = ownerKey(chainId, wallet, signer)
    work.asked.add(key)
    keep(owners, MAX_SIGNERS, key, { owner: found.has(signer), expires: Date.now() + REMEMBER_MS })
  }
}

// Asks about the claimed signers not yet known, as far as this read goes.
const learnOwners = async (chainId: number, wallet: Address, candidates: Candidate[], work: Work, spend: Spend) => {
  const unknown = new Set<string>()
  for (const { pairs } of candidates) {
    for (const pair of pairs) {
      if (pair != null && ownerOf(chainId, wallet, pair.signer) == null) unknown.add(pair.signer)
    }
  }
  const signers = Array.from(unknown)
  for (let i = 0; i < signers.length && work.ownerReads > 0; i += OWNERS_PER_READ) {
    work.ownerReads--
    await askOwners(chainId, wallet, signers.slice(i, i + OWNERS_PER_READ), work, spend)
  }
}

// Whether an owner's signature stored on the request is for this hash, and whose.
// undefined when this read cannot tell yet.
const signedBy = async (
  chainId: number,
  wallet: Address,
  { pairs, digest }: Candidate,
  hash: Hex,
  work: Work
): Promise<string | null | undefined> => {
  const key = `${hash}:${digest}`
  let { matched, failed } = scans.get(key) ?? { matched: 0n, failed: 0n }
  let settled = true
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i]
    if (pair == null) continue
    const owner = ownerOf(chainId, wallet, pair.signer)
    if (owner !== true) {
      if (owner == null) settled = false
      continue
    }
    const bit = 1n << BigInt(i)
    if (matched & bit) return pair.signer
    if (failed & bit) continue
    if (work.recoveries === 0) {
      settled = false
      break
    }
    work.recoveries--
    let recovered: string | null = null
    try {
      recovered = (await recoverAddress({ hash, signature: pair.signature })).toLowerCase()
    } catch {
      // Not an ECDSA signature.
    }
    if (recovered === pair.signer) matched |= bit
    else failed |= bit
    keep(scans, MAX_SCANS, key, { matched, failed })
    if (matched & bit) return pair.signer
  }
  return settled ? null : undefined
}

// Requests that make the same call on the same chain, whatever their nonce.
type Group = { key: string; chainId: number; candidates: Candidate[] }

// A nonce the wallet has used: only such a schedule can have run.
const usedNonce = (value: unknown, current: bigint): bigint | undefined => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined
  const nonce = BigInt(value)
  return nonce < current ? nonce : undefined
}

// The schedules of a group's call.
type Schedules = {
  current: bigint
  hashAt: (nonce: bigint) => Hex
  // The nonces that have a schedule, live or run, newest first.
  scheduled: { nonce: bigint; hash: Hex; run: boolean }[]
  // Nonces from here on are looked at for every unpinned request.
  floor: bigint
}

// Read once for the whole group. null when the wallet has no timelock. When not
// all the nonces it names could be looked up, 'more' if some were and 'waiting'
// if this read had none left for it.
const readGroupSchedules = async (
  { key, chainId, candidates }: Group,
  wallet: Address,
  reader: ScheduleReader,
  work: Work
): Promise<Schedules | null | 'more' | 'waiting'> => {
  const [name, version, nonce, delay] = await reader.head()
  if (nonce!.status !== 'success') {
    const code = await serverClient(chainId).getCode({ address: wallet })
    if (code == null || code === '0x') return null
    throw nonce!.error
  }
  if (name!.status !== 'success' || version!.status !== 'success' || delay!.status !== 'success') return null
  if (!isModernWallet(String(version!.result))) return null

  const current = BigInt(nonce!.result as bigint)
  const hashes = new Map<bigint, Hex>()
  const compute = scheduleHashAt({
    chainId,
    wallet,
    name: String(name!.result),
    version: String(version!.result),
    args: argsOf(candidates[0]!.row)
  })
  const hashAt = (at: bigint) => {
    let hash = hashes.get(at)
    if (hash == null) hashes.set(at, (hash = compute(at)))
    return hash
  }
  // With the timelock off, only the nonces the requests name are read.
  let floor = current
  if (BigInt(delay!.result as bigint) > 0n) floor = current > WALK_DEPTH ? current - WALK_DEPTH : 0n
  const wanted = new Set<bigint>()
  for (let at = current - 1n; at >= floor; at--) wanted.add(at)
  let left = false
  const allowed = work.named
  for (const { pinned, recorded } of candidates) {
    const named = pinned ?? usedNonce(recorded, current)
    if (named == null || named >= current || wanted.has(named)) continue
    if ((unscheduled.get(`${key}:${named}`) ?? 0) > Date.now()) continue
    if (work.named === 0) left = true
    else {
      work.named--
      wanted.add(named)
    }
  }
  const took = allowed - work.named
  const nonces = Array.from(wanted).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
  const values = await reader.readyAt(nonces.map(hashAt))
  nonces.forEach((at, i) => {
    if (at < floor && values[i] === 0n) keep(unscheduled, MAX_UNSCHEDULED, `${key}:${at}`, Date.now() + REMEMBER_MS)
  })
  // Not all of the group's schedules are known: nothing is decided yet.
  if (left) return took > 0 ? 'more' : 'waiting'
  const scheduled = nonces.flatMap((at, i) =>
    values[i]! > 0n ? [{ nonce: at, hash: hashAt(at), run: values[i] === SCHEDULE_EXECUTED_SENTINEL }] : []
  )
  return { current, hashAt, scheduled, floor }
}

// Identical requests share a hash and one execution belongs to one of them: the
// one recorded as scheduled at that nonce, else the one an owner signed for it.
// null when that does not single one out, undefined when there is more of the
// group to look at in a later read.
const rowThatRan = async (
  chainId: number,
  wallet: Address,
  candidates: Candidate[],
  { current, hashAt, scheduled, floor }: Schedules,
  { nonce, hash }: Schedules['scheduled'][number],
  work: Work,
  spend: Spend
): Promise<Row | null | undefined> => {
  const pinnedHere = ({ pinned }: Candidate) => pinned == null || pinned === nonce
  const named = candidates.filter((c) => c.recorded === String(nonce) && pinnedHere(c))
  const within = candidates.filter((c) => pinnedHere(c) && (c.pinned != null || nonce >= floor))
  await learnOwners(chainId, wallet, named, work, spend)
  const signed = (candidate: Candidate, at: Hex) => signedBy(chainId, wallet, candidate, at, work)

  // A record is a hint: it is set aside when the signatures are not for its
  // nonce and are for the current one, so signed after that schedule.
  const recordHolds = async (candidate: Candidate, at: Hex) => {
    const here = await signed(candidate, at)
    if (here !== null) return here === undefined ? undefined : true
    const now = await signed(candidate, hashAt(current))
    return now === undefined ? undefined : now === null
  }

  const claims: { row: Row; signer?: string }[] = []
  let unsettled = false
  for (const candidate of named) {
    const holds = candidate.pinned != null || (await recordHolds(candidate, hash))
    if (holds === undefined) unsettled = true
    else if (holds) claims.push({ row: candidate.row })
    if (claims.length > 1) return null
  }
  if (unsettled) return undefined
  if (claims.length === 1) return claims[0]!.row

  // Whether the request belongs to another schedule of the same call: the one
  // its record names, or a newer one it is signed for.
  const boundElsewhere = async (candidate: Candidate): Promise<boolean | undefined> => {
    if (candidate.pinned != null) return false
    const recorded = usedNonce(candidate.recorded, current)
    if (recorded != null && recorded !== nonce) {
      const other = scheduled.find((entry) => entry.nonce === recorded)
      if (other != null) {
        const holds = await recordHolds(candidate, other.hash)
        if (holds !== false) return holds
      }
    }
    for (const newer of scheduled) {
      if (newer.nonce <= nonce) break
      if (newer.nonce < floor) continue
      const there = await signed(candidate, newer.hash)
      if (there !== null) return there === undefined ? undefined : true
    }
    return false
  }

  await learnOwners(chainId, wallet, within, work, spend)
  for (const candidate of within) {
    const signer = await signed(candidate, hash)
    if (signer === null) continue
    const elsewhere = signer === undefined ? undefined : await boundElsewhere(candidate)
    if (elsewhere === undefined) unsettled = true
    else if (!elsewhere) claims.push({ row: candidate.row, signer: signer! })
    // Two settle it, whatever the rest of the group holds.
    if (claims.length > 1) return null
  }
  if (unsettled) return undefined
  const claim = claims[0]
  if (claim == null) return null
  // The signer may have been removed since an earlier read asked.
  if (!work.asked.has(ownerKey(chainId, wallet, claim.signer!))) {
    await askOwners(chainId, wallet, [claim.signer!], work, spend)
    if (ownerOf(chainId, wallet, claim.signer!) !== true) return undefined
  }
  return claim.row
}

const record = async (row: Row, execution: Execution): Promise<Row | null> => {
  // A request made after the run is not the one that ran.
  if (row.createdAt != null && Number(execution.time) * 1000 < row.createdAt.getTime() - CLOCK_TOLERANCE_MS) return null
  if (await recordedElsewhere(execution.txHash, row)) return null
  // As the request page records it.
  const { batchResults } = recordedResult(
    { multiSigAddress: row.multiSigAddress as Address, request: argsOf(row) },
    execution
  )
  const result = { executionTxHash: execution.txHash, ...(batchResults != null ? { batchResults } : {}) }
  const dateExecuted = new Date(Number(execution.time) * 1000).toISOString()
  // Only a row still open is written, so recording twice does nothing.
  const written = await writeExecutionRecord(execution.txHash, row, (unrecorded) =>
    getDb()
      .update(multisigRequests)
      .set({
        request: sql`${multisigRequests.request} || ${JSON.stringify(result)}::jsonb`,
        isExecuted: true,
        isSuccessful: true,
        dateExecuted
      })
      .where(
        and(
          eq(multisigRequests.id, row.id),
          eq(multisigRequests.isExecuted, false),
          eq(multisigRequests.isCancelled, false),
          unrecorded
        )
      )
      .returning({ id: multisigRequests.id })
  )
  if (written.length === 0) return null
  await trackTransactionExecuted({ requestId: row.id, multiSigAddress: row.multiSigAddress, isSuccessful: true })
  return {
    ...row,
    request: { ...(row.request as Record<string, unknown>), ...result },
    isExecuted: true,
    isSuccessful: true,
    dateExecuted
  }
}

// Null for a row nothing ties a run to, or whose call cannot be scheduled. No
// chain read, so such a row takes no part in any limit.
const callOf = (wallet: Address, row: Row): { key: string; chainId: number; candidate: Candidate } | null => {
  if (row.isExecuted || row.isCancelled) return null
  const chainId = requestChainId(row.request)
  if (chainId == null) return null
  const args = argsOf(row)
  if (args.mode === 'userop') return null
  const recorded = typeof args.scheduledNonce === 'string' ? args.scheduledNonce : undefined
  const signers = listOf<unknown>(row.ownerSigners)
  const pairs: Pair[] = listOf<unknown>(row.signatures)
    .slice(0, MAX_SIGNATURES)
    .map((signature, i) => {
      const signer = signers[i]
      // Shorter than 65 bytes cannot be recovered.
      if (typeof signature !== 'string' || signature.length < 132) return null
      if (typeof signer !== 'string' || !isAddress(signer, { strict: false })) return null
      return { signature: signature as Hex, signer: signer.toLowerCase() }
    })
  if (recorded == null && pairs.every((pair) => pair == null)) return null
  try {
    const pinned = args.txnNonce != null && args.txnNonce !== '' ? BigInt(args.txnNonce) : undefined
    // No wallet has such a nonce.
    if (pinned != null && pinned < 0n) return null
    const hash = scheduleHashAt({ chainId, wallet, name: '', version: '0.5.0', args })(0n)
    const digest = createHash('sha256').update(JSON.stringify(pairs)).digest('base64')
    return { key: `${chainId}:${wallet}:${hash}`, chainId, candidate: { row, pinned, recorded, pairs, digest } }
  } catch {
    return null
  }
}

// The groups this read looks at, each complete: the one of the request that was
// asked for, then those that waited longest. Nothing a client wrote on a row
// decides the order.
const groupsToCheck = (wallet: Address, rows: Row[], askedFor?: string): Group[] => {
  const groups = new Map<string, Group>()
  for (const row of rows) {
    const call = callOf(wallet, row)
    if (call == null) continue
    const group = groups.get(call.key) ?? { key: call.key, chainId: call.chainId, candidates: [] }
    group.candidates.push(call.candidate)
    groups.set(call.key, group)
  }
  const ranked = Array.from(groups.values(), (group) => ({
    group,
    asked: group.candidates.some(({ row }) => row.id === askedFor),
    looked: lookedAt.get(group.key) ?? 0,
    tie: Math.random()
  })).sort((a, b) => Number(b.asked) - Number(a.asked) || a.looked - b.looked || a.tie - b.tie)

  return ranked.slice(0, MAX_GROUPS).map(({ group }) => group)
}

const markLookedAt = (key: string) => {
  if (lookedAt.size >= MAX_REMEMBERED) lookedAt.clear()
  lookedAt.set(key, ++looks)
}

const readApart = (key: string) => {
  if (apart.size >= MAX_REMEMBERED) apart.clear()
  apart.add(key)
}

// The groups read together, in order. One that did not fit with others before is
// read alone.
const wavesOf = (groups: Group[]): Group[][] => {
  const waves: Group[][] = []
  let open: Group[] = []
  for (const group of groups) {
    if (apart.has(group.key)) {
      waves.push([group])
      continue
    }
    if (open.length === 0 || open.length === GROUPS_PER_WAVE) waves.push((open = []))
    open.push(group)
  }
  return waves
}

// What is left of the work a read does on signatures.
const workLeft = ({ recoveries, ownerReads }: Work) => recoveries + ownerReads

// Records the runs of one group's schedules, those waiting longest first. When
// the budget runs out, the ones not reached keep their place. `first`: no other
// group came before in this read, so the run it stopped at has had all a read
// can give and goes behind the others. False when there is more of the group to
// look at.
const recordGroup = async (
  wallet: Address,
  { chainId, candidates }: Group,
  schedules: Schedules,
  recorded: Map<string, Row>,
  work: Work,
  spend: Spend,
  first: boolean
) => {
  let complete = true
  const runKey = (hash: Hex) => `run:${cacheKey(chainId, wallet, hash)}`
  const runs = schedules.scheduled
    .filter((entry) => entry.run)
    .sort((a, b) => (lookedAt.get(runKey(a.hash)) ?? 0) - (lookedAt.get(runKey(b.hash)) ?? 0))
  // One at a time: each write is what the next duplicate check reads.
  for (const [i, schedule] of runs.entries()) {
    const before = workLeft(work)
    let decided = true
    try {
      // Already searched for and not recordable: nothing to read again.
      const known = cachedExecution(chainId, wallet, schedule.hash)
      if (known == null || known.execution?.success === true) {
        const open = candidates.filter(({ row }) => !recorded.has(row.id))
        const row = await rowThatRan(chainId, wallet, open, schedules, schedule, work, spend)
        decided = row !== undefined
        const found = { ...schedule, readyAt: SCHEDULE_EXECUTED_SENTINEL, confirmed: true }
        const execution = row == null ? null : await findExecution(chainId, wallet, found, spend)
        if (row != null && execution?.success === true) {
          const updated = await record(row, execution)
          if (updated != null) recorded.set(updated.id, updated)
        }
      }
    } catch (e) {
      if (e instanceof BudgetSpent) {
        if (first && i === 0) markLookedAt(runKey(schedule.hash))
        throw e
      }
      console.error('could not record a scheduled execution', (e as Error).message)
    }
    if (!decided) complete = false
    // One that had nothing left to work with keeps its place.
    if (decided || workLeft(work) < before) markLookedAt(runKey(schedule.hash))
  }
  return complete
}

// The same rows, with those found to have run through the timelock recorded and
// returned as executed. Never throws. A row stored without a chain is left as
// it is: it has no chain of its own to check. `askedFor` is looked at first.
export const recordScheduledExecutions = async (
  multiSigAddress: string,
  rows: Row[],
  askedFor?: string,
  rpcBudget = RPC_BUDGET
): Promise<Row[]> => {
  const wallet = multiSigAddress.toLowerCase() as Address
  const recorded = new Map<string, Row>()
  const budgetState = budget(rpcBudget)
  const { spend } = budgetState
  const readers = new Map<number, ScheduleReader>()
  // Groups dealt with in this read.
  let handled = 0
  const work: Work = {
    recoveries: RECOVERIES_PER_READ,
    ownerReads: OWNER_READS,
    named: NAMED_PER_READ,
    asked: new Set()
  }
  try {
    // A wave's schedules are read together.
    for (const wave of wavesOf(groupsToCheck(wallet, rows, askedFor))) {
      for (const chainId of Array.from(new Set(wave.map((group) => group.chainId)))) {
        const onChain = wave.filter((group) => group.chainId === chainId)
        // A wallet or chain read that fails leaves its groups as they are.
        const schedules = await Promise.all(
          onChain.map(async (group) => {
            try {
              if (!readers.has(chainId)) readers.set(chainId, scheduleReader(serverClient(chainId), wallet, spend))
              return await readGroupSchedules(group, wallet, readers.get(chainId)!, work)
            } catch (e) {
              // One refusal of the budget reaches every group waiting on it.
              if (!(e instanceof BudgetSpent)) console.error('could not read the schedules', (e as Error).message)
              return null
            }
          })
        )
        // Out of budget: what is left stays open for a later read. Groups that
        // had the whole read and did not fit are read apart from then on, and
        // one that does not fit alone goes behind the others. Otherwise they
        // keep their place, and go first.
        if (budgetState.refused) {
          if (handled === 0) {
            if (onChain.length > 1) onChain.forEach((group) => readApart(group.key))
            else markLookedAt(onChain[0]!.key)
          }
          return rows.map((row) => recorded.get(row.id) ?? row)
        }
        for (const [i, group] of onChain.entries()) {
          const first = handled === 0
          const before = workLeft(work)
          const read = schedules[i]
          let complete = read !== 'waiting'
          try {
            if (typeof read === 'object' && read != null)
              complete = await recordGroup(wallet, group, read, recorded, work, spend, first)
          } catch (e) {
            if (e instanceof BudgetSpent) {
              readApart(group.key)
              if (first) markLookedAt(group.key)
            }
            throw e
          }
          // One that had nothing left to work with goes first next time.
          if (complete || workLeft(work) < before) markLookedAt(group.key)
          handled++
        }
      }
    }
  } catch (e) {
    if (!(e instanceof BudgetSpent)) console.error('could not record the scheduled executions', (e as Error).message)
  }
  return rows.map((row) => recorded.get(row.id) ?? row)
}
