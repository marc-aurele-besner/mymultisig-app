// Run with `bun test src/lib/api`. One stored request can never stop, slow down
// or steer the recording of another request's timelock run, and what a client
// sends is validated before it is stored. The real routes over an in-memory
// stand-in for the database and a mocked chain.
import { PgDialect } from 'drizzle-orm/pg-core'
import type { NextApiRequest, NextApiResponse } from 'next'
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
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

import { multisigRequests } from '../db/schema'
import { buildTransactionTypedData } from '../../utils/transactionTypedData'
import type { MultiSigExecTransactionArgs } from '../../models/MultiSigs'

const WALLET = '0x1111111111111111111111111111111111111111'
const TX = `0x${'ab'.repeat(32)}` as const
const EXECUTED = 2n ** 256n - 1n
const abi = MyMultiSigExtended as Abi
// Anvil's first public dev key; nothing here ever reaches a real chain.
const signer = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')
const OWNER = signer.address
// A second owner: anvil's second public dev key.
const second = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
// A mixed-case address with its case flipped, so the checksum is wrong.
const BAD_CHECKSUM = OWNER.replace(/[a-fA-F]/, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))

// --- database --------------------------------------------------------------

type Row = Record<string, any>
let rows: Row[] = []
const dialect = new PgDialect()
const params = (where: any): unknown[] => (where == null ? [] : dialect.sqlToQuery(where).params)
const open = (r: Row) => !r.isExecuted && !r.isCancelled

const fakeDb = {
  execute: () => Promise.resolve(),
  batch: (queries: Promise<unknown>[]) => Promise.all(queries),
  select: (shape?: Record<string, unknown>) => {
    let table: unknown
    let where: any
    const result = () => {
      if (table !== multisigRequests) return []
      const asked = params(where)
      if (shape != null) return rows.filter((r) => r.id !== asked[2] && r.request?.executionTxHash === asked[1])
      return asked.length === 1 ? rows.filter((r) => r.id === asked[0]) : rows
    }
    const query: any = {
      from: (t: unknown) => ((table = t), query),
      leftJoin: () => query,
      where: (w: unknown) => ((where = w), query),
      orderBy: () => query,
      limit: () => query,
      then: (resolve: any, reject: any) => Promise.resolve(structuredClone(result())).then(resolve, reject)
    }
    return query
  },
  update: () => ({
    set: (values: Row) => ({
      where: (where: any) => {
        const id = params(where)[0]
        const apply = () => {
          const hit = rows.filter((r) => r.id === id && (values.isExecuted !== true || open(r)))
          for (const row of hit) {
            const { request, ...rest } = values
            if (request?.queryChunks) {
              const patch = dialect.sqlToQuery(request).params[0]
              if (patch != null) row.request = { ...row.request, ...JSON.parse(String(patch)) }
            }
            Object.assign(row, rest)
          }
          return hit.map((r) => ({ id: r.id }))
        }
        return {
          returning: async () => apply(),
          then: (resolve: any) => (apply(), Promise.resolve().then(resolve))
        }
      }
    })
  }),
  insert: (table: unknown) => {
    if (table !== multisigRequests) throw new Error('no such table here')
    return {
      values: (values: Row) => ({
        returning: async () => {
          const id = values.id ?? `new-${rows.length}`
          rows.push({ createdAt: null, ...values, id })
          return [{ id }]
        }
      })
    }
  }
}

// --- chain -----------------------------------------------------------------

type Chain = {
  nonce: bigint
  schedules: Map<Hex, bigint>
  // Every hash reads as scheduled.
  allScheduled?: boolean
  ran?: Hex
  // Further runs by hash (the transaction hash too), with the nonce each used.
  runs?: Map<Hex, bigint>
  // Scheduled and run, but its logs are not served.
  unlogged?: Set<Hex>
  // eth_getLogs only answers for a single block, and the chain is this long.
  blocks?: bigint
  // How many eth_call and other reads were asked.
  calls: number
  approvalsDown?: boolean
  // The wallet's nonce is not answered, the rest of the same call is.
  nonceDown?: boolean
}
let chain: Chain

const log = (
  eventName: string,
  args: Record<string, unknown>,
  values: Record<string, unknown>,
  logIndex: number,
  transactionHash: Hex = TX
) => {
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
    transactionHash,
    transactionIndex: '0x0',
    logIndex: `0x${logIndex}`,
    removed: false
  }
}

const read = (data: Hex): Hex => {
  const { functionName, args } = decodeFunctionData({ abi, data })
  if (functionName === 'getApprovedOwners' && chain.approvalsDown) throw new Error('rpc down')
  const results: Record<string, unknown> = {
    name: 'Test',
    version: '0.5.3',
    nonce: chain.nonce,
    timelockDelay: 60n,
    getApprovedOwners: [],
    getOwners: [OWNER, second.address],
    allowOnlyOwnerRequest: false,
    isOwner:
      functionName === 'isOwner' &&
      [OWNER, second.address].some((owner) => owner.toLowerCase() === String(args![0]).toLowerCase()),
    scheduledReadyAt:
      functionName === 'scheduledReadyAt'
        ? (chain.schedules.get(args![0] as Hex) ?? (chain.allScheduled ? 100_000_000_000n : 0n))
        : 0n
  }
  return encodeFunctionResult({ abi, functionName, result: results[functionName] as never })
}

const request = async ({ method, params }: { method: string; params?: any }) => {
  chain.calls++
  if (method === 'eth_getCode') return String(params[0]).toLowerCase() === OWNER.toLowerCase() ? '0x' : '0x6000'
  if (method === 'eth_blockNumber') return `0x${(chain.blocks ?? 1_000n).toString(16)}`
  if (method === 'eth_getBlockByNumber') return { number: params[0], timestamp: '0x77359400', transactions: [] }
  if (method === 'eth_getLogs') {
    const { fromBlock, toBlock, topics } = params[0]
    if (chain.blocks != null && fromBlock !== toBlock) throw new Error('block range too large')
    const wanted = topics.flat() as Hex[]
    return [chain.ran, ...Array.from(chain.runs?.keys() ?? [])]
      .filter((hash): hash is Hex => hash != null && wanted.includes(hash) && !chain.unlogged?.has(hash))
      .map((hash) =>
        log('ScheduledTransactionExecuted', { txHash: hash, submitter: OWNER }, {}, 1, hash === chain.ran ? TX : hash)
      )
  }
  if (method === 'eth_getTransactionReceipt') {
    const transactionHash = params[0] as Hex
    const hash = transactionHash === TX ? chain.ran! : transactionHash
    const txnNonce = chain.runs?.get(hash) ?? 3n
    return {
      transactionHash,
      blockHash: `0x${'01'.repeat(32)}`,
      blockNumber: '0x1',
      transactionIndex: '0x0',
      from: OWNER,
      to: WALLET,
      status: '0x1',
      type: '0x2',
      cumulativeGasUsed: '0x1',
      gasUsed: '0x1',
      effectiveGasPrice: '0x1',
      logsBloom: '0x',
      contractAddress: null,
      logs: [
        log(
          'TransactionExecuted',
          { sender: OWNER, to: OWNER, value: 1n },
          { data: '0x', txnGas: 35000n, txnNonce, reason: '0x' },
          0,
          transactionHash
        ),
        log('ScheduledTransactionExecuted', { txHash: hash, submitter: OWNER }, {}, 1, transactionHash)
      ]
    }
  }
  if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
  const data = params[0].data as Hex
  let calls: readonly { callData: Hex }[]
  try {
    calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { callData: Hex }[]
  } catch {
    return read(data)
  }
  return encodeFunctionResult({
    abi: multicall3Abi,
    functionName: 'aggregate3',
    result: calls.map((c) =>
      chain.nonceDown && decodeFunctionData({ abi, data: c.callData }).functionName === 'nonce'
        ? { success: false, returnData: '0x' as Hex }
        : { success: true, returnData: read(c.callData) }
    )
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
// bun shares mocks between the files of a run, so every export is here.
jest.mock('../channlize/events', () => ({
  trackWalletConnected: async () => {},
  trackMultisigCreated: async () => {},
  trackMultisigFunded: async () => {},
  trackTransactionCreated: async () => {},
  trackTransactionSigned: async () => {},
  trackTransactionExecuted: async () => {},
  trackTransactionCancelled: async () => {},
  trackTransactionReset: async () => {}
}))

// --- requests --------------------------------------------------------------

const args = (value: string, extra: Partial<MultiSigExecTransactionArgs> = {}): MultiSigExecTransactionArgs => ({
  to: WALLET as Hex,
  value,
  data: '0x',
  txnGas: '35000',
  signatures: '',
  chainId: sepolia.id,
  ...extra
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

const row = (id: string, request: MultiSigExecTransactionArgs, extra: Row = {}): Row => ({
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
  createdAt: null,
  ...extra
})

// A request the owner signed at nonce 3.
const signed = async (id: string, request: MultiSigExecTransactionArgs, extra: Row = {}): Promise<Row> =>
  row(id, request, { signatures: [await signer.sign({ hash: hashAt(request, 3n) })], ...extra })

// `request` was scheduled at nonce 3 and has run.
const ran = (request: MultiSigExecTransactionArgs) => {
  chain.ran = hashAt(request, 3n)
  chain.schedules.set(chain.ran, EXECUTED)
}

// Open requests that were never scheduled.
const others = (count: number, extra: Row = {}) =>
  Array.from({ length: count }, (_, i) => row(`other-${i}`, args(String(1_000 + i)), extra))

const LIST_ROUTE = '../../pages/api/multisig-requests/index'
const ID_ROUTE = '../../pages/api/multisig-requests/[id]'

const call = async (path: string, method: string, query: Record<string, string>, body?: unknown) => {
  const { default: handler } = await import(path)
  const req = { method, query, body, headers: {}, signedInAs: OWNER.toLowerCase() } as unknown as NextApiRequest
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

const list = () => call(LIST_ROUTE, 'GET', { multiSigAddress: WALLET })
const one = (id: string) => call(ID_ROUTE, 'GET', { id })
const propose = (fields: Record<string, unknown>) =>
  call(
    LIST_ROUTE,
    'POST',
    {},
    {
      multiSigAddress: WALLET,
      request: args('1'),
      description: 'new',
      submitter: OWNER,
      dateSubmitted: '1',
      ...fields
    }
  )
const patch = (id: string, body: Record<string, unknown>) => call(ID_ROUTE, 'PATCH', { id }, body)
const executed = () => rows.filter((r) => r.isExecuted).map((r) => r.id)

beforeEach(async () => {
  rows = []
  chain = { nonce: 5n, schedules: new Map(), calls: 0 }
  const { clearOwnerCache } = await import('../chain/walletChain')
  const { clearExecutionCache } = await import('./recordScheduled')
  const { clearSignatureChecks } = await import('./signatureCheck')
  clearOwnerCache()
  clearExecutionCache()
  clearSignatureChecks()
})

// --- what is stored ----------------------------------------------------------

// A contract owner's signature can be any length.
const LONG = `0x${'ab'.repeat(2_000)}`

const refused: [string, Record<string, unknown>][] = [
  ['signatures that only look like an array', { signatures: { length: 1, 0: '0x1234' } }],
  ['signatures that are a string', { signatures: '0x1234' }],
  ['a signature that is not a string', { signatures: [null] }],
  ['a signature that is not hex', { signatures: ['not hex'] }],
  ['a signature of half a byte', { signatures: ['0x123'] }],
  ['an empty string for a signature', { signatures: [''] }],
  ['too many signatures', { signatures: Array.from({ length: 101 }, () => '0x1234') }],
  ['signers that are not an array', { ownerSigners: { length: 1 } }],
  ['a signer that is not an address', { ownerSigners: ['nobody'] }],
  ['a signer with a wrong checksum', { ownerSigners: [BAD_CHECKSUM] }],
  ['too many signers', { ownerSigners: Array.from({ length: 101 }, () => OWNER) }]
]

const accepted: [string, Record<string, unknown>][] = [
  ['neither', {}],
  ['two empty arrays', { signatures: [], ownerSigners: [] }],
  ['an empty signature blob', { signatures: ['0x'], ownerSigners: [OWNER] }],
  ['a long contract signature', { signatures: [LONG], ownerSigners: [OWNER] }],
  ['a lowercase signer', { signatures: ['0x1234'], ownerSigners: [OWNER.toLowerCase()] }],
  ['an uppercase signer', { signatures: ['0x1234'], ownerSigners: [`0x${OWNER.slice(2).toUpperCase()}`] }]
]

describe('signatures sent with a new request', () => {
  for (const [what, fields] of refused) {
    it(`are refused: ${what}`, async () => {
      expect((await propose(fields)).status).toBe(400)
      expect(rows).toEqual([])
    })
  }

  for (const [what, fields] of accepted) {
    it(`are stored: ${what}`, async () => {
      expect((await propose(fields)).status).toBe(200)
      expect(rows[0]).toMatchObject({ signatures: fields.signatures ?? [], ownerSigners: fields.ownerSigners ?? [] })
    })
  }
})

describe('signatures sent with a change', () => {
  const unsigned = () => [row('a', args('1'), { signatures: [], ownerSigners: [] })]

  for (const [what, fields] of refused) {
    it(`are refused: ${what}`, async () => {
      rows = unsigned()
      expect((await patch('a', fields)).status).toBe(400)
      expect(rows[0]).toMatchObject({ signatures: [], ownerSigners: [] })
    })
  }

  for (const [what, fields] of accepted) {
    it(`are stored: ${what}`, async () => {
      rows = unsigned()
      expect((await patch('a', fields)).status).toBe(200)
    })
  }

  it('can still add to a request that holds an entry stored before these rules', async () => {
    rows = [row('a', args('1'), { signatures: ['old'], ownerSigners: ['nobody'] })]
    const res = await patch('a', { signatures: ['old', '0x1234'], ownerSigners: ['nobody', OWNER] })
    expect(res.status).toBe(200)
    expect(rows[0]!.signatures).toEqual(['old', '0x1234'])
  })
})

describe('a signature added to a row stored with something else than an array', () => {
  const stored: [string, unknown][] = [
    ['an object with a length', { length: 1 }],
    ['a number', 1]
  ]
  for (const [what, signatures] of stored) {
    it(`is checked against the chain of the request: ${what}`, async () => {
      rows = [row('a', args('1'), { signatures, ownerSigners: [] })]
      // Signed, but not for this request.
      const other = await signer.sign({ hash: hashAt(args('2'), chain.nonce) })
      expect((await patch('a', { signatures: [other], ownerSigners: [OWNER] })).status).toBe(400)
      expect(rows[0]!.signatures).toEqual(signatures)

      const own = await signer.sign({ hash: hashAt(args('1'), chain.nonce) })
      expect((await patch('a', { signatures: [own], ownerSigners: [OWNER] })).status).toBe(200)
      expect(rows[0]!.signatures).toEqual([own])
    })
  }
})

// --- what was already stored -------------------------------------------------

describe('a request stored with malformed signatures', () => {
  const spoiled: [string, Row][] = [
    ['signatures that only look like an array', { signatures: { length: 1 } }],
    ['signatures that are a number', { signatures: 5 }],
    ['signers that only look like an array', { ownerSigners: { length: 1 } }],
    ['a signer with a wrong checksum', { ownerSigners: [BAD_CHECKSUM] }],
    ['a signer that is a number', { ownerSigners: [5] }],
    ['a negative nonce', { request: args('1', { txnNonce: '-1' }), signatures: [`0x${'ab'.repeat(65)}`] }],
    ['no stored call', { request: null }]
  ]
  for (const [what, extra] of spoiled) {
    // The same call as the one that ran, so both are weighed together.
    it(`does not stop another one being recorded: ${what}`, async () => {
      const request = args('1')
      rows = [row('bad', request, extra), await signed('ran', request)]
      ran(request)
      expect((await list()).status).toBe(200)
      expect(executed()).toEqual(['ran'])
    })

    it(`does not stop another one being checked: ${what}`, async () => {
      // Signed at nonce 3, and the wallet is at 5.
      rows = [row('bad', args('1'), extra), await signed('stale', args('2'))]
      const { json } = await list()
      const stale = (json.content as Row[]).find((r) => r.id === 'stale')!
      expect(stale.signatureCheck?.status).toBe('stale')
    })
  }

  it('can be recorded itself when a good signature is stored with a bad signer', async () => {
    const request = args('1')
    rows = [await signed('ran', request)]
    rows[0]!.ownerSigners.push(BAD_CHECKSUM)
    ran(request)
    await list()
    expect(executed()).toEqual(['ran'])
  })
})

// --- identical requests --------------------------------------------------------

describe('identical requests and a long queue', () => {
  const request = args('1')

  it('marks neither when one is further down the queue than a read looks', async () => {
    rows = [await signed('first', request), ...others(120), await signed('copy', request)]
    ran(request)
    for (let i = 0; i < 4; i++) await list()
    expect(executed()).toEqual([])
  })

  it('checks the request that was asked for, wherever it is stored', async () => {
    rows = [...others(300), await signed('ran', request)]
    ran(request)
    await one('ran')
    expect(executed()).toEqual(['ran'])
  })

  it('reaches every request whatever date it claims', async () => {
    rows = [...others(250, { dateSubmitted: '0' }), await signed('ran', request, { dateSubmitted: '9' })]
    ran(request)
    for (let i = 0; i < 6; i++) await list()
    expect(executed()).toEqual(['ran'])
  })
})

// --- many identical requests ---------------------------------------------------

describe('however many identical requests exist', () => {
  const request = args('1')
  // Well formed, by an owner, and for something else.
  let elsewhere: Hex
  beforeAll(async () => {
    elsewhere = await signer.sign({ hash: `0x${'07'.repeat(32)}` })
  })

  // `count` identical requests, the signed one at `at`.
  const among = async (count: number, at: number, copy: (i: number) => Row = () => ({})) => {
    const found = Array.from({ length: count - 1 }, (_, i) => row(`copy-${i}`, request, copy(i)))
    found.splice(at, 0, await signed('ran', request))
    return found
  }
  // No two alike: the end of `s` is counted up.
  const junk =
    (signatures: number) =>
    (i: number): Row => ({
      signatures: Array.from({ length: signatures }, (_, j) => {
        const count = (i * signatures + j).toString(16).padStart(8, '0')
        return `${elsewhere.slice(0, -10)}${count}${elsewhere.slice(-2)}`
      }),
      ownerSigners: Array.from({ length: signatures }, () => OWNER)
    })

  for (const count of [201, 1_000]) {
    for (const [where, at] of [
      ['first', 0],
      ['in the middle', count >> 1],
      ['last', count - 1]
    ] as const) {
      for (const [what, copy] of [
        ['without evidence', () => ({})],
        ['signed for something else', junk(1)]
      ] as const) {
        const name = `the one that ran, ${where} of ${count}, the others ${what}`
        it(`records through the list ${name}`, async () => {
          rows = await among(count, at, copy)
          ran(request)
          expect((await list()).status).toBe(200)
          expect(executed()).toEqual(['ran'])
        }, 60_000)

        it(`records by id ${name}`, async () => {
          rows = await among(count, at, copy)
          ran(request)
          expect((await one('ran')).status).toBe(200)
          expect(executed()).toEqual(['ran'])
        }, 60_000)
      }
    }
  }

  it('records the one whose schedule nonce is recorded', async () => {
    rows = Array.from({ length: 1_000 }, (_, i) => row(`copy-${i}`, request, junk(100)(i)))
    rows.push(row('ran', { ...request, scheduledNonce: '3' }))
    ran(request)
    await one('ran')
    expect(executed()).toEqual(['ran'])
  }, 60_000)

  // More signatures than one read recovers.
  it('goes on in a later read, and decides only once all were looked at', async () => {
    rows = await among(1_000, 999, junk(3))
    ran(request)
    await list()
    expect(executed()).toEqual([])
    await list()
    expect(executed()).toEqual(['ran'])
  }, 60_000)

  it('marks neither of two with good evidence, however far apart', async () => {
    rows = [await signed('first', request), ...(await among(1_000, 999, junk(3)))]
    ran(request)
    for (let i = 0; i < 4; i++) await list()
    await one('first')
    await one('ran')
    expect(executed()).toEqual([])
  }, 60_000)

  it('goes by the signature when the recorded nonce is not borne out', async () => {
    // Says nonce 3, and is signed for the wallet's current one.
    const now = await signer.sign({ hash: hashAt(request, 5n) })
    const ranRow = row('ran', request, {
      signatures: [await second.sign({ hash: hashAt(request, 3n) })],
      ownerSigners: [second.address]
    })
    rows = [row('later', { ...request, scheduledNonce: '3' }, { signatures: [now] }), ranRow]
    ran(request)
    await list()
    expect(executed()).toEqual(['ran'])
  })

  it('reads the nonces that identical requests name over several reads', async () => {
    chain.nonce = 20_000n
    const pinned = (nonce: string) => ({ ...request, txnNonce: nonce })
    rows = Array.from({ length: 3_000 }, (_, i) => row(`copy-${i}`, pinned(String(100 + i)), junk(1)(i)))
    rows.push(await signed('ran', pinned('3')))
    ran(request)
    expect(await recordingCalls()).toBeLessThanOrEqual(60)
    expect(executed()).toEqual([])
    for (let i = 0; i < 5 && executed().length === 0; i++) await recordingCalls()
    expect(executed()).toEqual(['ran'])
  }, 60_000)

  it('does not keep another request from being recorded', async () => {
    const small = args('2')
    rows = [...(await among(1_000, 999, junk(100))), await signed('small', small), row('asked', args('3'))]
    ran(request)
    ran(small)
    // By id of a third request, so that neither of the two goes first for it.
    for (let i = 0; i < 3 && !executed().includes('small'); i++) await one('asked')
    expect(executed()).toEqual(['small'])
  }, 120_000)
})

// --- the cost of a read --------------------------------------------------------

// Reads asked of the chain by one read of the queue, the signature check of the
// list (which is not part of recording) left out.
const recordingCalls = async () => {
  const { recordScheduledExecutions } = await import('./recordScheduled')
  chain.calls = 0
  await recordScheduledExecutions(WALLET, structuredClone(rows) as never)
  return chain.calls
}

describe('the cost of one read', () => {
  const BUDGET = 60

  it('stays within the budget with nothing scheduled', async () => {
    rows = others(100)
    chain.nonce = 200n
    expect(await recordingCalls()).toBeLessThanOrEqual(BUDGET)
  })

  it('stays within the budget when every nonce reads as scheduled', async () => {
    rows = others(100)
    chain.nonce = 200n
    chain.allScheduled = true
    expect(await recordingCalls()).toBeLessThanOrEqual(BUDGET)
  }, 60_000)

  it('reaches in a later read what one read had no budget for', async () => {
    rows = [...others(99), await signed('ran', args('1'))]
    chain.nonce = 100n
    // Signed at nonce 3 and scheduled there, among schedules at every nonce.
    chain.allScheduled = true
    ran(rows[99]!.request)
    for (let i = 0; i < 10 && executed().length === 0; i++) expect(await recordingCalls()).toBeLessThanOrEqual(BUDGET)
    expect(executed()).toEqual(['ran'])
  }, 120_000)

  it('records nothing and answers when the approvals cannot be read', async () => {
    rows = [row('a', args('1'))]
    chain.allScheduled = true
    chain.approvalsDown = true
    expect((await list()).status).toBe(200)
    expect(executed()).toEqual([])
  })

  // Every nonce has a schedule, and no two claimed signers are alike.
  it('records in one read among 1,000 identical requests of many signers', async () => {
    const request = args('1')
    const signature = await signer.sign({ hash: `0x${'07'.repeat(32)}` })
    rows = Array.from({ length: 1_000 }, (_, i) =>
      row(`copy-${i}`, request, {
        signatures: Array.from({ length: 100 }, () => signature),
        ownerSigners: Array.from({ length: 100 }, (_, j) => `0x${(i * 100 + j + 1).toString(16).padStart(40, '0')}`)
      })
    )
    rows.push(await signed('ran', request))
    chain.nonce = 100n
    chain.allScheduled = true
    ran(request)
    expect(await recordingCalls()).toBeLessThanOrEqual(BUDGET)
    expect(executed()).toEqual(['ran'])
  }, 120_000)

  it('stays within the budget when many groups cannot read the nonce', async () => {
    rows = Array.from({ length: 100 }, (_, i) =>
      row(`other-${i}`, args(String(1_000 + i)), { signatures: [`0x${'ab'.repeat(65)}`] })
    )
    chain.nonceDown = true
    expect(await recordingCalls()).toBeLessThanOrEqual(BUDGET)
    expect(executed()).toEqual([])
  })
})

describe('requests that ask more than one read can give', () => {
  const record = async (askedFor?: string, budget?: number) => {
    const { recordScheduledExecutions } = await import('./recordScheduled')
    await recordScheduledExecutions(WALLET, structuredClone(rows) as never, askedFor, budget)
  }
  // Later than any answer is reused.
  let now = Date.now()
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockImplementation(() => now)
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  for (const count of [150, 180, 199]) {
    it(`reads the hashes of ${count} identical requests once`, async () => {
      const copies = Array.from({ length: count }, (_, i) => row(`copy-${i}`, args('2')))
      rows = [...copies, await signed('ran', args('1'))]
      chain.nonce = 100n
      ran(args('1'))
      await record()
      expect(executed()).toEqual(['ran'])
    })
  }

  // Ten groups read together cost more than this; each alone does not.
  const SMALL = 8

  it('reads them apart when they cost too much together', async () => {
    rows = [...others(9), await signed('ran', args('1'))]
    chain.nonce = 100n
    chain.allScheduled = true
    ran(args('1'))
    for (let i = 0; i < 10 && executed().length === 0; i++) await record(undefined, SMALL)
    expect(executed()).toEqual(['ran'])
  }, 60_000)

  it('reaches the request asked for that shared a refused read', async () => {
    rows = [...others(9), await signed('ran', args('1'))]
    chain.nonce = 100n
    chain.allScheduled = true
    ran(args('1'))
    await record('ran', SMALL)
    await record('ran', SMALL)
    expect(executed()).toEqual(['ran'])
  }, 60_000)

  // One call, run twice, and each lookup takes more than half a read.
  const twoRuns = async () => {
    const pinned = async (id: string, nonce: bigint) => {
      const request = args('7', { txnNonce: String(nonce) })
      chain.runs!.set(hashAt(request, nonce), nonce)
      chain.schedules.set(hashAt(request, nonce), EXECUTED)
      return row(id, request, { signatures: [await signer.sign({ hash: hashAt(request, nonce) })] })
    }
    chain.blocks = 1n << 30n
    chain.runs = new Map()
    return [await pinned('first', 1n), await pinned('second', 2n)]
  }

  it('reaches the other requests, and the second run, when a group never fits in one read', async () => {
    const later = await signed('later', args('1'))
    // Looked at once before it ran, so the group of two goes ahead of it.
    rows = [later]
    await record()
    rows = [...(await twoRuns()), later]
    ran(args('1'))
    chain.unlogged = new Set([hashAt(rows[0]!.request, 1n), hashAt(rows[1]!.request, 2n)])
    for (let i = 0; i < 4; i++) {
      now += 61_000
      await record()
    }
    expect(executed()).toEqual(['later'])
  })

  it('reaches the second run of a group when the first is searched for again every time', async () => {
    rows = await twoRuns()
    chain.unlogged = new Set([hashAt(rows[0]!.request, 1n)])
    for (let i = 0; i < 4; i++) {
      now += 61_000
      await record()
    }
    expect(executed()).toEqual(['second'])
  })
})

// --- the CPU of the signature check --------------------------------------------

describe('a signature check with more to do than one read allows', () => {
  // Well formed, by an owner, and for something else.
  let elsewhere: Hex
  beforeAll(async () => {
    elsewhere = await signer.sign({ hash: `0x${'07'.repeat(32)}` })
  })

  const junk = (id: string, value: string, count = 100) =>
    row(id, args(value), {
      signatures: Array.from({ length: count }, () => elsewhere),
      ownerSigners: Array.from({ length: count }, () => OWNER)
    })

  // The status of each row, 'holds' for one the check says nothing about.
  const check = async (limits: { recoveries?: number; lookups?: number } = {}) => {
    const { checkSignatures } = await import('./signatureCheck')
    const checks = await checkSignatures(WALLET, rows as never, null, limits)
    return Object.fromEntries(rows.map((r) => [r.id, checks[r.id]?.status ?? 'holds']))
  }

  it('says it could not check what it did not reach, and goes on from there', async () => {
    rows = [junk('a', '1'), junk('b', '2'), junk('c', '3')]
    expect(await check({ recoveries: 150 })).toEqual({ a: 'stale', b: 'unknown', c: 'unknown' })
    expect(await check({ recoveries: 150 })).toEqual({ a: 'stale', b: 'stale', c: 'stale' })
  })

  it('checks the requests with few signatures first', async () => {
    rows = [junk('many', '1'), await signed('one', args('2'))]
    expect(await check({ recoveries: 1 })).toEqual({ many: 'unknown', one: 'stale' })
  })

  it('does not call a scheduled request stale when it cannot finish looking', async () => {
    rows = [await signed('ran', args('1'))]
    ran(args('1'))
    // Enough for the current nonce, not for the one it was scheduled at.
    expect(await check({ recoveries: 1 })).toEqual({ ran: 'unknown' })
    expect(await check({ recoveries: 1 })).toEqual({ ran: 'holds' })
  })

  describe('in the timelock', () => {
    let now = Date.now()
    beforeEach(() => {
      jest.spyOn(Date, 'now').mockImplementation(() => now)
    })
    afterEach(() => {
      jest.restoreAllMocks()
    })

    it('looks for a bounded number of calls, and reaches them all', async () => {
      rows = [
        await signed('a', args('1')),
        await signed('b', args('2')),
        await signed('ran', args('3')),
        // Pinned to a used nonce: costs no hashing, so it is not held back.
        row('spent', args('4', { txnNonce: '1' }))
      ]
      ran(args('3'))
      expect(await check({ lookups: 1 })).toEqual({ a: 'stale', b: 'unknown', ran: 'unknown', spent: 'spent' })
      expect(await check({ lookups: 1 })).toMatchObject({ b: 'stale', ran: 'unknown' })
      expect(await check({ lookups: 1 })).toMatchObject({ ran: 'holds' })
      now += 61_000
      await check({ lookups: 1 })
      await check({ lookups: 1 })
      expect(await check({ lookups: 1 })).toEqual({ a: 'stale', b: 'stale', ran: 'holds', spent: 'spent' })
    })

    it('looks again at once after a node that is behind found nothing', async () => {
      rows = [await signed('ran', args('1'))]
      expect(await check()).toEqual({ ran: 'stale' })
      ran(args('1'))
      expect(await check()).toEqual({ ran: 'holds' })
    })

    it('remembers that nothing was found once a later read says so too', async () => {
      rows = [await signed('a', args('1'))]
      await check()
      now += 59_000
      await check()
      expect(await check({ lookups: 0 })).toEqual({ a: 'unknown' })
      now += 2_000
      await check()
      expect(await check({ lookups: 0 })).toEqual({ a: 'stale' })
      now += 10 * 60_000
      expect(await check({ lookups: 0 })).toEqual({ a: 'unknown' })
    })

    it('hashes a call once however it is spelled', async () => {
      const schedules = await import('../../utils/queueSchedules')
      const read = jest.spyOn(schedules, 'readSchedules')
      const junk = { signatures: ['0x1234'] }
      rows = [
        row('a', args('1'), junk),
        row('b', args('01'), junk),
        row('c', args('001', { operation: 'other' as never }), junk),
        await signed('ran', args('0001', { scheduledNonce: '3' }))
      ]
      ran(args('1'))
      expect(await check({ lookups: 1 })).toEqual({ a: 'stale', b: 'stale', c: 'stale', ran: 'holds' })
      const passed = read.mock.calls[0]![3].map(({ request: { value, operation } }) => `${value}:${operation}`)
      expect(passed).toHaveLength(4)
      expect(new Set(passed).size).toBe(1)
    })
  })

  it('is bounded through the list', async () => {
    rows = Array.from({ length: 11 }, (_, i) => junk(`r${i}`, String(i + 1)))
    const statuses = async () => ((await list()).json.content as Row[]).map((r) => r.signatureCheck?.status)
    expect((await statuses()).filter((status) => status === 'unknown')).toHaveLength(1)
    expect(await statuses()).toEqual(rows.map(() => 'stale'))
  }, 60_000)
})
