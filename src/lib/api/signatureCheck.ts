// Whether the stored off-chain signatures of queued requests still hold, read
// from the chain by the server. scheduleTransaction consumes the wallet nonce,
// so an unpinned request signed before it keeps signatures the wallet refuses,
// and a request pinned to that nonce can no longer run at all. Only modern
// Extended wallets have a timelock; nothing is judged on other wallets.
//
// "Could not read" is never "stale": it is reported as `unknown`. So is what one
// read had no CPU left for; a later read goes on from there.

import { createHash } from 'crypto'
import { isAddress, isAddressEqual, isHex, recoverAddress, type Address, type Hex } from 'viem'

import { SERVER_CHAINS, serverClient } from '../chain/rpc'
import { filterOwners, hasCode, isValidContractSignature, readWalletFields } from '../chain/walletChain'
import { requestChainId } from './requestAccess'
import { listOf } from './signatureArrays'
import type { MultiSigExecTransactionArgs, SignatureCheck } from '../../models/MultiSigs'
import { isModernWallet } from '../../utils/contractVersions'
import { readSchedules, scheduleHashAt, type ScheduleRow } from '../../utils/queueSchedules'

export type CheckedRow = {
  id: string
  request: unknown
  signatures: string[]
  ownerSigners: string[]
  txnNonce?: string | null
  isExecuted: boolean
  isCancelled: boolean
}

export const SIGNATURES_UNCHECKED_MESSAGE =
  'Could not tell whether these signatures still verify on chain. Nothing was changed; try again in a moment.'

const argsOf = (row: CheckedRow) => row.request as MultiSigExecTransactionArgs
const signaturesOf = (row: CheckedRow) => listOf(row.signatures)
const signersOf = (row: CheckedRow) => listOf(row.ownerSigners)

// Open requests that hold wallet signatures. UserOps use the EntryPoint nonce.
export const hasSignaturesToCheck = (row: CheckedRow): boolean =>
  !row.isExecuted &&
  !row.isCancelled &&
  typeof row.request === 'object' &&
  row.request != null &&
  argsOf(row).mode !== 'userop' &&
  signaturesOf(row).length > 0

// What one chain says about one row. 'holds' also stands for "not judged here".
type Answer = 'holds' | SignatureCheck

// POST and PATCH store what they are sent, and anyone may be able to add a
// request, so the work a row can ask for is bounded. No wallet needs this many.
const MAX_CHECKED = 100
const OWNERS_PER_READ = 100

// A stored signature and the signer stored beside it.
type Vote = { signature: Hex; signer: Address }

// Anyone may be able to add a request, so the CPU of one read is bounded,
// however many there are. Signature recoveries, a millisecond or two each:
export const RECOVERIES_PER_READ = 1_000
// Unpinned calls whose signatures do not hold are looked for in the timelock,
// which hashes the call at up to 100 nonces:
export const LOOKUPS_PER_READ = 50
// One where nothing was found is not looked for again for a while. A schedule
// takes the wallet's current nonce, so none appears while the nonce stays. But an
// RPC node that is behind finds nothing too: only a second such answer at the
// same nonce, this much later, is remembered.
const CONFIRM_MS = 60_000
const REMEMBER_MS = 10 * 60_000
const MAX_REMEMBERED = 100_000

// Which of a set of signatures recover to their signer over a hash, and which do
// not: one bit each. This never goes out of date.
const scans = new Map<string, { matched: bigint; failed: bigint }>()
// Rows found with no schedule of their own: since when, and until when not to
// look again (0 while that is not confirmed).
const unscheduled = new Map<string, { since: number; until: number }>()
// When each call was last looked for in the timelock.
const lookedAt = new Map<string, number>()
let looks = 0

export const clearSignatureChecks = () => {
  scans.clear()
  unscheduled.clear()
  lookedAt.clear()
}

// Drops the oldest entry of a full map.
const keep = <V>(map: Map<string, V>, key: string, value: V) => {
  if (!map.has(key) && map.size >= MAX_REMEMBERED) map.delete(map.keys().next().value!)
  map.set(key, value)
}

const isRemembered = (key: string) => (unscheduled.get(key)?.until ?? 0) > Date.now()

const foundNothing = (key: string) => {
  const now = Date.now()
  const seen = unscheduled.get(key)
  // One that was remembered and expired is confirmed again.
  if (seen == null || (seen.until > 0 && seen.until <= now)) keep(unscheduled, key, { since: now, until: 0 })
  else if (now - seen.since >= CONFIRM_MS) keep(unscheduled, key, { since: seen.since, until: now + REMEMBER_MS })
}

type Budget = { recoveries: number; lookups: number }

class BudgetSpent extends Error {}

// Null for what no wallet accepts, whatever the chain says.
const voteOf = (signature: unknown, signer: unknown): Vote | null =>
  typeof signer === 'string' && isAddress(signer, { strict: false }) && isHex(signature)
    ? { signature, signer: signer.toLowerCase() as Address }
    : null

// What is known, and can still be found out, about one row's signatures.
const scanOf = (row: CheckedRow) => {
  const signers = signersOf(row)
  const votes = signaturesOf(row)
    .slice(0, MAX_CHECKED)
    .map((signature, i) => voteOf(signature, signers[i]))
  const digest = createHash('sha256').update(JSON.stringify(votes)).digest('base64')
  const known = (hash: Hex) => scans.get(`${hash}:${digest}`) ?? { matched: 0n, failed: 0n }
  // Anything else is settled without recovering.
  const recoverable = (vote: Vote | null): vote is Vote => vote?.signature.length === 132

  // undefined when this read has no recovery left for it.
  const recovers = async (hash: Hex, i: number, budget: Budget): Promise<boolean | undefined> => {
    const vote = votes[i]!
    if (!recoverable(vote)) return false
    const bit = 1n << BigInt(i)
    if (known(hash).matched & bit) return true
    if (known(hash).failed & bit) return false
    if (budget.recoveries === 0) return undefined
    budget.recoveries--
    let matches = false
    try {
      matches = isAddressEqual(await recoverAddress({ hash, signature: vote.signature }), vote.signer)
    } catch {
      // Not an ECDSA signature.
    }
    const { matched, failed } = known(hash)
    keep(scans, `${hash}:${digest}`, matches ? { matched: matched | bit, failed } : { matched, failed: failed | bit })
    return matches
  }

  // How many recoveries `hash` still needs.
  const pending = (hash: Hex) => {
    const { matched, failed } = known(hash)
    return votes.filter((vote, i) => recoverable(vote) && !((matched | failed) & (1n << BigInt(i)))).length
  }

  // Whether any of them is for this hash, as signaturesApprove says it. Throws
  // when this read cannot tell yet.
  const approves = async (hash: Hex, budget: Budget) => {
    let unsettled = false
    for (let i = 0; i < votes.length; i++) {
      const found = await recovers(hash, i, budget)
      if (found === true) return true
      if (found === undefined) unsettled = true
    }
    if (unsettled) throw new BudgetSpent('no signature recoveries left for this read')
    return false
  }

  return { votes, digest, recovers, pending, approves }
}

// What recovery alone does not settle: the wallet asks an owner that has code
// (EIP-1271). One read says which signers are owners, so a made-up signer is
// never asked anything.
const contractVoteReader = (chainId: number, wallet: Address, signers: Address[]) => {
  let owners: Promise<Set<string>> | undefined
  const readOwners = async () => {
    const found: string[] = []
    for (let i = 0; i < signers.length; i += OWNERS_PER_READ)
      found.push(...(await filterOwners(chainId, wallet, signers.slice(i, i + OWNERS_PER_READ))))
    return new Set(found)
  }
  const codes = new Map<Address, Promise<boolean>>()
  return async (hash: Hex, { signature, signer }: Vote): Promise<boolean> => {
    owners ??= readOwners()
    if (!(await owners).has(signer)) return false
    if (!codes.has(signer)) codes.set(signer, hasCode(chainId, signer))
    if (!(await codes.get(signer)!)) return false
    return isValidContractSignature(chainId, signer, wallet, hash, signature)
  }
}

type Unpinned = { row: CheckedRow; hash: Hex; scan: ReturnType<typeof scanOf> }

// Empty when the wallet is not on this chain.
const checkOnChain = async (
  chainId: number,
  wallet: Address,
  rows: CheckedRow[],
  budget: Budget
): Promise<Map<string, Answer>> => {
  const fields = await readWalletFields(chainId, wallet, ['name', 'version', 'nonce', 'allowOnlyOwnerRequest'])
  const { name, version, nonce, allowOnlyOwnerRequest } = fields
  if (name == null || version == null || nonce == null) return new Map()
  const answers = new Map<string, Answer>(rows.map((row) => [row.id, 'holds']))
  // allowOnlyOwnerRequest only exists on Extended wallets.
  if (!isModernWallet(String(version)) || allowOnlyOwnerRequest == null) return answers

  const toScan: Unpinned[] = []
  // A row that cannot be judged says so for itself only.
  for (const row of rows) {
    try {
      const args = argsOf(row)
      const pinned = row.txnNonce || args.txnNonce
      if (pinned) {
        if (/^\d+$/.test(pinned) && BigInt(pinned) < BigInt(nonce)) answers.set(row.id, { status: 'spent' })
        continue
      }
      let hash: Hex
      try {
        hash = scheduleHashAt({ chainId, wallet, name: String(name), version: String(version), args })(BigInt(nonce))
      } catch {
        continue
      }
      toScan.push({ row, hash, scan: scanOf(row) })
    } catch {
      answers.set(row.id, { status: 'unknown' })
    }
  }

  // Cheapest first, so that no request with many signatures keeps the others
  // from being checked.
  const cheapest = toScan
    .map((entry) => ({ entry, cost: entry.scan.pending(entry.hash) }))
    .sort((a, b) => a.cost - b.cost)
  const unpinned: (Unpinned & { recovered: boolean[] })[] = []
  for (const { entry } of cheapest) {
    const found: (boolean | undefined)[] = []
    for (let i = 0; i < entry.scan.votes.length; i++) found.push(await entry.scan.recovers(entry.hash, i, budget))
    // Never judged from a part of its signatures.
    if (found.includes(undefined)) answers.set(entry.row.id, { status: 'unknown' })
    else unpinned.push({ ...entry, recovered: found as boolean[] })
  }

  const unsettled = unpinned.flatMap(({ scan, recovered }) =>
    scan.votes.flatMap((vote, i) => (vote != null && !recovered[i] ? [vote.signer] : []))
  )
  const contractAccepts = contractVoteReader(chainId, wallet, Array.from(new Set(unsettled)))

  await Promise.all(
    unpinned.map(async ({ row, hash, scan, recovered }) => {
      // A wallet counts one vote per signer: a repeat is not asked again.
      const asked = new Map<Address, Promise<boolean>>()
      try {
        const valid = await Promise.all(
          scan.votes.map((vote, i) => {
            if (vote == null || recovered[i]) return recovered[i]!
            if (!asked.has(vote.signer)) asked.set(vote.signer, contractAccepts(hash, vote))
            return asked.get(vote.signer)!
          })
        )
        if (!valid.includes(false)) return
        // A signature with no signer beside it has none to name here.
        const staleSigners = signersOf(row).filter((_, i) => valid[i] === false)
        answers.set(row.id, { status: 'stale', staleSigners })
      } catch {
        answers.set(row.id, { status: 'unknown' })
      }
    })
  )

  // A scheduled request's signatures were used by its own schedule.
  const outdated = rows.filter((row) => {
    const answer = answers.get(row.id)!
    return answer !== 'holds' && answer.status !== 'unknown'
  })
  await keepScheduled(chainId, wallet, outdated, unpinned, answers, budget)
  return answers
}

// Turns the rows with a confirmed schedule back to 'holds', and those this read
// cannot look for to 'unknown'.
const keepScheduled = async (
  chainId: number,
  wallet: Address,
  outdated: CheckedRow[],
  unpinned: Unpinned[],
  answers: Map<string, Answer>,
  budget: Budget
) => {
  const signed = new Map(unpinned.map((entry) => [entry.row.id, entry]))
  // A pinned request is looked for at its nonce alone, which costs one hash.
  const wanted = outdated.filter((row) => !signed.has(row.id))
  // Identical calls are looked for together.
  const calls = new Map<Hex, { row: CheckedRow; key: string }[]>()
  for (const row of outdated) {
    const entry = signed.get(row.id)
    if (entry == null) continue
    const key = `${entry.hash}:${entry.scan.digest}:${argsOf(row).scheduledNonce ?? ''}`
    if (isRemembered(key)) continue
    calls.set(entry.hash, [...(calls.get(entry.hash) ?? []), { row, key }])
  }
  // Those that waited longest go first, so that every one is reached.
  const ranked = Array.from(calls).sort(([a], [b]) => (lookedAt.get(a) ?? 0) - (lookedAt.get(b) ?? 0))
  const taken = ranked.slice(0, budget.lookups)
  budget.lookups -= taken.length
  for (const [, waiting] of ranked.slice(taken.length))
    waiting.forEach(({ row }) => answers.set(row.id, { status: 'unknown' }))
  // The same hash can be spelled in many ways, and readSchedules shares hashes by
  // spelling: a group is given one, so that it is hashed once.
  const spelling = new Map<string, MultiSigExecTransactionArgs>()
  for (const [hash, found] of taken) {
    keep(lookedAt, hash, ++looks)
    const shared = argsOf(found[0]!.row)
    for (const { row } of found) {
      const { txnNonce, scheduledNonce } = argsOf(row)
      spelling.set(row.id, { ...shared, txnNonce, scheduledNonce })
      wanted.push(row)
    }
  }
  if (wanted.length === 0) return

  const scansById = new Map<string, Unpinned['scan']>()
  const approves = (hash: Hex, { id }: ScheduleRow) => {
    let scan = scansById.get(id)
    if (scan == null) scansById.set(id, (scan = signed.get(id)?.scan ?? scanOf(wanted.find((row) => row.id === id)!)))
    return scan.approves(hash, budget)
  }
  try {
    const schedules = await readSchedules(
      serverClient(chainId),
      chainId,
      wallet,
      wanted.map((row) => ({
        id: row.id,
        request: spelling.get(row.id) ?? argsOf(row),
        signatures: signaturesOf(row).slice(0, MAX_CHECKED),
        ownerSigners: signersOf(row) as Address[]
      })),
      { approves, onRowError: (id) => answers.set(id, { status: 'unknown' }) }
    )
    for (const [id, schedule] of Object.entries(schedules)) if (schedule.confirmed) answers.set(id, 'holds')
    for (const [, found] of taken) {
      for (const { row, key } of found) {
        const answer = answers.get(row.id)!
        if (answer === 'holds') unscheduled.delete(key)
        else if (answer.status !== 'unknown') foundNothing(key)
      }
    }
  } catch {
    wanted.forEach((row) => answers.set(row.id, { status: 'unknown' }))
  }
}

// Over every chain a row may belong to. One where it holds settles it, and an
// unanswered chain could be that one.
const merge = (answers: Answer[]): SignatureCheck | null => {
  if (answers.includes('holds')) return null
  const found = answers as SignatureCheck[]
  return found.find((a) => a.status === 'unknown') ?? found[0] ?? null
}

// The rows of one wallet whose signatures do not hold, or could not be checked,
// by request id. A row without a chain is read on `chainId` when the caller
// knows it, else on every supported chain.
export const checkSignatures = async (
  multiSigAddress: string,
  rows: readonly CheckedRow[],
  chainId: number | null = null,
  limits: Partial<Budget> = {}
): Promise<Record<string, SignatureCheck>> => {
  const wallet = multiSigAddress.toLowerCase() as Address
  const answers = new Map<string, Answer[]>()
  const byChain = new Map<number, CheckedRow[]>()
  const addTo = (chain: number, row: CheckedRow) => byChain.set(chain, [...(byChain.get(chain) ?? []), row])
  const add = (id: string, answer: Answer) => answers.set(id, [...(answers.get(id) ?? []), answer])

  // Shared by all the chains of this read.
  const budget: Budget = { recoveries: RECOVERIES_PER_READ, lookups: LOOKUPS_PER_READ, ...limits }

  for (const row of rows.filter(hasSignaturesToCheck)) {
    const chain = requestChainId(row.request) ?? chainId
    if (chain != null) addTo(chain, row)
    else SERVER_CHAINS.forEach(({ id }) => addTo(id, row))
  }

  await Promise.all(
    Array.from(byChain, async ([chain, onChain]) => {
      try {
        for (const [id, answer] of await checkOnChain(chain, wallet, onChain, budget)) add(id, answer)
      } catch (e) {
        console.error('could not check the signatures', (e as Error).message)
        onChain.forEach((row) => add(row.id, { status: 'unknown' }))
      }
    })
  )

  const checks: Record<string, SignatureCheck> = {}
  for (const [id, found] of answers) {
    const check = merge(found)
    if (check != null) checks[id] = check
  }
  return checks
}
