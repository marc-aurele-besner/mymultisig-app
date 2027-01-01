// Whether the stored off-chain signatures of queued requests still hold, read
// from the chain by the server. scheduleTransaction consumes the wallet nonce,
// so an unpinned request signed before it keeps signatures the wallet refuses,
// and a request pinned to that nonce can no longer run at all. Only modern
// Extended wallets have a timelock; nothing is judged on other wallets.
//
// "Could not read" is never "stale": it is reported as `unknown`.

import { isAddress, isAddressEqual, isHex, recoverAddress, type Address, type Hex } from 'viem'

import { SERVER_CHAINS, serverClient } from '../chain/rpc'
import { filterOwners, hasCode, isValidContractSignature, readWalletFields } from '../chain/walletChain'
import { requestChainId } from './requestAccess'
import { listOf } from './signatureArrays'
import type { MultiSigExecTransactionArgs, SignatureCheck } from '../../models/MultiSigs'
import { isModernWallet } from '../../utils/contractVersions'
import { readSchedules, scheduleHashAt } from '../../utils/queueSchedules'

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

// Null for what no wallet accepts, whatever the chain says.
const voteOf = (signature: unknown, signer: unknown): Vote | null =>
  typeof signer === 'string' && isAddress(signer, { strict: false }) && isHex(signature)
    ? { signature, signer: signer.toLowerCase() as Address }
    : null

const recovers = async (hash: Hex, { signature, signer }: Vote): Promise<boolean> => {
  try {
    return signature.length === 132 && isAddressEqual(await recoverAddress({ hash, signature }), signer)
  } catch {
    return false
  }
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

// Empty when the wallet is not on this chain.
const checkOnChain = async (chainId: number, wallet: Address, rows: CheckedRow[]): Promise<Map<string, Answer>> => {
  const fields = await readWalletFields(chainId, wallet, ['name', 'version', 'nonce', 'allowOnlyOwnerRequest'])
  const { name, version, nonce, allowOnlyOwnerRequest } = fields
  if (name == null || version == null || nonce == null) return new Map()
  const answers = new Map<string, Answer>(rows.map((row) => [row.id, 'holds']))
  // allowOnlyOwnerRequest only exists on Extended wallets.
  if (!isModernWallet(String(version)) || allowOnlyOwnerRequest == null) return answers

  const unpinned: { row: CheckedRow; hash: Hex; votes: (Vote | null)[]; recovered: boolean[] }[] = []
  // A row that cannot be judged says so for itself only.
  await Promise.all(
    rows.map(async (row) => {
      try {
        const args = argsOf(row)
        const pinned = row.txnNonce || args.txnNonce
        if (pinned) {
          if (/^\d+$/.test(pinned) && BigInt(pinned) < BigInt(nonce)) answers.set(row.id, { status: 'spent' })
          return
        }
        let hash: Hex
        try {
          hash = scheduleHashAt({ chainId, wallet, name: String(name), version: String(version), args })(BigInt(nonce))
        } catch {
          return
        }
        const signers = signersOf(row)
        const votes = signaturesOf(row)
          .slice(0, MAX_CHECKED)
          .map((signature, i) => voteOf(signature, signers[i]))
        const recovered = await Promise.all(votes.map(async (vote) => vote != null && recovers(hash, vote)))
        unpinned.push({ row, hash, votes, recovered })
      } catch {
        answers.set(row.id, { status: 'unknown' })
      }
    })
  )

  const unsettled = unpinned.flatMap(({ votes, recovered }) =>
    votes.flatMap((vote, i) => (vote != null && !recovered[i] ? [vote.signer] : []))
  )
  const contractAccepts = contractVoteReader(chainId, wallet, Array.from(new Set(unsettled)))

  await Promise.all(
    unpinned.map(async ({ row, hash, votes, recovered }) => {
      // A wallet counts one vote per signer: a repeat is not asked again.
      const asked = new Map<Address, Promise<boolean>>()
      try {
        const valid = await Promise.all(
          votes.map((vote, i) => {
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
  if (outdated.length > 0) {
    try {
      const schedules = await readSchedules(
        serverClient(chainId),
        chainId,
        wallet,
        outdated.map((row) => ({
          id: row.id,
          request: argsOf(row),
          signatures: signaturesOf(row).slice(0, MAX_CHECKED),
          ownerSigners: signersOf(row) as Address[]
        })),
        { onRowError: (id) => answers.set(id, { status: 'unknown' }) }
      )
      for (const [id, schedule] of Object.entries(schedules)) if (schedule.confirmed) answers.set(id, 'holds')
    } catch {
      outdated.forEach((row) => answers.set(row.id, { status: 'unknown' }))
    }
  }
  return answers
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
  chainId: number | null = null
): Promise<Record<string, SignatureCheck>> => {
  const wallet = multiSigAddress.toLowerCase() as Address
  const answers = new Map<string, Answer[]>()
  const byChain = new Map<number, CheckedRow[]>()
  const addTo = (chain: number, row: CheckedRow) => byChain.set(chain, [...(byChain.get(chain) ?? []), row])
  const add = (id: string, answer: Answer) => answers.set(id, [...(answers.get(id) ?? []), answer])

  for (const row of rows.filter(hasSignaturesToCheck)) {
    const chain = requestChainId(row.request) ?? chainId
    if (chain != null) addTo(chain, row)
    else SERVER_CHAINS.forEach(({ id }) => addTo(id, row))
  }

  await Promise.all(
    Array.from(byChain, async ([chain, onChain]) => {
      try {
        for (const [id, answer] of await checkOnChain(chain, wallet, onChain)) add(id, answer)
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
