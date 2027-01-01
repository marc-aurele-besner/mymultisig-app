// Run with `bun test src/lib/api`. A UserOp uses the EntryPoint nonce, not the
// wallet's, so nothing that happens to a UserOp request cancels another one.
// The real routes over an in-memory stand-in for the database and a mocked
// chain.
import { PgDialect } from 'drizzle-orm/pg-core'
import type { NextApiRequest, NextApiResponse } from 'next'
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  type Abi,
  type Hex
} from 'viem'
import { sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { multisigRequests, multisigWallets } from '../db/schema'

const WALLET = '0x1111111111111111111111111111111111111111'
const OWNER = '0x2222222222222222222222222222222222222222'
const TX = `0x${'ab'.repeat(32)}`
const abi = MyMultiSigExtended as Abi

// --- database --------------------------------------------------------------

type Row = Record<string, any>
let rows: Row[] = []
const dialect = new PgDialect()
const live = (r: Row) => r.isActive && !r.isExecuted && !r.isCancelled

const apply = (row: Row, values: Row) => {
  const { request, ...rest } = values
  Object.assign(row, rest)
  if (request == null) return
  // `request || $1::jsonb` merges; the signature blob reset has no params.
  const patch = dialect.sqlToQuery(request).params[0]
  row.request = { ...row.request, ...(patch == null ? { signatures: '' } : JSON.parse(String(patch))) }
}

const fakeDb = {
  execute: () => Promise.resolve(),
  batch: (queries: Promise<unknown>[]) => Promise.all(queries),
  select: (shape?: Record<string, unknown>) => {
    let table: unknown
    let asked: unknown[] = []
    const result = () => {
      if (table === multisigWallets) return [{ nonce: 5 }]
      // No other request holds the execution transaction.
      if (table !== multisigRequests || shape != null) return []
      // A lookup by id, or the cascade's candidates (every live row but the source).
      return asked.length === 1
        ? rows.filter((r) => r.id === asked[0])
        : rows.filter((r) => live(r) && !asked.includes(r.id))
    }
    const query: any = {
      from: (t: unknown) => ((table = t), query),
      leftJoin: () => query,
      where: (w: any) => ((asked = dialect.sqlToQuery(w).params), query),
      orderBy: () => query,
      limit: () => query,
      then: (resolve: any, reject: any) => Promise.resolve(structuredClone(result())).then(resolve, reject)
    }
    return query
  },
  update: () => ({
    set: (values: Row) => ({
      where: (where: any) => {
        const { sql, params } = dialect.sqlToQuery(where)
        const byId = () => rows.filter((r) => r.id === params[0])
        return {
          returning: async () => {
            // The cascade names the rows to spare; every other write names one row.
            const hit =
              values.cancelledBy === 'cascade' ? rows.filter((r) => live(r) && !params.includes(r.id)) : byId()
            // As the query does: UserOp rows are never targets.
            const targets = sql.includes(`IS DISTINCT FROM 'userop'`)
              ? hit.filter((r) => r.request.mode !== 'userop')
              : hit
            targets.forEach((r) => apply(r, values))
            return targets.map((r) => ({ id: r.id }))
          },
          then: (resolve: any) => {
            byId().forEach((r) => apply(r, values))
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

// --- chain -----------------------------------------------------------------

const read = (data: Hex): Hex => {
  const { functionName, args } = decodeFunctionData({ abi, data })
  const results: Record<string, unknown> = {
    name: 'Test',
    version: '0.5.3',
    nonce: 5n,
    timelockDelay: 60n,
    getApprovedOwners: [],
    allowOnlyOwnerRequest: false,
    isOwner: functionName === 'isOwner' && String(args![0]).toLowerCase() === OWNER,
    scheduledReadyAt: 0n
  }
  return encodeFunctionResult({ abi, functionName, result: results[functionName] as never })
}

const request = async ({ method, params }: { method: string; params?: any }) => {
  if (method === 'eth_getCode') return '0x6000'
  if (method === 'eth_getTransactionByHash') return null
  // A UserOp runs in the bundler's transaction: nothing here reads as a
  // timelock run, so an execution counts as direct.
  if (method === 'eth_getTransactionReceipt')
    return {
      transactionHash: TX,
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
      logs: []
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

const row = (id: string, extra: Row = {}): Row => ({
  id,
  multiSigAddress: WALLET,
  request: {
    to: OWNER,
    value: '1',
    data: '0x',
    txnGas: '35000',
    signatures: '0x1234',
    chainId: sepolia.id,
    ...extra
  },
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
  txnNonce: extra.txnNonce ?? null,
  dateCancelled: '',
  cancelledBy: '',
  createdAt: null
})

const call = async (route: '' | '/reset' | '/cancel' | '/cascade', body?: unknown) => {
  const { default: handler } = await import(`../../pages/api/multisig-requests/[id]${route}`)
  const method = route === '' ? 'PATCH' : 'POST'
  const req = { method, query: { id: 'run' }, body, headers: {}, signedInAs: OWNER } as unknown as NextApiRequest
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

const executed = (isSuccessful: boolean, requestPatch: Row = {}) => ({
  request: requestPatch,
  isExecuted: true,
  isSuccessful,
  dateExecuted: 'now'
})

// Source 'run', then an unpinned request, a pinned one and another UserOp.
const queue = (source: Row) => [
  row('run', source),
  row('unpinned'),
  row('pinned', { txnNonce: '7' }),
  row('op', { mode: 'userop' })
]
let others: Row[] = []
const load = (source: Row, state: Row = {}) => {
  rows = queue(source)
  Object.assign(rows[0]!, state)
  others = structuredClone(rows.slice(1))
}

const expectUntouched = ({ status, json }: Awaited<ReturnType<typeof call>>) => {
  expect(status).toBe(200)
  expect(json.cascade).toEqual({ cancelledIds: [] })
  expect(rows.slice(1)).toEqual(others)
}

beforeEach(async () => {
  const { clearOwnerCache } = await import('../chain/walletChain')
  clearOwnerCache()
})

describe.each([
  ['without an executionTxHash', {}],
  ['with an executionTxHash', { executionTxHash: TX }]
])('a UserOp request, %s', (_name, hash: Row) => {
  const userOp = { mode: 'userop' }
  const stored = { ...userOp, ...hash }

  it.each([true, false])('cancels nothing when recorded as executed (success: %s)', async (isSuccessful) => {
    load(userOp)
    expectUntouched(await call('', executed(isSuccessful, hash)))
    expect(rows[0]!.isExecuted).toBe(true)
  })

  it('cancels nothing when a PATCH clears its signatures', async () => {
    load(stored)
    expectUntouched(await call('', { signatures: [], ownerSigners: [] }))
    expect(rows[0]!.signatures).toEqual([])
  })

  it('cancels nothing when reset', async () => {
    load(stored)
    expectUntouched(await call('/reset'))
    expect(rows[0]!.signatures).toEqual([])
  })

  it('cancels nothing when cancelled', async () => {
    load(stored)
    expectUntouched(await call('/cancel'))
    expect(rows[0]!.isCancelled).toBe(true)
  })

  it.each([
    ['executed', { isExecuted: true, isSuccessful: true }],
    ['failed', { isExecuted: true }],
    ['cancelled', { isCancelled: true, isActive: false }],
    ['reset', { signatures: [], ownerSigners: [] }]
  ])('cancels nothing when the cascade is re-run (%s)', async (trigger, state: Row) => {
    load(stored, state)
    const response = await call('/cascade')
    expectUntouched(response)
    expect(response.json.trigger).toBe(trigger)
  })
})

describe('the stored mode decides, not the patch', () => {
  const unsigned = { signatures: [], ownerSigners: [] }

  it('keeps the queue when a patch renames a UserOp to a standard request', async () => {
    load({ mode: 'userop', signatures: '' }, unsigned)
    expectUntouched(await call('', executed(true, { mode: 'standard' })))
  })

  it('cascades an ordinary request that a patch calls a UserOp', async () => {
    load({ signatures: '' }, unsigned)
    const { json } = await call('', executed(true, { mode: 'userop' }))
    expect(json.cascade.cancelledIds).toEqual(['unpinned', 'pinned'])
  })
})

describe('an ordinary request still cascades', () => {
  const expectCascade = ({ status, json }: Awaited<ReturnType<typeof call>>) => {
    expect(status).toBe(200)
    expect(json.cascade.cancelledIds).toEqual(['unpinned', 'pinned'])
    // The UserOp keeps its signatures.
    expect(rows[3]).toEqual(others[2])
  }

  it.each([true, false])('when recorded as executed (success: %s)', async (isSuccessful) => {
    load({})
    expectCascade(await call('', executed(isSuccessful)))
  })

  it('when a PATCH clears its signatures', async () => {
    load({ txnNonce: '5' })
    expectCascade(await call('', { signatures: [], ownerSigners: [] }))
  })

  it.each(['/reset', '/cancel'] as const)('on POST %s', async (route) => {
    load({ txnNonce: '5' })
    expectCascade(await call(route))
  })

  it('when the cascade is re-run', async () => {
    load({}, { isExecuted: true, isSuccessful: true })
    expectCascade(await call('/cascade'))
  })
})
