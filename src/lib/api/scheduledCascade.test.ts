// Run with `bun test src/lib/api`. The real PATCH and cascade routes over an
// in-memory stand-in for the database and a mocked chain.
import { PgDialect } from 'drizzle-orm/pg-core'
import type { NextApiRequest, NextApiResponse } from 'next'
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  hashTypedData,
  multicall3Abi,
  type Abi,
  type AbiEvent,
  type Hex
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { multisigRequests, multisigWallets } from '../db/schema'
import { buildTransactionTypedData } from '../../utils/transactionTypedData'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'

const WALLET = '0x1111111111111111111111111111111111111111'
const OWNER = '0x2222222222222222222222222222222222222222'
const REMOVED = '0x4444444444444444444444444444444444444444'
const TX = `0x${'ab'.repeat(32)}` as const
const EXECUTED = 2n ** 256n - 1n
const abi = MyMultiSigExtended as Abi

// --- database --------------------------------------------------------------

type Row = Record<string, any>
let rows: Row[] = []
// Runs once, just before an execution is recorded: another write landing first.
let beforeRecord: (() => void) | undefined
const dialect = new PgDialect()
const params = (where: any): unknown[] => (where == null ? [] : dialect.sqlToQuery(where).params)

const fakeDb = {
  // The advisory lock that goes with a guarded write; queries already ran.
  execute: () => Promise.resolve(),
  batch: (queries: Promise<unknown>[]) => Promise.all(queries),
  select: (shape?: Record<string, unknown>) => {
    let table: unknown
    let where: any
    const result = () => {
      if (table === multisigWallets) return [{ nonce: 5 }]
      if (table !== multisigRequests) return []
      const asked = params(where)
      // Whether another request already holds this execution.
      if (shape != null) return rows.filter((r) => r.id !== asked[2] && r.request.executionTxHash === asked[1])
      // A lookup by id, or the cascade's candidates (every live row but the source).
      return asked.length === 1
        ? rows.filter((r) => r.id === asked[0])
        : rows.filter((r) => live(r) && !asked.includes(r.id))
    }
    const query: any = {
      from: (t: unknown) => ((table = t), query),
      leftJoin: () => query,
      where: (w: unknown) => ((where = w), query),
      orderBy: () => query,
      limit: () => query,
      // Copies, as a real query returns: a later update must not change them.
      then: (resolve: any, reject: any) => Promise.resolve(structuredClone(result())).then(resolve, reject)
    }
    return query
  },
  update: () => ({
    set: (values: Row) => ({
      where: (where: any) => {
        const asked = params(where)
        const apply = (row: Row) => {
          const { request, ...rest } = values
          if (request?.queryChunks) {
            // `request || $1::jsonb` merges; the signature blob reset has no params.
            const patch = dialect.sqlToQuery(request).params[0]
            if (patch != null) row.request = { ...row.request, ...JSON.parse(String(patch)) }
          }
          Object.assign(row, rest, request == null || request.queryChunks ? {} : { request })
        }
        const cascade = () => {
          const hit = rows.filter((r) => live(r) && !asked.includes(r.id))
          hit.forEach(apply)
          return hit.map((r) => ({ id: r.id }))
        }
        return {
          returning: async () => {
            // Recording an execution names one row; the cascade names the rows to spare.
            if (values.isExecuted !== true) return cascade()
            beforeRecord?.()
            beforeRecord = undefined
            const held =
              dialect.sqlToQuery(where).sql.includes('not exists') &&
              rows.some((r) => r.id !== asked[0] && r.request.executionTxHash === TX)
            const hit = held ? [] : rows.filter((r) => r.id === asked[0] && live(r))
            hit.forEach(apply)
            return hit.map((r) => ({ id: r.id }))
          },
          then: (resolve: any) => {
            rows.filter((r) => r.id === asked[0]).forEach(apply)
            return Promise.resolve().then(resolve)
          }
        }
      }
    })
  }),
  delete: () => ({ where: async () => {} }),
  insert: () => {
    throw new Error('no users table here')
  }
}
const live = (r: Row) => r.isActive && !r.isExecuted && !r.isCancelled

// --- chain -----------------------------------------------------------------

type Chain = {
  nonce: bigint
  // scheduledReadyAt by hash.
  schedules: Map<Hex, bigint>
  timelockDelay: bigint
  receipt?: { txnNonce: bigint; scheduled?: Hex }
  owners: string[]
  // The call the execution transaction made, when a test needs it.
  sent?: { from: string; input: Hex }
  // The whole RPC, only its receipts, or only the schedule reads.
  down?: boolean
  receiptDown?: boolean
  schedulesDown?: boolean
  // The wallet's own fields (name, version, nonce), with ownership still read.
  walletDown?: boolean
  // What a contract signer answers to isValidSignature; reverts by default.
  contractAccepts?: boolean
  // Accounts without code; every other address has some.
  eoas?: string[]
  // Every RPC method asked for, when a test counts them.
  asked?: string[]
  // Contract signers cannot be asked.
  signersDown?: boolean
  // eth_getLogs does not answer, or only for a single block.
  logsDown?: boolean
  narrowLogs?: boolean
  // The inner call failed without revert data: TxFailure instead of success.
  silentFailure?: boolean
  // The steps of a best-effort batch the run made, and those of an execution
  // earlier in the same transaction.
  batch?: boolean[]
  earlierBatch?: boolean[]
  // Those of a batch run by one of its steps.
  innerBatch?: boolean[]
  // The block of the execution transaction, and its time.
  ranAt?: bigint
  ranTime?: bigint
}
let chain: Chain

const log = (eventName: string, args: Record<string, unknown>, values: Record<string, unknown>, logIndex: number) => {
  const event = abi.find((item) => item.type === 'event' && item.name === eventName) as AbiEvent
  const inData = event.inputs.filter((input) => !input.indexed)
  return {
    address: WALLET,
    topics: encodeEventTopics({ abi: [event], args }),
    data: encodeAbiParameters(
      inData,
      inData.map((input) => values[input.name!])
    ),
    blockHash: `0x${'01'.repeat(32)}`,
    blockNumber: '0x1',
    transactionHash: TX,
    transactionIndex: '0x0',
    logIndex: `0x${logIndex}`,
    removed: false
  }
}

const read = (data: Hex): Hex => {
  const { functionName, args } = decodeFunctionData({ abi, data })
  const results: Record<string, unknown> = {
    name: 'Test',
    version: '0.5.3',
    nonce: chain.nonce,
    timelockDelay: chain.timelockDelay,
    getApprovedOwners: [],
    allowOnlyOwnerRequest: false,
    isOwner: functionName === 'isOwner' && chain.owners.includes(String(args![0]).toLowerCase()),
    scheduledReadyAt: functionName === 'scheduledReadyAt' ? (chain.schedules.get(args![0] as Hex) ?? 0n) : 0n
  }
  return encodeFunctionResult({ abi, functionName, result: results[functionName] as never })
}

const request = async ({ method, params }: { method: string; params?: any }) => {
  if (chain.down) throw new Error('rpc down')
  chain.asked?.push(method)
  if (method === 'eth_getCode') return chain.eoas?.includes(String(params[0]).toLowerCase()) ? '0x' : '0x6000'
  if (method === 'eth_getTransactionByHash')
    return (
      chain.sent && {
        hash: TX,
        blockHash: `0x${'01'.repeat(32)}`,
        blockNumber: '0x1',
        transactionIndex: '0x0',
        from: chain.sent.from,
        to: WALLET,
        input: chain.sent.input,
        nonce: '0x0',
        value: '0x0',
        type: '0x0'
      }
    )
  if (method === 'eth_blockNumber') return '0x3e8'
  if (method === 'eth_getBlockByNumber')
    return { number: params[0], timestamp: `0x${(chain.ranTime ?? 2_000_000_000n).toString(16)}`, transactions: [] }
  if (method === 'eth_getLogs') {
    if (chain.logsDown) throw new Error('logs endpoint down')
    const { fromBlock, toBlock, topics } = params[0]
    const ranAt = chain.ranAt ?? 1n
    if (chain.narrowLogs && fromBlock !== toBlock) throw new Error('block range too large')
    const scheduled = chain.receipt?.scheduled
    const inRange = fromBlock === 'earliest' || (BigInt(fromBlock) <= ranAt && ranAt <= BigInt(toBlock))
    return scheduled != null && inRange && topics.flat().includes(scheduled)
      ? [log('ScheduledTransactionExecuted', { txHash: scheduled, submitter: OWNER }, {}, 1)]
      : []
  }
  if (method === 'eth_getTransactionReceipt') {
    if (chain.receiptDown) throw new Error('receipt endpoint down')
    if (chain.receipt == null) return null
    const { txnNonce, scheduled } = chain.receipt
    const logs = [
      log(
        chain.silentFailure ? 'TxFailure' : 'TransactionExecuted',
        { sender: OWNER, to: OWNER, value: 1n },
        { data: '0x', txnGas: 35000n, txnNonce, reason: '0x' },
        0
      )
    ]
    const batch = (successes: boolean[]) =>
      log('MultiRequestExecuted', { txNonce: 9n }, { successes, returnData: successes.map(() => '0x') }, 2)
    if (chain.batch) logs.unshift(batch(chain.batch))
    if (chain.innerBatch) logs.unshift(batch(chain.innerBatch))
    if (chain.earlierBatch)
      logs.unshift(
        batch(chain.earlierBatch),
        log(
          'TransactionExecuted',
          { sender: OWNER, to: WALLET, value: 0n },
          { data: '0x', txnGas: 35000n, txnNonce: 1n },
          3
        )
      )
    if (scheduled) logs.push(log('ScheduledTransactionExecuted', { txHash: scheduled, submitter: OWNER }, {}, 1))
    return {
      transactionHash: TX,
      blockHash: `0x${'01'.repeat(32)}`,
      blockNumber: '0x1',
      transactionIndex: '0x0',
      from: chain.sent?.from ?? OWNER,
      to: WALLET,
      status: '0x1',
      type: '0x2',
      cumulativeGasUsed: '0x1',
      gasUsed: '0x1',
      effectiveGasPrice: '0x1',
      logsBloom: '0x',
      contractAddress: null,
      logs
    }
  }
  if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
  const data = params[0].data as Hex
  // A past block: nothing was marked executed before the execution.
  if (params[1] != null && params[1] !== 'latest' && BigInt(params[1]) < (chain.ranAt ?? 1n))
    return `0x${'0'.repeat(64)}`
  if (data.startsWith('0x1626ba7e')) {
    if (chain.signersDown) throw new Error('rpc down')
    if (chain.contractAccepts) return `0x1626ba7e${'0'.repeat(56)}`
    throw Object.assign(new Error('execution reverted'), { code: 3 })
  }
  const scheduleRead = encodeFunctionData({ abi, functionName: 'scheduledReadyAt', args: [TX] }).slice(2, 10)
  if (chain.schedulesDown && data.includes(scheduleRead)) throw new Error('rpc down')
  const nonceRead = encodeFunctionData({ abi, functionName: 'nonce' }).slice(2)
  if (chain.walletDown && data.includes(nonceRead)) throw new Error('rpc down')
  let calls: readonly { callData: Hex }[]
  try {
    calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { callData: Hex }[]
  } catch {
    return read(data)
  }
  return encodeFunctionResult({
    abi: multicall3Abi,
    functionName: 'aggregate3',
    result: calls.map((c) => ({ success: true, returnData: read(c.callData) }))
  })
}

jest.mock('../db/neon', () => ({ getDb: () => fakeDb }))
jest.mock('../auth/siwe', () => ({ getVerifiedAddress: (req: any) => req.signedInAs ?? null }))
jest.mock('../chain/rpc', () => ({
  SERVER_CHAINS: [sepolia],
  isServerChainId: (value: unknown) => value === sepolia.id,
  RPC_TIMEOUT_MS: 1_000,
  serverClient: () => createPublicClient({ chain: sepolia, transport: custom({ request }, { retryCount: 0 }) })
}))

// --- requests --------------------------------------------------------------

const args = (to: string, extra: Partial<MultiSigExecTransactionArgs> = {}): MultiSigExecTransactionArgs => ({
  to: to as Hex,
  value: '1',
  data: '0x',
  txnGas: '35000',
  signatures: '0x1234',
  chainId: sepolia.id,
  ...extra
})

const row = (id: string, request: MultiSigExecTransactionArgs): Row => ({
  id,
  multiSigAddress: WALLET,
  request,
  description: id,
  submitter: OWNER,
  signatures: ['0x1234'],
  ownerSigners: [OWNER],
  dateSubmitted: '1',
  dateExecuted: '',
  isActive: true,
  isExecuted: false,
  isSuccessful: false,
  isCancelled: false,
  isConfirmed: false,
  txnNonce: request.txnNonce ?? null,
  dateCancelled: '',
  cancelledBy: '',
  createdAt: null
})

const hashAt = (request: MultiSigExecTransactionArgs, nonce: bigint): Hex =>
  hashTypedData(
    buildTransactionTypedData({
      domain: { name: 'Test', version: '0.5.3', chainId: sepolia.id, verifyingContract: WALLET },
      args: request,
      nonce,
      walletVersion: '0.5.3',
      isExtended: true
    }) as Parameters<typeof hashTypedData>[0]
  )

const call = async (path: string, method: string, id: string, body?: unknown, as: string = OWNER) => {
  const { default: handler } = await import(path)
  const req = { method, query: { id }, body, headers: {}, signedInAs: as } as unknown as NextApiRequest
  let status = 0
  let json: any
  const res = {
    status: (s: number) => ((status = s), res),
    json: (v: unknown) => ((json = v), res),
    setHeader: () => res
  } as unknown as NextApiResponse
  await handler(req, res)
  return { status, json }
}

const PATCH_ROUTE = '../../pages/api/multisig-requests/[id]'
const CASCADE_ROUTE = '../../pages/api/multisig-requests/[id]/cascade'
const CANCEL_ROUTE = '../../pages/api/multisig-requests/[id]/cancel'

// What the app sends once a receipt shows the request ran. `extra` stands for
// whatever a client may claim: none of it is evidence.
const executed = (id: string, extra: Record<string, unknown> = {}, as: string = OWNER) =>
  call(
    PATCH_ROUTE,
    'PATCH',
    id,
    { request: { executionTxHash: TX, ...extra }, isExecuted: true, isSuccessful: true, dateExecuted: 'now' },
    as
  )

const state = () => Object.fromEntries(rows.map((r) => [r.id, r.isCancelled ? 'cancelled' : 'kept']))

beforeEach(async () => {
  rows = [row('run', args('0x3333333333333333333333333333333333333333')), row('other', args(OWNER))]
  chain = { nonce: 5n, schedules: new Map(), timelockDelay: 60n, owners: [OWNER] }
  const { clearOwnerCache } = await import('../chain/walletChain')
  clearOwnerCache()
})

describe('recording an execution', () => {
  it('cancels the rest of the queue after an ordinary execution', async () => {
    chain.receipt = { txnNonce: 4n }
    const { status, json } = await executed('run')
    expect(status).toBe(200)
    expect(json.cascade.cancelledIds).toEqual(['other'])
  })

  it('keeps the other requests when the chain shows it ran through the timelock', async () => {
    const hash = hashAt(rows[0]!.request, 3n)
    chain.receipt = { txnNonce: 3n, scheduled: hash }
    chain.schedules.set(hash, EXECUTED)
    const { status, json } = await executed('run')
    expect(status).toBe(200)
    expect(json.cascade).toEqual({ cancelledIds: [], skipped: 'timelock' })
    expect(state()).toEqual({ run: 'kept', other: 'kept' })
    expect(rows[0]!.isExecuted).toBe(true)
  })

  it('does not believe a client that says so', async () => {
    chain.receipt = { txnNonce: 4n }
    const { json } = await executed('run', { viaTimelock: true, scheduledNonce: '3' })
    expect(json.cascade.cancelledIds).toEqual(['other'])
  })

  it('ignores a schedule execution of some other call', async () => {
    chain.receipt = { txnNonce: 4n, scheduled: hashAt(rows[1]!.request, 4n) }
    const { json } = await executed('run')
    expect(json.cascade.cancelledIds).toEqual(['other'])
  })

  it('hashes the stored call, not one sent with the patch', async () => {
    chain.receipt = { txnNonce: 3n, scheduled: hashAt(rows[1]!.request, 3n) }
    // A signed request refuses a changed call outright.
    Object.assign(rows[0]!, { signatures: [], request: { ...rows[0]!.request, signatures: '' } })
    const { json } = await executed('run', { to: OWNER })
    expect(json.cascade.cancelledIds).toEqual(['other'])
  })

  it('writes nothing while ownership cannot be read', async () => {
    chain.down = true
    const { status } = await executed('run')
    expect(status).toBe(503)
    expect(rows[0]!.isExecuted).toBe(false)
    expect(state()).toEqual({ run: 'kept', other: 'kept' })
  })

  it('cancels nothing while the execution cannot be read', async () => {
    chain.receiptDown = true
    const { json } = await executed('run')
    expect(json.cascade).toEqual({ cancelledIds: [], skipped: 'unverified' })
    expect(state()).toEqual({ run: 'kept', other: 'kept' })
  })

  // Removing an owner is a sensitive call, so it runs through the timelock,
  // and the owner it removes may be the one who sends it.
  it('takes the record of a timelock execution from the owner it removed', async () => {
    const data = encodeFunctionData({
      abi: [
        {
          type: 'function',
          name: 'removeOwner',
          stateMutability: 'nonpayable',
          inputs: [{ name: 'owner', type: 'address' }],
          outputs: []
        }
      ],
      functionName: 'removeOwner',
      args: [REMOVED]
    })
    rows[0] = row('run', args(WALLET, { value: '0', data, scheduledNonce: '3' }))
    const hash = hashAt(rows[0]!.request, 3n)
    chain.receipt = { txnNonce: 3n, scheduled: hash }
    chain.schedules.set(hash, EXECUTED)
    chain.sent = {
      from: REMOVED,
      input: encodeFunctionData({
        abi,
        functionName: 'executeScheduled',
        args: [WALLET, 0n, data, 35000n, 3n, 0n]
      })
    }

    const { status, json } = await executed('run', {}, REMOVED)
    expect(status).toBe(200)
    expect(rows[0]!.isExecuted).toBe(true)
    expect(json.cascade).toEqual({ cancelledIds: [], skipped: 'timelock' })
    expect(state()).toEqual({ run: 'kept', other: 'kept' })
    expect(rows[1]!.signatures).toEqual(['0x1234'])
  })

  it('checks the chain again when the cascade is re-run', async () => {
    const hash = hashAt(rows[0]!.request, 3n)
    chain.receipt = { txnNonce: 3n, scheduled: hash }
    Object.assign(rows[0]!, { isExecuted: true, isSuccessful: true })
    rows[0]!.request.executionTxHash = TX
    const { json } = await call(CASCADE_ROUTE, 'POST', 'run')
    expect(json.cascade).toEqual({ cancelledIds: [], skipped: 'timelock' })
    expect(state()).toEqual({ run: 'kept', other: 'kept' })
  })
})

describe('a request whose schedule is live on chain', () => {
  beforeEach(() => {
    chain.receipt = { txnNonce: 4n }
  })

  const scheduled: [string, Partial<MultiSigExecTransactionArgs>, bigint][] = [
    ['recorded nonce', { scheduledNonce: '2' }, 2n],
    ['pinned nonce', { txnNonce: '2' }, 2n],
    ['nonce nobody recorded', {}, 2n]
  ]
  for (const [what, extra, nonce] of scheduled) {
    it(`is not cancelled by another execution (${what})`, async () => {
      rows.push(row('scheduled', args(WALLET, extra)))
      chain.schedules.set(hashAt(rows[2]!.request, nonce), 100n)
      const { json } = await executed('run')
      expect(json.cascade.cancelledIds).toEqual(['other'])
      expect(state().scheduled).toBe('kept')
      expect(rows[2]!.signatures).toEqual(['0x1234'])
    })
  }

  it('is not cancelled when it was stored without a chain', async () => {
    rows.push(row('scheduled', args(WALLET, { chainId: undefined, scheduledNonce: '2' })))
    chain.schedules.set(hashAt(rows[2]!.request, 2n), 100n)
    rows[0]!.request.chainId = undefined
    const { json } = await executed('run')
    expect(json.cascade.cancelledIds).toEqual(['other'])
    expect(state().scheduled).toBe('kept')
  })

  it('keeps every request whose schedule cannot be read', async () => {
    chain.schedulesDown = true
    const { json } = await executed('run')
    expect(json.cascade.cancelledIds).toEqual([])
    expect(state()).toEqual({ run: 'kept', other: 'kept' })
  })

  it('is not cancelled once the schedule has run', async () => {
    rows.push(row('scheduled', args(WALLET, { scheduledNonce: '2' })))
    chain.schedules.set(hashAt(rows[2]!.request, 2n), EXECUTED)
    const { json } = await executed('run')
    expect(json.cascade.cancelledIds).toEqual(['other'])
  })

  it('is cancelled once its deadline has passed', async () => {
    rows.push(row('scheduled', args(WALLET, { scheduledNonce: '2', validUntil: '1' })))
    chain.schedules.set(hashAt(rows[2]!.request, 2n), 1n)
    const { json } = await executed('run')
    expect(json.cascade.cancelledIds).toEqual(['other', 'scheduled'])
  })
})

// A stored call that cannot be hashed cannot have been scheduled. It must not
// take the other rows of the wallet down with it.
describe('a request whose stored call cannot be hashed', () => {
  const unhashable: [string, Partial<MultiSigExecTransactionArgs>][] = [
    ['an invalid address', { to: '0x1234' as Hex }],
    ['missing data', { data: undefined }],
    ['invalid data', { data: 1 as unknown as Hex }],
    ['a pinned nonce too large to sign', { txnNonce: String(2n ** 96n) }],
    ['a pinned nonce that is no number', { txnNonce: 'next' }]
  ]
  for (const [what, extra] of unhashable) {
    const withRows = () => {
      rows.push(row('bad', args(OWNER, extra)), row('scheduled', args(WALLET, { scheduledNonce: '2' })))
      chain.receipt = { txnNonce: 4n }
      chain.schedules.set(hashAt(rows[3]!.request, 2n), 100n)
    }

    it(`leaves the other rows to the usual rule (${what})`, async () => {
      withRows()
      const { json } = await executed('run')
      expect(json.cascade.cancelledIds).toEqual(['other', 'bad'])
      expect(state().scheduled).toBe('kept')
      expect(rows[3]!.signatures).toEqual(['0x1234'])
    })

    it(`keeps every row while the schedules cannot be read (${what})`, async () => {
      withRows()
      chain.schedulesDown = true
      const { json } = await executed('run')
      expect(json.cascade.cancelledIds).toEqual([])
      expect(state()).toEqual({ run: 'kept', other: 'kept', bad: 'kept', scheduled: 'kept' })
    })
  }
})

// --- signatures a schedule made stale ----------------------------------------

// Anvil's first public dev key; nothing here ever reaches a real chain.
const signer = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')

const signedAt = async (id: string, request: MultiSigExecTransactionArgs, nonce: bigint): Promise<Row> => ({
  ...row(id, request),
  signatures: [await signer.sign({ hash: hashAt(request, nonce) })],
  ownerSigners: [signer.address]
})

describe('signatures a schedule made stale', () => {
  const LIST_ROUTE = '../../pages/api/multisig-requests/index'
  const RESET_ROUTE = '../../pages/api/multisig-requests/[id]/reset'

  const list = async (as: string | null = OWNER) => {
    const { default: handler } = await import(LIST_ROUTE)
    const req = { method: 'GET', query: { multiSigAddress: WALLET }, headers: {}, signedInAs: as }
    let json: any
    const res = { status: () => res, json: (v: unknown) => ((json = v), res), setHeader: () => res }
    await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
    return Object.fromEntries((json.content as Row[]).map((r) => [r.id, r.signatureCheck]))
  }

  // Signed at nonce 5, then another request was scheduled and took it.
  beforeEach(async () => {
    rows = [
      await signedAt('stale', args(OWNER), 5n),
      await signedAt('other-stale', args(OWNER, { value: '2' }), 5n),
      await signedAt('fresh', args(OWNER, { value: '3' }), 6n),
      await signedAt('pinned', args(OWNER, { value: '4', txnNonce: '8' }), 8n),
      await signedAt('spent', args(OWNER, { value: '5', txnNonce: '4' }), 4n)
    ]
    chain.nonce = 6n
    chain.eoas = [signer.address.toLowerCase()]
  })

  const stale = { status: 'stale', staleSigners: [signer.address] }

  it('flags them to an owner, and leaves a valid pinned nonce alone', async () => {
    expect(await list()).toEqual({
      stale,
      'other-stale': stale,
      fresh: undefined,
      pinned: undefined,
      spent: { status: 'spent' }
    })
  })

  it('tells nobody else', async () => {
    expect(Object.values(await list(null)).filter(Boolean)).toEqual([])
    expect(Object.values(await list(REMOVED)).filter(Boolean)).toEqual([])
  })

  it('does not call the request that was scheduled stale', async () => {
    rows[0]!.request.scheduledNonce = '5'
    chain.schedules.set(hashAt(rows[0]!.request, 5n), 4_000_000_000n)
    expect((await list()).stale).toBeUndefined()
  })

  it('asks a contract owner whether its signature still holds', async () => {
    chain.owners = [OWNER, signer.address.toLowerCase()]
    chain.eoas = []
    expect((await list()).stale).toEqual(stale)
    chain.contractAccepts = true
    expect((await list()).stale).toBeUndefined()
  })

  it('says it could not tell when the wallet cannot be read', async () => {
    chain.walletDown = true
    const found = await list()
    expect(found.stale).toEqual({ status: 'unknown' })
    expect(found.fresh).toEqual({ status: 'unknown' })
  })

  it('resets a stale request without cancelling the rest of the queue', async () => {
    const { status, json } = await call(RESET_ROUTE, 'POST', 'stale')
    expect(status).toBe(200)
    expect(json.cascade).toEqual({ cancelledIds: [], skipped: 'stale' })
    expect(Object.values(state())).toEqual(['kept', 'kept', 'kept', 'kept', 'kept'])
    expect(rows[0]!.signatures).toEqual([])
    expect(rows[1]!.signatures).toHaveLength(1)
  })

  it('changes nothing on a reset when it cannot tell', async () => {
    chain.walletDown = true
    const { status, json } = await call(RESET_ROUTE, 'POST', 'stale')
    expect(status).toBe(503)
    expect(json.retryable).toBe(true)
    expect(rows[0]!.signatures).toHaveLength(1)
    expect(Object.values(state())).toEqual(['kept', 'kept', 'kept', 'kept', 'kept'])
  })

  it('still cascades a reset of a request whose signatures hold', async () => {
    const { json } = await call(RESET_ROUTE, 'POST', 'fresh')
    expect(json.cascade.cancelledIds).toContain('stale')
  })

  it('treats a reset sent as a PATCH the same way', async () => {
    const { json } = await call(PATCH_ROUTE, 'PATCH', 'stale', { signatures: [], ownerSigners: [] })
    expect(json.cascade).toEqual({ cancelledIds: [], skipped: 'stale' })
    expect(Object.values(state())).toEqual(['kept', 'kept', 'kept', 'kept', 'kept'])
  })

  // POST and PATCH store whatever they are sent.
  const malformed: [string, (stored: Row) => void][] = [
    ['a signature with no signer', (r) => r.signatures.push(r.signatures[0])],
    ['only signatures', (r) => (r.ownerSigners = [])],
    ['a signer that is not an address', (r) => (r.ownerSigners = ['nobody'])],
    ['a signer with a wrong checksum', (r) => (r.ownerSigners = [`0x${'aB'.repeat(20)}`])],
    ['a signature that is not hex', (r) => (r.signatures = ['not hex'])],
    ['a signature that is not a string', (r) => (r.signatures = [null])]
  ]
  for (const [what, spoil] of malformed) {
    it(`can reset a request with ${what}`, async () => {
      spoil(rows[0]!)
      expect((await list()).stale?.status).toBe('stale')
      const { status, json } = await call(RESET_ROUTE, 'POST', 'stale')
      expect(status).toBe(200)
      expect(json.cascade).toEqual({ cancelledIds: [], skipped: 'stale' })
    })
  }

  it('does not let a signature with no signer pass beside one that holds', async () => {
    rows[2]!.signatures.push(rows[2]!.signatures[0])
    expect((await list()).fresh).toEqual({ status: 'stale', staleSigners: [] })
  })

  const madeUp = (count: number) =>
    Array.from({ length: count }, (_, i) => `0x${(i + 1).toString(16).padStart(40, '0')}`)

  it('asks no made-up signer anything', async () => {
    const signers = madeUp(500)
    rows = [{ ...rows[0]!, signatures: signers.map(() => '0x1234'), ownerSigners: signers }]
    chain.eoas = []
    chain.asked = []
    expect((await list()).stale?.status).toBe('stale')
    expect(chain.asked.length).toBeLessThan(15)
  })

  it('asks a contract owner once however often a request names it', async () => {
    chain.owners = [OWNER, signer.address.toLowerCase()]
    chain.eoas = []
    rows = [
      {
        ...rows[0]!,
        signatures: Array.from({ length: 500 }, () => '0x1234'),
        ownerSigners: Array.from({ length: 500 }, () => signer.address)
      }
    ]
    chain.asked = []
    expect((await list()).stale?.status).toBe('stale')
    expect(chain.asked.length).toBeLessThan(15)
  })

  it('still says it could not tell when a contract owner cannot be asked', async () => {
    chain.owners = [OWNER, signer.address.toLowerCase()]
    chain.eoas = []
    chain.signersDown = true
    expect((await list()).stale).toEqual({ status: 'unknown' })
  })
})

// --- executions that happened outside the request page ------------------------

const events: string[] = []
jest.mock('../channlize/events', () => ({
  trackTransactionExecuted: async (p: { requestId: string }) => void events.push(p.requestId),
  trackTransactionReset: async () => {},
  trackTransactionSigned: async () => {},
  trackTransactionCreated: async () => {},
  trackTransactionCancelled: async () => {}
}))

describe('a schedule executed outside the request page', () => {
  const LIST_ROUTE = '../../pages/api/multisig-requests/index'

  const read = async (as: string | null = OWNER, id?: string) => {
    const { default: handler } = await import(id == null ? LIST_ROUTE : PATCH_ROUTE)
    const query = id == null ? { multiSigAddress: WALLET } : { id }
    let json: any
    const res = { status: () => res, json: (v: unknown) => ((json = v), res), setHeader: () => res }
    const req = { method: 'GET', query, headers: {}, signedInAs: as }
    await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
    return json.content as Row[]
  }

  // 'ran' was signed at nonce 3, scheduled and executed by someone else.
  const run = (nonce = 3n) => {
    const hash = hashAt(rows[0]!.request, nonce)
    chain.receipt = { txnNonce: nonce, scheduled: hash }
    chain.schedules.set(hash, EXECUTED)
  }

  beforeEach(async () => {
    events.length = 0
    rows = [await signedAt('ran', args(WALLET), 3n), row('other', args(OWNER, { value: '7' }))]
    chain.owners = [OWNER, signer.address.toLowerCase()]
    chain.eoas = [signer.address.toLowerCase()]
    const { clearExecutionCache } = await import('./recordScheduled')
    clearExecutionCache()
  })

  const untouched = () => {
    expect(rows[0]!.isExecuted).toBe(false)
    expect(rows[0]!.isCancelled).toBe(false)
    expect(rows[0]!.request.executionTxHash).toBeUndefined()
    expect(rows[0]!.signatures).toHaveLength(1)
    expect(events).not.toContain('ran')
  }

  it('is recorded when an owner reads the queue, with the real transaction', async () => {
    run()
    const content = await read()
    expect(rows[0]).toMatchObject({ isExecuted: true, isSuccessful: true })
    expect(rows[0]!.request.executionTxHash).toBe(TX)
    expect(rows[0]!.dateExecuted).toBe(new Date(2_000_000_000_000).toISOString())
    expect(content.find((r) => r.id === 'ran')).toMatchObject({ isExecuted: true, isSuccessful: true })
    expect(rows[1]!.isExecuted).toBe(false)
  })

  it('is recorded when an owner reads that one request', async () => {
    run()
    const [content] = await read(OWNER, 'ran')
    expect(content).toMatchObject({ isExecuted: true, isSuccessful: true })
  })

  it('is recorded once however often it is read', async () => {
    run()
    await read()
    const first = structuredClone(rows[0])
    await read(OWNER, 'ran')
    await Promise.all([read(), read()])
    expect(rows[0]).toEqual(first)
    expect(events).toEqual(['ran'])
  })

  it('is found when the RPC only serves logs one block at a time', async () => {
    run()
    chain.narrowLogs = true
    chain.ranAt = 613n
    await read()
    expect(rows[0]!.isExecuted).toBe(true)
    expect(rows[0]!.request.executionTxHash).toBe(TX)
  })

  const steps = [1, 2].map((value) => ({ to: OWNER as Hex, value: String(value), data: '0x' as Hex, txnGas: '35000' }))
  const results = (...successes: boolean[]) => successes.map((success) => ({ success, returnData: '0x' }))

  it('keeps the outcome of each step of a best-effort batch', async () => {
    rows[0]!.request.batchSteps = steps
    run()
    chain.batch = [true, false]
    const content = await read()
    expect(rows[0]!.request.batchResults).toEqual(results(true, false))
    expect(content.find((r) => r.id === 'ran')!.request.batchResults).toEqual(results(true, false))
  })

  const signedBatch = async (
    functionName: 'multiRequest' | 'multiRequestStrict',
    strictBatch?: boolean,
    trailing = ''
  ) => {
    const encoded = encodeFunctionData({
      abi,
      functionName,
      args: [steps.map((s) => s.to), steps.map((s) => BigInt(s.value)), ['0x', '0x'], [35000n, 35000n]]
    })
    const data: Hex = `${encoded}${trailing}`
    rows[0] = await signedAt('ran', args(WALLET, { value: '0', data, batchSteps: steps, strictBatch }), 3n)
  }

  it.each([undefined, true])('records every step of an atomic batch as done, strictBatch %s', async (flag) => {
    await signedBatch('multiRequestStrict', flag)
    run()
    await read()
    expect(rows[0]!.request.batchResults).toEqual(results(true, true))
  })

  it('takes no results for an atomic batch from a batch run by one of its steps', async () => {
    await signedBatch('multiRequestStrict')
    run()
    chain.batch = [true, false, true]
    await read()
    expect(rows[0]!.request.batchResults).toEqual(results(true, true))
  })

  it('takes the results of a best-effort batch, not those of a batch run by one of its steps', async () => {
    await signedBatch('multiRequest')
    run()
    chain.innerBatch = [false, true, true]
    chain.batch = [true, true]
    await read()
    expect(rows[0]!.request.batchResults).toEqual(results(true, true))
  })

  it('records one result per signed step, whatever the stored list holds', async () => {
    await signedBatch('multiRequestStrict')
    rows[0]!.request.batchSteps = [steps[0]!]
    run()
    await read()
    expect(rows[0]!.request.batchResults).toEqual(results(true, true))
  })

  it.each(['multiRequestStrict', 'multiRequest'] as const)(
    'records success only for a %s call that is not canonically encoded',
    async (functionName) => {
      await signedBatch(functionName, undefined, '00')
      run()
      chain.batch = [true, false, true]
      await read()
      expect(rows[0]!.isSuccessful).toBe(true)
      expect(rows[0]!.request.batchResults).toBeUndefined()
    }
  )

  it('does not take the stored flag for the steps of a best-effort batch', async () => {
    await signedBatch('multiRequest', true)
    run()
    await read()
    expect(rows[0]!.isExecuted).toBe(true)
    expect(rows[0]!.request.batchResults).toBeUndefined()
  })

  it('does not take the batch of an earlier execution in the same transaction', async () => {
    run()
    chain.earlierBatch = [false]
    await read()
    expect(rows[0]!.isExecuted).toBe(true)
    expect(rows[0]!.request.batchResults).toBeUndefined()
  })

  it('is not recorded for anyone but an owner', async () => {
    run()
    await read(null)
    await read(REMOVED)
    untouched()
  })

  const unreadable: [string, Partial<Chain>][] = [
    ['the chain', { down: true }],
    ['the schedules', { schedulesDown: true }],
    ['the logs', { logsDown: true }],
    ['the receipt', { receiptDown: true }]
  ]
  for (const [what, broken] of unreadable) {
    it(`changes nothing while ${what} cannot be read`, async () => {
      run()
      Object.assign(chain, broken)
      await read()
      untouched()
    })
  }

  it('is not recorded when the call failed, and is not cancelled either', async () => {
    run()
    chain.silentFailure = true
    await read()
    untouched()
    rows.push(row('next', args(OWNER, { value: '8' })))
    chain.receipt = { txnNonce: 4n }
    await executed('next')
    untouched()
  })

  it('is not recorded while the schedule has only been made', async () => {
    chain.schedules.set(hashAt(rows[0]!.request, 3n), 100n)
    rows[0]!.request.scheduledNonce = '3'
    await read()
    untouched()
  })

  it('is not recorded on a request created after the execution', async () => {
    run()
    chain.ranTime = 1000n
    rows[0]!.createdAt = new Date()
    await read()
    untouched()
  })

  it('is not recorded twice when another request holds that transaction', async () => {
    run()
    Object.assign(rows[1]!, { isExecuted: true, isSuccessful: true })
    rows[1]!.request.executionTxHash = TX
    await read()
    untouched()
  })

  it('is not recorded when another request takes that transaction just before the write', async () => {
    run()
    beforeRecord = () => {
      Object.assign(rows[1]!, { isExecuted: true, isSuccessful: true })
      rows[1]!.request.executionTxHash = TX
    }
    await read()
    untouched()
  })

  // Identical requests share a hash, so one execution is at most one of them.
  it('marks neither of two identical requests nothing tells apart', async () => {
    rows.push(await signedAt('twin', args(WALLET), 3n))
    run()
    await read()
    expect(rows.map((r) => r.isExecuted)).toEqual([false, false, false])
  })

  it('marks the one of two identical requests that was scheduled', async () => {
    rows.push(await signedAt('twin', args(WALLET), 3n))
    rows[2]!.request.scheduledNonce = '3'
    run()
    await read()
    expect(rows.map((r) => r.isExecuted)).toEqual([false, false, true])
  })

  const cascades: [string, () => Promise<unknown>][] = [
    ['another execution', () => ((chain.receipt = { txnNonce: 6n }), executed('other'))],
    ['a cancel', () => call(CANCEL_ROUTE, 'POST', 'other')]
  ]
  for (const [what, cascade] of cascades) {
    it(`is not cancelled by ${what} that comes before it was recorded`, async () => {
      run()
      await cascade()
      expect(rows[0]!.isCancelled).toBe(false)
      expect(rows[0]!.signatures).toHaveLength(1)
    })
  }

  it('is not cancelled when the timelock was turned off since', async () => {
    run()
    chain.timelockDelay = 0n
    chain.receipt = { txnNonce: 6n }
    await executed('other')
    expect(rows[0]!.isCancelled).toBe(false)
  })

  it('takes no scheduled nonce from whoever creates a request', async () => {
    let stored: Row | undefined
    const insert = fakeDb.insert
    fakeDb.insert = (() => ({
      values: (v: Row) => ((stored = v), { returning: async () => [{ id: 'new' }] })
    })) as never
    const { default: handler } = await import(LIST_ROUTE)
    const body = {
      multiSigAddress: WALLET,
      submitter: OWNER,
      description: 'd',
      dateSubmitted: '1',
      request: args(WALLET, { scheduledNonce: '3' })
    }
    const res = { status: () => res, json: () => res, setHeader: () => res }
    const req = { method: 'POST', query: {}, body, headers: {}, signedInAs: OWNER }
    await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
    fakeDb.insert = insert
    expect(stored!.request.scheduledNonce).toBeUndefined()
  })
})
