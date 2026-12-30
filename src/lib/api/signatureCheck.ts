// Whether the stored off-chain signatures of queued requests still hold, read
// from the chain by the server. scheduleTransaction consumes the wallet nonce,
// so an unpinned request signed before it keeps signatures the wallet refuses,
// and a request pinned to that nonce can no longer run at all. Only modern
// Extended wallets have a timelock; nothing is judged on other wallets.
//
// "Could not read" is never "stale": it is reported as `unknown`.

import { isAddressEqual, recoverAddress, type Address, type Hex } from 'viem'

import { SERVER_CHAINS, serverClient } from '../chain/rpc'
import { hasCode, isValidContractSignature, readWalletFields } from '../chain/walletChain'
import { requestChainId } from './requestAccess'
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

// Open requests that hold wallet signatures. UserOps use the EntryPoint nonce.
export const hasSignaturesToCheck = (row: CheckedRow): boolean =>
  !row.isExecuted && !row.isCancelled && argsOf(row).mode !== 'userop' && (row.ownerSigners ?? []).length > 0

// What one chain says about one row. 'holds' also stands for "not judged here".
type Answer = 'holds' | SignatureCheck

// As the wallet validates a vote: ECDSA recovery to the signer, else EIP-1271
// when the signer has code.
const holds = async (
  chainId: number,
  wallet: Address,
  hash: Hex,
  signature: Hex,
  signer: Address,
  isContract: (account: Address) => Promise<boolean>
): Promise<boolean> => {
  try {
    if (signature.length === 132 && isAddressEqual(await recoverAddress({ hash, signature }), signer)) return true
  } catch {
    // Not an ECDSA signature.
  }
  if (!(await isContract(signer))) return false
  return isValidContractSignature(chainId, signer, wallet, hash, signature)
}

// Empty when the wallet is not on this chain.
const checkOnChain = async (chainId: number, wallet: Address, rows: CheckedRow[]): Promise<Map<string, Answer>> => {
  const fields = await readWalletFields(chainId, wallet, ['name', 'version', 'nonce', 'allowOnlyOwnerRequest'])
  const { name, version, nonce, allowOnlyOwnerRequest } = fields
  if (name == null || version == null || nonce == null) return new Map()
  const answers = new Map<string, Answer>(rows.map((row) => [row.id, 'holds']))
  // allowOnlyOwnerRequest only exists on Extended wallets.
  if (!isModernWallet(String(version)) || allowOnlyOwnerRequest == null) return answers

  const codes = new Map<string, Promise<boolean>>()
  const isContract = (account: Address) => {
    const key = account.toLowerCase()
    if (!codes.has(key)) codes.set(key, hasCode(chainId, account))
    return codes.get(key)!
  }

  await Promise.all(
    rows.map(async (row) => {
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
      try {
        const valid = await Promise.all(
          row.signatures.map((signature, i) =>
            holds(chainId, wallet, hash, signature as Hex, row.ownerSigners[i] as Address, isContract)
          )
        )
        const staleSigners = row.ownerSigners.filter((_, i) => valid[i] === false)
        if (staleSigners.length > 0) answers.set(row.id, { status: 'stale', staleSigners })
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
          signatures: row.signatures,
          ownerSigners: row.ownerSigners as Address[]
        }))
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
