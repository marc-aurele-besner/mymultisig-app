// Who may read and change a wallet's requests, checked against the chain.
// The route handlers run for real; the database and the chains are in memory.

import { isDeepStrictEqual } from 'node:util'
import type { NextApiRequest, NextApiResponse } from 'next'
import { getTableColumns, getTableName } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  getAddress,
  parseAbi,
  type Abi,
  type AbiEvent
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { mainnet, polygon, sepolia } from 'viem/chains'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { buildTransactionTypedData } from '../../../packages/sdk/src/protocol'
import { multisigRequests, multisigWallets } from '../db/schema'

// --- Chains ------------------------------------------------------------------

type FakeWallet = { owners: string[]; nonce?: number; threshold?: number; allowOnlyOwnerRequest?: boolean }
type FakeContract = FakeWallet | 'not-a-wallet'

const CHAINS = [sepolia, mainnet, polygon]
const chains = new Map<number, Map<string, FakeContract>>()
const downChains = new Set<number>()
// Chains whose contract calls fail while the rest of the RPC still answers.
const callsDown = new Set<number>()
type FakeLog = { address: string; topics: string[]; data: string }
const transactions = new Map<string, { from: string; to: string; input: string; success: boolean; logs: FakeLog[] }>()
let rpcCalls = 0
// When the block holding every transaction was mined, in milliseconds.
let minedAt = 0

const walletAbi = parseAbi([
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function threshold() view returns (uint16)',
  'function ownerCount() view returns (uint16)',
  'function nonce() view returns (uint96)',
  'function getOwners() view returns (address[])',
  'function isOwner(address) view returns (bool)',
  'function allowOnlyOwnerRequest() view returns (bool)',
  'function execTransaction(address to, uint256 value, bytes data, uint256 txnGas, bytes signatures)',
  'function executeScheduled(address to, uint256 value, bytes data, uint256 txnGas, uint256 txnNonce, uint256 validUntil)'
])
const multicallAbi = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[])'
])
const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11'

const reverted = () => Object.assign(new Error('execution reverted'), { code: 3 })

const evaluate = (chainId: number, to: string, data: `0x${string}`): `0x${string}` => {
  const contract = chains.get(chainId)?.get(to.toLowerCase())
  if (contract == null) return '0x'
  if (contract === 'not-a-wallet') throw reverted()
  const { functionName, args } = decodeFunctionData({ abi: walletAbi, data })
  const results: Record<string, unknown> = {
    name: 'Team',
    version: '0.5.2',
    threshold: contract.threshold ?? 2,
    ownerCount: contract.owners.length,
    nonce: BigInt(contract.nonce ?? 0),
    getOwners: contract.owners,
    isOwner: contract.owners.some((o) => o.toLowerCase() === String(args?.[0]).toLowerCase())
  }
  if (functionName === 'allowOnlyOwnerRequest') {
    if (contract.allowOnlyOwnerRequest == null) throw reverted()
    results.allowOnlyOwnerRequest = contract.allowOnlyOwnerRequest
  }
  return encodeFunctionResult({ abi: walletAbi, functionName, result: results[functionName] as never })
}

const rpc = (chainId: number) => async ({ method, params }: { method: string; params?: any }) => {
  rpcCalls++
  if (downChains.has(chainId)) throw new Error('RPC unreachable')
  if (method === 'eth_getCode') return chains.get(chainId)?.has(params[0].toLowerCase()) ? '0x6001' : '0x'
  if (method === 'eth_call') {
    if (callsDown.has(chainId)) throw new Error('RPC unreachable')
    const { to, data } = params[0]
    if (to.toLowerCase() !== MULTICALL3) return evaluate(chainId, to, data)
    const calls = decodeFunctionData({ abi: multicallAbi, data }).args[0]
    const result = calls.map((call) => {
      try {
        return { success: true, returnData: evaluate(chainId, call.target, call.callData) }
      } catch {
        return { success: false, returnData: '0x' as const }
      }
    })
    return encodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', result })
  }
  const tx = transactions.get(params?.[0])
  const base = tx && {
    blockHash: `0x${'1'.repeat(64)}`,
    blockNumber: '0x1',
    from: tx.from,
    to: tx.to,
    transactionIndex: '0x0'
  }
  if (method === 'eth_getBlockByNumber')
    return { number: '0x1', timestamp: `0x${Math.floor(minedAt / 1000).toString(16)}`, transactions: [] }
  if (method === 'eth_getTransactionByHash')
    return tx ? { ...base, hash: params[0], input: tx.input, type: '0x0', nonce: '0x0', value: '0x0' } : null
  if (method === 'eth_getTransactionReceipt')
    {
    const logs = tx?.logs.map((log, i) => ({
      ...log,
      ...base,
      transactionHash: params[0],
      logIndex: `0x${i.toString(16)}`,
      removed: false
    }))
    return tx ? { ...base, transactionHash: params[0], status: tx.success ? '0x1' : '0x0', logs } : null
  }
  throw new Error(`unexpected ${method}`)
}

const serverChains = CHAINS
jest.mock('../chain/rpc', () => ({
  SERVER_CHAINS: serverChains,
  isServerChainId: (value: unknown) => serverChains.some((c) => c.id === value),
  RPC_TIMEOUT_MS: 1_000,
  serverClient: (chainId: number) =>
    createPublicClient({
      chain: serverChains.find((c) => c.id === chainId),
      transport: custom({ request: rpc(chainId) }, { retryCount: 0 })
    })
}))

// --- Database ----------------------------------------------------------------

type Row = Record<string, any>
const tables: Record<string, Row[]> = { multisig_requests: [], multisig_wallets: [] }
const statements: { sql: string; params: unknown[] }[] = []
// Runs once, just before the next write: another request landing in between.
let beforeWrite: (() => void) | undefined

const keyOf = (column: any) =>
  Object.entries(getTableColumns(column.table)).find(([, c]) => c === column)?.[0] as string

// The write-time conditions PATCH puts on an update, as Postgres would judge them.
const matches = (row: Row, { sql, params }: { sql: string; params: unknown[] }) => {
  const column = '"multisig_requests"\\."'
  const all = (pattern: string) => Array.from(sql.matchAll(new RegExp(column + pattern, 'g')))
  const param = (i: string) => params[Number(i) - 1] as string
  const same = (a: unknown, i: string) => isDeepStrictEqual(a, JSON.parse(param(i)))
  const unrecorded =
    /not exists .*?other\.multi_sig_address\) = lower\(\$(\d+)\).*?executionTxHash'\) = lower\(\$(\d+)\).*?other\.id <> \$(\d+)/s.exec(
      sql
    )
  if (
    unrecorded &&
    tables.multisig_requests.some(
      (other) =>
        other.id !== param(unrecorded[3]!) &&
        other.multiSigAddress.toLowerCase() === param(unrecorded[1]!).toLowerCase() &&
        String(other.request.executionTxHash).toLowerCase() === param(unrecorded[2]!).toLowerCase()
    )
  )
    return false
  if (sql.includes("'[]'::jsonb") && !(row.signatures.length === 0 && ['', '0x', undefined].includes(row.request.signatures)))
    return false
  return (
    all('signatures" = \\$(\\d+)').every((m) => same(row.signatures, m[1]!)) &&
    all('owner_signers" = \\$(\\d+)').every((m) => same(row.ownerSigners, m[1]!)) &&
    all('request"->\\$(\\d+)::text = \\$(\\d+)').every((m) => same(row.request[param(m[1]!)], m[2]!)) &&
    all('request"->\\$(\\d+)::text is null').every((m) => row.request[param(m[1]!)] === undefined)
  )
}

// Not structuredClone: under Jest it builds objects in another realm, which
// isDeepStrictEqual tells apart from the request's own.
const clone = (value: any): any => {
  if (Array.isArray(value)) return value.map(clone)
  if (value instanceof Date) return new Date(value.getTime())
  if (value == null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, clone(v)]))
}

// Rows are returned in insertion order. Only a wallet's chain filter is applied:
// each test stores only the other rows the query under test is meant to meet.
const fakeDb = {
  // The advisory lock that goes with a guarded write; queries already ran.
  execute: () => Promise.resolve(),
  batch: (queries: Promise<unknown>[]) => Promise.all(queries),
  select: (columns?: Record<string, any>) => ({
    from: (table: any) => {
      let joined: any
      let chainId: unknown
      let recordedHash: { address: string; hash: string; except: unknown } | undefined
      const rows = () =>
        (tables[getTableName(table)] ?? [])
          .filter((r) => chainId == null || r.chainId === chainId)
          .filter(
            (r) =>
              recordedHash == null ||
              (r.id !== recordedHash.except &&
                r.multiSigAddress.toLowerCase() === recordedHash.address.toLowerCase() &&
                String(r.request.executionTxHash).toLowerCase() === recordedHash.hash.toLowerCase())
          )
          .map((row) => {
          const other = joined ? tables[getTableName(joined)]?.[0] : undefined
          const rowOf = (t: any) => (getTableName(t) === getTableName(table) ? row : other)
          if (columns == null) return clone(row)
          return Object.fromEntries(
            Object.entries(columns).map(([key, value]) => {
              if (value.table) return [key, rowOf(value.table)?.[keyOf(value)] ?? null]
              return [key, rowOf(value) ? { ...rowOf(value) } : null]
            })
          )
        })
      const query: any = {
        leftJoin: (t: any) => ((joined = t), query),
        where: (condition: any) => {
          const { sql, params } = new PgDialect().sqlToQuery(condition)
          const match = /"multisig_wallets"\."chain_id" = \$(\d+)/.exec(sql)
          if (match) chainId = params[Number(match[1]) - 1]
          if (sql.includes('executionTxHash')) {
            const [address, hash, except] = params as string[]
            recordedHash = { address, hash, except }
          }
          return query
        },
        orderBy: () => query,
        limit: (n: number) => Promise.resolve(rows().slice(0, n)),
        then: (resolve: any, reject: any) => Promise.resolve(rows()).then(resolve, reject)
      }
      return query
    }
  }),
  insert: (table: any) => ({
    values: (values: Row) => {
      const row = { id: values.id ?? 'generated', ...values }
      tables[getTableName(table)].push(row)
      return Object.assign(Promise.resolve(), { returning: () => Promise.resolve([{ id: row.id }]) })
    }
  }),
  update: (table: any) => ({
    set: (patch: Row) => ({
      where: (condition: any) => {
        const query = new PgDialect().sqlToQuery(condition)
        statements.push(query)
        beforeWrite?.()
        beforeWrite = undefined
        let written: Row[] = []
        // The cascade is the only multi-row update; its effect is not modelled.
        if (!query.sql.includes('<>') || query.sql.includes('not exists')) {
          const plain = Object.fromEntries(Object.entries(patch).filter(([, v]) => !v?.queryChunks))
          written = tables[getTableName(table)].filter((row) => matches(row, query))
          // `request || $1::jsonb` merges the changed keys into the stored object.
          const merge = patch.request?.queryChunks ? new PgDialect().sqlToQuery(patch.request) : undefined
          written.forEach((row) => {
            Object.assign(row, plain)
            if (merge?.sql.includes('|| $1::jsonb'))
              row.request = { ...row.request, ...JSON.parse(merge.params[0] as string) }
          })
        }
        return Object.assign(Promise.resolve(), { returning: () => Promise.resolve(written.map(({ id }) => ({ id }))) })
      }
    })
  }),
  delete: (table: any) => ({
    where: () => {
      tables[getTableName(table)] = []
      return Promise.resolve()
    }
  })
}

jest.mock('../db/neon', () => ({ getDb: () => fakeDb }))
jest.mock('../db/users', () => ({
  ensureUserId: async () => null,
  recordRequestSignature: async () => undefined,
  clearRequestSignatures: async () => undefined
}))
jest.mock('../auth/siwe', () => ({ getVerifiedAddress: (req: any) => req.signedInAs ?? null }))
// --- Fixtures ----------------------------------------------------------------

const alice = privateKeyToAccount(`0x${'a1'.repeat(32)}`)
const bob = privateKeyToAccount(`0x${'b2'.repeat(32)}`)
const mallory = privateKeyToAccount(`0x${'c3'.repeat(32)}`)
const WALLET = '0x00000000000000000000000000000000000000aa'
const CHECKSUM_WALLET = getAddress(WALLET)
const TARGET = '0x00000000000000000000000000000000000000bb'
const ID = '6f1c1d2e-0000-4000-8000-000000000001'
const lower = (a: string) => a.toLowerCase()

const deploy = (chainId: number, contract: FakeContract) => chains.get(chainId)!.set(lower(WALLET), contract)

const call = { to: TARGET, value: '1', data: '0x', txnGas: '50000' } as const

const signOn = (chainId: number, signer = alice, nonce = 0) =>
  signer.signTypedData(
    buildTransactionTypedData({
      domain: { name: 'Team', version: '0.5.2', chainId, verifyingContract: WALLET },
      args: { ...call, signatures: '' },
      nonce: BigInt(nonce),
      walletVersion: '0.5.2',
      isExtended: false
    }) as any
  )

const walletLog = (eventName: string, args: Record<string, unknown> = {}, address: string = WALLET): FakeLog => {
  const event = (MyMultiSigExtended as Abi).find(
    (item) => item.type === 'event' && item.name === eventName
  ) as AbiEvent
  const values: Record<string, unknown> = {
    sender: mallory.address,
    to: TARGET,
    value: 1n,
    data: '0x',
    txnGas: 50000n,
    txnNonce: 0n,
    reason: '0x',
    txHash: `0x${'5'.repeat(64)}`,
    submitter: mallory.address,
    ...args
  }
  const rest = event.inputs.filter((input) => !input.indexed)
  return {
    address,
    topics: encodeEventTopics({ abi: [event], eventName, args: values }) as string[],
    data: encodeAbiParameters(
      rest,
      rest.map((input) => values[input.name!])
    )
  }
}
const ranFine = () => [walletLog('TransactionExecuted')]

const storedRequest = (overrides: { chainId?: number; signatures?: string[] } = {}): Row => ({
  id: ID,
  multiSigAddress: WALLET,
  request: { ...call, signatures: '0xb10b', ...(overrides.chainId ? { chainId: overrides.chainId } : {}) },
  description: 'send 1 wei',
  submitter: alice.address,
  signatures: overrides.signatures ?? ['0x1234'],
  ownerSigners: [alice.address],
  dateSubmitted: '1',
  dateExecuted: '',
  isActive: true,
  isExecuted: false,
  isCancelled: false,
  isConfirmed: false,
  isSuccessful: false,
  txnNonce: null,
  dateCancelled: '',
  cancelledBy: '',
  createdAt: null
})

const walletRow = (chainId: number, owners: string[]): Row => ({
  id: chainId,
  chainId,
  chainName: 'chain',
  factoryAddress: TARGET,
  contractId: 0,
  name: 'Team',
  version: '0.5.2',
  address: WALLET,
  threshold: 2,
  ownerCount: owners.length,
  nonce: 0,
  owners,
  isDeployed: true,
  walletType: 'simple',
  allowOnlyOwnerRequest: false,
  createdAt: null
})

type Call = { method: string; as?: string; key?: string; body?: unknown; query?: Record<string, string> }

const invoke = async (route: string, { method, as, key, body, query = {} }: Call) => {
  const { default: handler } = await import(`../../pages/api/${route}`)
  const res = {
    statusCode: 0,
    body: undefined as any,
    setHeader() {
      return this
    },
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(value: unknown) {
      this.body = value
      return this
    }
  }
  const headers = key ? { authorization: `Bearer ${key}` } : {}
  const req = { method, body, query, headers, signedInAs: as && lower(as) }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res
}

const read = (as?: string) => invoke('multisig-requests/[id]', { method: 'GET', as, query: { id: ID } })
const list = (as?: string) => invoke('multisig-requests', { method: 'GET', as, query: { multiSigAddress: WALLET } })
const patch = (as: string, body: unknown) =>
  invoke('multisig-requests/[id]', { method: 'PATCH', as, body, query: { id: ID } })
const shares = (res: Awaited<ReturnType<typeof read>>) => res.body.content[0].signatures.length > 0
const stored = () => tables.multisig_requests[0]

beforeEach(async () => {
  CHAINS.forEach((chain) => chains.set(chain.id, new Map()))
  downChains.clear()
  callsDown.clear()
  transactions.clear()
  minedAt = Date.now()
  statements.length = 0
  beforeWrite = undefined
  tables.multisig_requests = [storedRequest({ chainId: sepolia.id })]
  tables.multisig_wallets = []
  deploy(sepolia.id, { owners: [alice.address, bob.address] })
  rpcCalls = 0
  await import('../chain/walletChain').then((m) => m.clearOwnerCache()).catch(() => undefined)
})

// --- Ownership rules ---------------------------------------------------------

describe('saving a wallet', () => {
  const claim = {
    chainId: sepolia.id,
    chainName: 'Sepolia',
    factoryAddress: TARGET,
    id: 0,
    name: 'Team',
    version: '0.5.2',
    address: WALLET,
    threshold: 1,
    ownerCount: 1,
    nonce: 99,
    walletType: 'extended',
    owners: [mallory.address]
  }
  const fromChain = () => {
    const row = tables.multisig_wallets[0]
    expect(row.owners.map(lower)).toEqual([alice.address, bob.address].map(lower))
    expect([row.threshold, row.ownerCount, row.nonce, row.walletType]).toEqual([2, 2, 0, 'simple'])
  }

  it('stores what the chain says, whatever a new save claims', async () => {
    const res = await invoke('multisig-wallets', { method: 'POST', as: mallory.address, body: claim })
    expect(res.statusCode).toBe(200)
    fromChain()
  })

  it('stores what the chain says, whatever an update claims', async () => {
    tables.multisig_wallets = [walletRow(sepolia.id, [alice.address, bob.address])]
    await invoke('multisig-wallets', { method: 'POST', as: mallory.address, body: claim })
    fromChain()
    await invoke('multisig-wallets', { method: 'PATCH', as: mallory.address, body: claim })
    fromChain()
  })

  it('writes nothing when the chain cannot be read', async () => {
    downChains.add(sepolia.id)
    const res = await invoke('multisig-wallets', { method: 'POST', as: alice.address, body: claim })
    expect(res.statusCode).toBe(503)
    expect(res.body.retryable).toBe(true)
    expect(tables.multisig_wallets).toHaveLength(0)
  })

  it('refuses a chain the server does not support', async () => {
    const res = await invoke('multisig-wallets', { method: 'POST', as: alice.address, body: { ...claim, chainId: 5 } })
    expect(res.statusCode).toBe(400)
  })
})

describe.each([
  ['with no saved row', []],
  ['with a saved row that lists no owner', [walletRow(sepolia.id, [])]]
])('a wallet %s', (_, rows) => {
  beforeEach(() => {
    tables.multisig_wallets = rows.map((row) => ({ ...row }))
  })

  it('refuses every write from a wallet that is not an owner', async () => {
    const writes = [
      await patch(mallory.address, { isCancelled: true }),
      await invoke('multisig-requests/[id]', { method: 'DELETE', as: mallory.address, query: { id: ID } }),
      ...(await Promise.all(
        ['cancel', 'reset', 'cascade'].map((action) =>
          invoke(`multisig-requests/[id]/${action}`, { method: 'POST', as: mallory.address, query: { id: ID } })
        )
      ))
    ]
    expect(writes.map((r) => r.statusCode)).toEqual([403, 403, 403, 403, 403])
    expect(stored()).toEqual(storedRequest({ chainId: sepolia.id }))
  })

  it('serves a real owner', async () => {
    expect(shares(await read(bob.address))).toBe(true)
    expect((await patch(bob.address, { isCancelled: true })).statusCode).toBe(200)
  })
})

describe('signature access', () => {
  it('is not gained by appearing among the signers', async () => {
    const res = await patch(mallory.address, { ownerSigners: [alice.address, mallory.address] })
    expect(res.statusCode).toBe(403)
    stored().ownerSigners = [alice.address, mallory.address]
    expect(shares(await read(mallory.address))).toBe(false)
    expect(shares(await list(mallory.address))).toBe(false)
  })

  it('is not handed out in the answer to a refused update', async () => {
    const res = await patch(mallory.address, { description: 'x' })
    expect(res.statusCode).toBe(403)
    expect(JSON.stringify(res.body)).not.toContain('0x1234')
  })

  it('ignores a row saved for the same address on another chain', async () => {
    tables.multisig_wallets = [walletRow(mainnet.id, [mallory.address])]
    expect(shares(await read(mallory.address))).toBe(false)
    expect(shares(await list(mallory.address))).toBe(false)
    expect((await patch(mallory.address, { isCancelled: true })).statusCode).toBe(403)
    expect(shares(await read(alice.address))).toBe(true)
  })
})

// --- Chains, older requests, failures -------------------------------------------

describe('a wallet at the same address with other owners on a second chain', () => {
  beforeEach(() => {
    deploy(mainnet.id, { owners: [mallory.address] })
  })

  it('gives its owners nothing on the request of the first chain', async () => {
    expect(shares(await read(mallory.address))).toBe(false)
    expect((await patch(mallory.address, { isCancelled: true })).statusCode).toBe(403)
  })

  it('does not reach requests of another chain through the cascade', async () => {
    await invoke('multisig-requests/[id]/reset', { method: 'POST', as: alice.address, query: { id: ID } })
    const cascade = statements.find((s) => s.sql.includes('<>'))!
    expect(cascade.sql).toContain("->>'chainId'")
    expect(cascade.params).toContain(String(sepolia.id))
    expect(cascade.sql).not.toContain("->>'chainId' is null")
  })
})

describe('a request stored without a chain', () => {
  beforeEach(() => {
    tables.multisig_requests = [storedRequest({ signatures: [] })]
  })

  it('with no signatures, needs ownership on every chain that has the address', async () => {
    expect(shares(await read(alice.address))).toBe(false) // nothing to share yet
    expect((await patch(alice.address, { isCancelled: false })).statusCode).toBe(200)
    deploy(mainnet.id, { owners: [mallory.address] })
    await import('../chain/walletChain').then((m) => m.clearOwnerCache())
    expect((await patch(alice.address, { isCancelled: false })).statusCode).toBe(403)
    expect((await patch(mallory.address, { isCancelled: false })).statusCode).toBe(403)
  })

  it('counts a contract that is not a wallet against the caller', async () => {
    deploy(polygon.id, 'not-a-wallet')
    expect((await patch(alice.address, { isCancelled: false })).statusCode).toBe(403)
  })

  it('refuses everyone when no chain has the address', async () => {
    chains.get(sepolia.id)!.clear()
    expect((await patch(alice.address, { isCancelled: false })).statusCode).toBe(403)
  })

  it('takes its chain from a stored signature', async () => {
    deploy(mainnet.id, { owners: [mallory.address] })
    tables.multisig_requests = [storedRequest({ signatures: [await signOn(sepolia.id)] })]
    expect(shares(await read(alice.address))).toBe(true)
    expect(shares(await read(bob.address))).toBe(true)
    expect(shares(await read(mallory.address))).toBe(false)
    expect((await patch(mallory.address, { isCancelled: true })).statusCode).toBe(403)
    expect((await patch(bob.address, { isCancelled: true })).statusCode).toBe(200)
  })

  it('finds a signature made before the wallet nonce moved on', async () => {
    deploy(sepolia.id, { owners: [alice.address], nonce: 7 })
    deploy(mainnet.id, { owners: [mallory.address] })
    tables.multisig_requests = [storedRequest({ signatures: [await signOn(sepolia.id, alice, 3)] })]
    expect(shares(await read(alice.address))).toBe(true)
  })

  it('requires every chain when signatures match more than one', async () => {
    deploy(mainnet.id, { owners: [mallory.address] })
    tables.multisig_requests = [
      storedRequest({ signatures: [await signOn(sepolia.id), await signOn(mainnet.id, mallory)] })
    ]
    expect(shares(await read(alice.address))).toBe(false)
    expect(shares(await read(mallory.address))).toBe(false)
  })

  it('reads no signatures for an account that owns the wallet on no chain', async () => {
    tables.multisig_requests = [storedRequest({ signatures: [await signOn(sepolia.id)] })]
    for (let attempt = 0; attempt < 2; attempt++) {
      rpcCalls = 0
      expect((await patch(mallory.address, { isCancelled: true })).statusCode).toBe(403)
      // Whether each chain has the address, and who owns it where it does.
      expect(rpcCalls).toBeLessThanOrEqual(CHAINS.length + 1)
    }
  })

  it('cannot tell, rather than says no, when the only chain does not answer', async () => {
    tables.multisig_requests = [storedRequest({ signatures: [await signOn(sepolia.id)] })]
    callsDown.add(sepolia.id)
    expect((await patch(mallory.address, { isCancelled: true })).statusCode).toBe(503)
  })

  it('checks the chains once for a whole list', async () => {
    tables.multisig_requests = Array.from({ length: 20 }, (_, i) => ({ ...storedRequest(), id: `r${i}` }))
    const res = await list(alice.address)
    expect(res.body.content.every((r: Row) => r.signatures.length === 1)).toBe(true)
    // Who owns it, then one read per chain for whether the signatures hold.
    expect(rpcCalls).toBeLessThanOrEqual(CHAINS.length * 2 + 1)
  })
})

describe('when the chain cannot be read', () => {
  it('redacts, says it can be retried, and refuses writes', async () => {
    downChains.add(sepolia.id)
    const res = await read(alice.address)
    expect(shares(res)).toBe(false)
    expect(res.body.content[0].signaturesUnverified).toBe(true)
    expect(res.body.message).toMatch(/try again/i)
    expect((await list(alice.address)).body.content[0].signaturesUnverified).toBe(true)
    const write = await patch(alice.address, { isCancelled: true })
    expect(write.statusCode).toBe(503)
    expect(write.body.retryable).toBe(true)
    expect(stored().isCancelled).toBe(false)
  })

  it('does not grant an older request on the chains that did answer', async () => {
    tables.multisig_requests = [storedRequest()]
    downChains.add(polygon.id)
    expect(shares(await read(alice.address))).toBe(false)
    expect((await patch(alice.address, { isCancelled: true })).statusCode).toBe(503)
  })

  it('still says no to a stranger when the answer cannot change', async () => {
    tables.multisig_requests = [storedRequest()]
    downChains.add(polygon.id)
    expect((await patch(mallory.address, { isCancelled: true })).statusCode).toBe(403)
  })
})

describe('the chain of a request', () => {
  it.each([mainnet.id, null])('cannot be changed to %p', async (chainId) => {
    const res = await patch(alice.address, { request: { chainId } })
    expect(res.statusCode).toBe(409)
    expect(stored().request.chainId).toBe(sepolia.id)
  })

  it('cannot be added later', async () => {
    tables.multisig_requests = [storedRequest()]
    expect((await patch(alice.address, { request: { chainId: sepolia.id } })).statusCode).toBe(409)
  })

  it('stays when an update does not mention it', async () => {
    await patch(alice.address, { request: { scheduledNonce: '1' } })
    expect(stored().request.chainId).toBe(sepolia.id)
  })

  const create = (request: Row, from: string = alice.address) => {
    tables.multisig_requests = []
    const record = storedRequest()
    return invoke('multisig-requests', {
      method: 'POST',
      as: from,
      body: { ...record, submitter: from, request: { ...record.request, ...request } }
    })
  }

  it('is stored at creation', async () => {
    expect((await create({ chainId: sepolia.id })).statusCode).toBe(200)
    expect(stored().request.chainId).toBe(sepolia.id)
  })

  it.each([5, 31337, '11155111', null])('refuses %p at creation', async (chainId) => {
    expect((await create({ chainId })).statusCode).toBe(400)
  })

  it('cannot be picked to skip an owners-only policy saved on another chain', async () => {
    tables.multisig_wallets = [{ ...walletRow(sepolia.id, [alice.address]), allowOnlyOwnerRequest: true }]
    expect((await create({ chainId: polygon.id }, mallory.address)).statusCode).toBe(403)
  })

  it('starts with no execution result', async () => {
    await create({ executionTxHash: `0x${'a'.repeat(64)}`, batchResults: [true] })
    expect(Object.keys(stored().request)).not.toContain('executionTxHash')
    expect(Object.keys(stored().request)).not.toContain('batchResults')
  })

  it('is optional for a client that does not send one', async () => {
    expect((await create({})).statusCode).toBe(200)
    expect('chainId' in stored().request).toBe(false)
    expect(shares(await read(alice.address))).toBe(true)
  })
})

describe('owners changed on chain', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('cuts access once the cached answer expires', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    expect(shares(await read(bob.address))).toBe(true)
    deploy(sepolia.id, { owners: [alice.address] })
    now.mockReturnValue(1_000_000 + 60_000)
    expect(shares(await read(bob.address))).toBe(false)
    now.mockRestore()
  })

  it('does not keep an answer built from a cached one for longer', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    // The chain's answer is cached here, then reused for an older request.
    expect(shares(await read(bob.address))).toBe(true)
    tables.multisig_requests = [storedRequest()]
    now.mockReturnValue(1_000_000 + 29_000)
    expect(shares(await read(bob.address))).toBe(true)
    deploy(sepolia.id, { owners: [alice.address] })
    now.mockReturnValue(1_000_000 + 45_000)
    expect(shares(await read(bob.address))).toBe(false)
  })

  const hash = `0x${'e'.repeat(64)}`
  const record = { request: { executionTxHash: hash }, isExecuted: true, isSuccessful: true }
  const executed = (from: string, value: bigint, success = true, signatures: `0x${string}` = '0xb10b') =>
    transactions.set(hash, {
      logs: success ? ranFine() : [],
      from: lower(from),
      to: lower(WALLET),
      input: encodeFunctionData({
        abi: walletAbi,
        functionName: 'execTransaction',
        args: [TARGET, value, '0x', 50000n, signatures]
      }),
      success
    })

  it('lets the account that executed a request record it after losing ownership', async () => {
    executed(mallory.address, 1n)
    const res = await patch(mallory.address, { ...record, signatures: [], description: 'changed' })
    expect(res.statusCode).toBe(403)
    const recorded = await patch(mallory.address, record)
    expect(recorded.statusCode).toBe(200)
    expect(stored().isExecuted).toBe(true)
    expect(recorded.body.content.signatures).toEqual([])
  })

  it('records nothing for a non-owner while ownership cannot be read', async () => {
    executed(mallory.address, 1n)
    callsDown.add(sepolia.id)
    const res = await patch(mallory.address, record)
    expect(res.statusCode).toBe(503)
    expect(stored().isExecuted).toBe(false)
  })

  it.each([
    ['someone else sent', () => executed(alice.address, 1n)],
    ['ran another call', () => executed(mallory.address, 2n)],
    ['reverted', () => executed(mallory.address, 1n, false)],
    ['used other signatures', () => executed(mallory.address, 1n, true, '0x0ddb')]
  ])('refuses the record for a transaction that %s', async (_, arrange) => {
    arrange()
    expect((await patch(mallory.address, record)).statusCode).toBe(403)
    expect(stored().isExecuted).toBe(false)
  })
})

describe('recording an execution after losing ownership', () => {
  const hash = `0x${'d'.repeat(64)}`
  const record = { request: { executionTxHash: hash }, isExecuted: true, isSuccessful: true }
  const send = (input: `0x${string}`, logs: FakeLog[] = ranFine()) =>
    transactions.set(hash, { from: lower(mallory.address), to: lower(WALLET), input, success: true, logs })
  const direct = (signatures: `0x${string}` = '0xb10b', logs?: FakeLog[]) =>
    send(
      encodeFunctionData({ abi: walletAbi, functionName: 'execTransaction', args: [TARGET, 1n, '0x', 50000n, signatures] }),
      logs
    )
  const scheduled = (change: { value?: bigint; txnGas?: bigint; nonce?: bigint; validUntil?: bigint } = {}) =>
    send(
      encodeFunctionData({
        abi: walletAbi,
        functionName: 'executeScheduled',
        args: [TARGET, change.value ?? 1n, '0x', change.txnGas ?? 50000n, change.nonce ?? 3n, change.validUntil ?? 0n]
      })
    )
  // The cascade's chain filter, as the values it was given.
  const cascadeChain = () => {
    const cascade = statements.find((s) => s.sql.includes('<>') && !s.sql.includes('not exists'))!
    return {
      chain: cascade.sql.includes("->>'chainId') = ") ? cascade.params.includes(String(sepolia.id)) : null,
      untagged: cascade.sql.includes("->>'chainId') is null")
    }
  }

  describe('through a timelock', () => {
    beforeEach(() => {
      stored().request.scheduledNonce = '3'
    })

    it('accepts the scheduled call of the stored request', async () => {
      scheduled()
      expect((await patch(mallory.address, record)).statusCode).toBe(200)
      expect(stored().isExecuted).toBe(true)
    })

    it('matches a pinned nonce and an expiry', async () => {
      Object.assign(stored().request, { txnNonce: '5', validUntil: '99' })
      scheduled({ nonce: 5n, validUntil: 99n })
      expect((await patch(mallory.address, record)).statusCode).toBe(200)
    })

    it.each([
      ['value', { value: 2n }],
      ['gas', { txnGas: 1n }],
      ['nonce', { nonce: 4n }],
      ['expiry', { validUntil: 9n }]
    ])('refuses a scheduled call with another %s', async (_, change) => {
      scheduled(change)
      expect((await patch(mallory.address, record)).statusCode).toBe(403)
    })
  })

  describe('of a request stored without a chain', () => {
    beforeEach(async () => {
      tables.multisig_requests = [storedRequest({ signatures: [await signOn(sepolia.id, bob)] })]
    })

    it('finds the transaction by the stored signature blob', async () => {
      direct()
      expect((await patch(mallory.address, record)).statusCode).toBe(200)
      expect(stored().isExecuted).toBe(true)
      expect(cascadeChain()).toEqual({ chain: true, untagged: true })
    })

    it('leaves rows without a chain alone when the address is also on another chain', async () => {
      deploy(mainnet.id, { owners: [bob.address] })
      direct()
      expect((await patch(mallory.address, record)).statusCode).toBe(200)
      expect(cascadeChain()).toEqual({ chain: true, untagged: false })
    })

    it('refuses a transaction with other signatures', async () => {
      direct('0x0ddb')
      expect((await patch(mallory.address, record)).statusCode).toBe(403)
    })

    it('refuses a request whose stored blob is empty', async () => {
      stored().request.signatures = ''
      direct('0x')
      expect((await patch(mallory.address, record)).statusCode).toBe(403)
    })

    it('ties a scheduled call to its chain by the stored signatures', async () => {
      tables.multisig_requests = [storedRequest({ signatures: [await signOn(sepolia.id, bob, 3)] })]
      stored().request.scheduledNonce = '3'
      deploy(sepolia.id, { owners: [bob.address], nonce: 4 })
      scheduled()
      expect((await patch(mallory.address, record)).statusCode).toBe(200)
    })

    it('refuses a scheduled call on a chain the signatures were not made for', async () => {
      tables.multisig_requests = [storedRequest({ signatures: [await signOn(mainnet.id, bob, 3)] })]
      stored().request.scheduledNonce = '3'
      scheduled()
      expect((await patch(mallory.address, record)).statusCode).toBe(403)
    })
  })

  describe('with a transaction that is not this request\'s execution', () => {
    beforeEach(() => {
      stored().createdAt = new Date()
      direct()
    })

    it('accepts one mined after the request was created', async () => {
      expect((await patch(mallory.address, record)).statusCode).toBe(200)
    })

    it('allows for a block clock a few seconds behind the database', async () => {
      minedAt = stored().createdAt.getTime() - 20_000
      expect((await patch(mallory.address, record)).statusCode).toBe(200)
    })

    it('refuses one mined before the request was created', async () => {
      minedAt = stored().createdAt.getTime() - 10 * 60_000
      expect((await patch(mallory.address, record)).statusCode).toBe(403)
      expect(stored().isExecuted).toBe(false)
      expect(statements).toHaveLength(0)
    })

    it('refuses one already recorded on another request', async () => {
      tables.multisig_requests.push({
        ...storedRequest({ chainId: sepolia.id }),
        id: 'another',
        request: { ...call, executionTxHash: hash.toUpperCase().replace('0X', '0x') }
      })
      expect((await patch(mallory.address, record)).statusCode).toBe(403)
      expect(statements).toHaveLength(0)
    })
  })

  describe('takes the result from the logs of the transaction', () => {
    const failed = () => [walletLog('TxFailure')]
    const claim = (isSuccessful: boolean, batchResults?: unknown) => ({
      ...record,
      request: { executionTxHash: hash, ...(batchResults ? { batchResults } : {}) },
      isSuccessful
    })
    const owns = () => deploy(sepolia.id, { owners: [mallory.address] })

    it.each([
      ['a failed call claimed as successful', failed, true, false],
      ['a successful call claimed as failed', ranFine, false, true]
    ])('records %s as it ran', async (_, logs, claimed, ran) => {
      direct('0xb10b', logs())
      expect((await patch(mallory.address, claim(claimed))).statusCode).toBe(200)
      expect(stored()).toMatchObject({ isExecuted: true, isSuccessful: ran })
    })

    it('does so for a scheduled call', async () => {
      stored().request.scheduledNonce = '3'
      send(
        encodeFunctionData({
          abi: walletAbi,
          functionName: 'executeScheduled',
          args: [TARGET, 1n, '0x', 50000n, 3n, 0n]
        }),
        [walletLog('TxFailure', { txnNonce: 3n }), walletLog('ScheduledTransactionExecuted')]
      )
      expect((await patch(mallory.address, claim(true))).statusCode).toBe(200)
      expect(stored().isSuccessful).toBe(false)
    })

    it('does so while the account still counts as an owner', async () => {
      owns()
      direct('0xb10b', failed())
      expect((await patch(mallory.address, claim(true))).statusCode).toBe(200)
      expect(stored().isSuccessful).toBe(false)
    })

    it('takes the outcome of each batch step from them', async () => {
      direct('0xb10b', [
        walletLog('MultiRequestExecuted', { txNonce: 0n, successes: [true, false], returnData: ['0x', '0x01'] }),
        walletLog('TransactionExecuted')
      ])
      const lie = [{ success: true, returnData: '0x' }]
      expect((await patch(mallory.address, claim(true, lie))).statusCode).toBe(200)
      expect(stored().request.batchResults).toEqual([
        { success: true, returnData: '0x' },
        { success: false, returnData: '0x01' }
      ])
    })

    it('drops step outcomes the logs do not hold', async () => {
      direct()
      expect((await patch(mallory.address, claim(true, [{ success: false, returnData: '0x' }]))).statusCode).toBe(200)
      expect(stored().request.batchResults).toBeUndefined()
    })

    it.each([
      ['no outcome', []],
      ['only an outcome from another contract', [walletLog('TransactionExecuted', {}, TARGET)]]
    ])('records nothing for a non-owner from a receipt with %s', async (_, logs) => {
      direct('0xb10b', logs)
      expect((await patch(mallory.address, claim(true))).statusCode).toBe(403)
      expect(stored().isExecuted).toBe(false)
    })
  })

  it('records an execution on one request only, even when another is saved at the same moment', async () => {
    direct()
    beforeWrite = () =>
      tables.multisig_requests.push({
        ...storedRequest({ chainId: sepolia.id }),
        id: 'another',
        isExecuted: true,
        request: { ...call, executionTxHash: hash }
      })
    expect((await patch(mallory.address, record)).statusCode).toBe(409)
    expect(stored().isExecuted).toBe(false)
  })

  it('records a call run on on-chain approvals alone', async () => {
    stored().request.signatures = ''
    direct('0x')
    expect((await patch(mallory.address, record)).statusCode).toBe(200)
  })
})

// --- The stored call ---------------------------------------------------------

// Mixed case with a valid checksum, as the SDK sends it.
const CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const UINT256_MAX = (2n ** 256n - 1n).toString()

const step = { to: TARGET, value: '0', data: '0xabcdef', txnGas: '35000' }
const userOpGas = {
  verificationGasLimit: '180000',
  callGasLimit: '200000',
  preVerificationGas: '50000',
  maxFeePerGas: '2000000000',
  maxPriorityFeePerGas: '1000000000'
}
const appCall = { ...call, signatures: '', chainId: sepolia.id }

const propose = (request: unknown, extra: Record<string, unknown> = {}) =>
  invoke('multisig-requests', {
    method: 'POST',
    as: alice.address,
    body: {
      multiSigAddress: WALLET,
      description: 'call',
      submitter: alice.address,
      request,
      signatures: [],
      ownerSigners: [],
      dateSubmitted: '1',
      ...extra
    }
  })

// What is wrong, and the field the answer has to name.
const malformed: [string, Record<string, unknown>, string][] = [
  ['no target', { to: undefined }, 'request.to'],
  ['a target that is not an address', { to: '0x1234' }, 'request.to'],
  ['a target with a wrong checksum', { to: CHECKSUMMED.replace('dA', 'Da') }, 'request.to'],
  ['no value', { value: undefined }, 'request.value'],
  ['a value in ether', { value: '0.1' }, 'request.value'],
  ['a hex value', { value: '0x10' }, 'request.value'],
  ['a numeric value', { value: 1 }, 'request.value'],
  ['a value past uint256', { value: (2n ** 256n).toString() }, 'request.value'],
  ['no data', { data: undefined }, 'request.data'],
  ['data with half a byte', { data: '0x1' }, 'request.data'],
  ['data that is not hex', { data: '0xzz' }, 'request.data'],
  ['data without a prefix', { data: 'abcd' }, 'request.data'],
  ['no gas', { txnGas: undefined }, 'request.txnGas'],
  ['a negative gas', { txnGas: '-1' }, 'request.txnGas'],
  ['a gas in exponent form', { txnGas: '1e+21' }, 'request.txnGas'],
  ['a negative nonce', { txnNonce: '-1' }, 'request.txnNonce'],
  ['a nonce past uint96', { txnNonce: (2n ** 96n).toString() }, 'request.txnNonce'],
  ['an expiry that is not a number', { validUntil: 'tomorrow' }, 'request.validUntil'],
  ['a UserOp gas that is not a number', { userOpGas: { ...userOpGas, callGasLimit: 'a' } }, 'request.userOpGas.callGasLimit'],
  ['batch steps that are not a list', { batchSteps: {} }, 'request.batchSteps'],
  ['an empty batch step', { batchSteps: [step, null] }, 'request.batchSteps[1]'],
  ['a batch step with a bad target', { batchSteps: [{ ...step, to: '0x' }] }, 'request.batchSteps[0].to'],
  ['a batch step with a bad value', { batchSteps: [{ ...step, value: '' }] }, 'request.batchSteps[0].value'],
  ['a batch step without data', { batchSteps: [step, { ...step, data: undefined }] }, 'request.batchSteps[1].data'],
  ['a batch step with a bad gas', { batchSteps: [{ ...step, txnGas: 'x' }] }, 'request.batchSteps[0].txnGas']
]

// The shapes the app, the SDK, the CLI and the MCP server send.
const accepted: [string, Record<string, unknown>, Record<string, unknown>?][] = [
  ['the request form', appCall],
  ['a lowercase target and empty calldata', { ...appCall, to: CHECKSUMMED.toLowerCase(), value: '0' }],
  ['a pinned, expiring delegatecall', { ...appCall, txnNonce: '7', validUntil: '1900000000', operation: '1' }, { txnNonce: null }],
  ['a batch', { ...appCall, batchSteps: [step, { ...step, data: '0x' }], strictBatch: true }],
  ['a UserOp', { ...appCall, mode: 'userop', userOpGas, userOpNonce: '0x0' }, { txnNonce: null }],
  ['an SDK proposal', { to: CHECKSUMMED, value: '0', data: '0xABcd', txnGas: '35000', signatures: '0x', chainId: sepolia.id, txnNonce: '3' }, { txnNonce: '3' }],
  ['an older client without a chain', { ...call, signatures: '' }],
  ['the largest numbers', { ...appCall, value: UINT256_MAX, txnNonce: (2n ** 96n - 1n).toString(), validUntil: '0' }],
  ['blank optional fields', { ...appCall, txnNonce: '', validUntil: '' }, { txnNonce: '' }]
]

describe('the stored call of a new request', () => {
  beforeEach(() => {
    tables.multisig_requests = []
  })

  it.each(accepted)('accepts %s', async (_, request, extra = undefined) => {
    const res = await propose({ ...request }, extra)
    expect(res.statusCode).toBe(200)
    expect(tables.multisig_requests).toHaveLength(1)
  })

  it.each(malformed)('refuses %s', async (_, change, field) => {
    const res = await propose(JSON.parse(JSON.stringify({ ...appCall, ...change })))
    expect(res.statusCode).toBe(400)
    expect(res.body.message.startsWith(`${field} `)).toBe(true)
    expect(tables.multisig_requests).toHaveLength(0)
  })

  it('is stored open, whatever execution state the body claims', async () => {
    const res = await propose(
      { ...appCall, executionTxHash: `0x${'e'.repeat(64)}`, batchResults: [], scheduledNonce: '0', userOpReceipt: {} },
      {
        dateExecuted: '2026-01-01T00:00:00.000Z',
        isActive: false,
        isExecuted: true,
        isCancelled: true,
        isConfirmed: true,
        isSuccessful: true,
        dateCancelled: '2026-01-01T00:00:00.000Z',
        cancelledBy: 'cascade',
        executedByUserId: ID
      }
    )
    expect(res.statusCode).toBe(200)
    expect(stored()).toMatchObject({
      dateExecuted: '',
      isActive: true,
      isExecuted: false,
      isCancelled: false,
      isConfirmed: false,
      isSuccessful: false,
      dateCancelled: '',
      cancelledBy: ''
    })
    expect(stored().executedByUserId).toBeUndefined()
    expect(stored().request).toEqual(appCall)
  })

  it('refuses a missing request', async () => {
    const res = await propose(undefined)
    expect(res.statusCode).toBe(400)
    expect(res.body.message.startsWith('request ')).toBe(true)
  })

  it('refuses a nonce sent beside the request that is out of range', async () => {
    const res = await propose(appCall, { txnNonce: (2n ** 96n).toString() })
    expect(res.statusCode).toBe(400)
    expect(res.body.message.startsWith('txnNonce ')).toBe(true)
  })
})

const unsign = () => Object.assign(stored(), { signatures: [], ownerSigners: [], request: { ...stored().request, signatures: '' } })

describe('the stored call of an existing request', () => {
  beforeEach(() => {
    unsign()
  })

  it.each(malformed)('cannot be changed to %s', async (_, change, field) => {
    // JSON cannot send undefined: a field is blanked with null.
    const request = Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v === undefined ? null : v]))
    if (field === 'request.txnNonce' && request.txnNonce === null) return
    const before = clone(stored())
    const res = await patch(alice.address, { request })
    expect(res.statusCode).toBe(400)
    expect(res.body.message.startsWith(`${field} `)).toBe(true)
    expect(stored()).toEqual(before)
  })

  it.each([
    ['only the scheduled nonce', { request: { scheduledNonce: '0' } }],
    ['a well-formed call', { request: { to: CHECKSUMMED, value: '2', data: '0x00', txnGas: '1' } }],
    ['UserOp fields', { request: { mode: 'userop', userOpGas, userOpNonce: '0x0' } }]
  ])('accepts an update of %s', async (_, body) => {
    expect((await patch(alice.address, body)).statusCode).toBe(200)
  })

  describe('already stored malformed', () => {
    beforeEach(() => {
      Object.assign(stored().request, { value: '0.1', data: undefined, batchSteps: [{ to: TARGET }] })
    })

    const resent = () => JSON.parse(JSON.stringify(stored().request))

    it('can still be signed', async () => {
      Object.assign(stored(), storedRequest({ chainId: sepolia.id }), { request: stored().request })
      const res = await patch(alice.address, {
        request: { ...resent(), signatures: '0xb10bb10b' },
        signatures: ['0x1234', '0x5678'],
        ownerSigners: [alice.address, bob.address]
      })
      expect(res.statusCode).toBe(200)
      expect(stored().signatures).toHaveLength(2)
    })

    it('can still be marked executed', async () => {
      const res = await patch(alice.address, {
        request: { ...resent(), executionTxHash: `0x${'e'.repeat(64)}` },
        isExecuted: true,
        isSuccessful: false
      })
      expect(res.statusCode).toBe(200)
    })

    it('can still be cancelled', async () => {
      expect((await patch(alice.address, { isCancelled: true })).statusCode).toBe(200)
      stored().isCancelled = false
      const res = await invoke('multisig-requests/[id]/cancel', { method: 'POST', as: alice.address, query: { id: ID } })
      expect(res.statusCode).toBe(200)
      expect(stored().isCancelled).toBe(true)
    })

    it('refuses a change that leaves the call malformed', async () => {
      const res = await patch(alice.address, { request: { txnGas: '1' } })
      expect(res.statusCode).toBe(400)
      expect(res.body.message.startsWith('request.value ')).toBe(true)
    })
  })
})

describe('the signed fields of a request with signatures', () => {
  const HASH = `0x${'ab'.repeat(32)}`
  const userOpJson = {
    sender: WALLET,
    nonce: '0x1',
    initCode: '0x',
    callData: '0xb61d27f6',
    accountGasLimits: '0x2bf20000000000000000000000000000030d40',
    preVerificationGas: '0xc350',
    gasFees: '0x3b9aca0000000000000000000000000077359400',
    paymasterAndData: '0x',
    signature: '0x'
  }
  const step = { to: CHECKSUMMED, value: '1', data: '0xabcd', txnGas: '30000' }
  const signed = {
    ...call,
    to: CHECKSUMMED,
    data: '0xabcd',
    txnNonce: '7',
    validUntil: '1900000000',
    operation: '1',
    batchSteps: [step],
    mode: 'standard',
    userOpJson,
    userOpHash: HASH,
    userOpSigningHash: HASH,
    signatures: '0xb10b',
    chainId: sepolia.id
  }
  const resent = (change: Row = {}) => ({ ...clone(stored().request), ...change })
  const appended = (change: Row = {}) => ({
    request: resent({ signatures: '0xb10bb10b', ...change }),
    signatures: [...stored().signatures, '0x5678'],
    ownerSigners: [...stored().ownerSigners, bob.address]
  })

  beforeEach(() => {
    stored().request = clone(signed)
  })

  const changes: [string, unknown][] = [
    ['to', TARGET],
    ['value', '2'],
    ['data', '0xabce'],
    ['txnGas', '50001'],
    ['txnNonce', '8'],
    ['txnNonce', null],
    ['validUntil', '1900000001'],
    ['operation', '0'],
    ['batchSteps', [{ ...step, value: '2' }]],
    ['batchSteps', [step, step]],
    ['batchSteps', null],
    ['mode', 'userop'],
    ['userOpJson', { ...userOpJson, callData: '0x00' }],
    ['userOpJson', { ...userOpJson, preVerificationGas: '0xc351' }],
    ['userOpHash', `0x${'cd'.repeat(32)}`],
    ['userOpSigningHash', `0x${'cd'.repeat(32)}`]
  ]

  it.each(changes)('keeps request.%s (%p)', async (field, value) => {
    const before = clone(stored())
    for (const body of [{ request: { [field]: value } }, appended({ [field]: value })]) {
      const res = await patch(alice.address, body)
      expect(res.statusCode).toBe(409)
      expect(res.body.message.startsWith(`request.${field} `)).toBe(true)
      expect(res.body.message).toMatch(/reset/i)
    }
    expect(stored()).toEqual(before)
  })

  it.each([
    ['the array alone', { request: { ...signed, signatures: '' } }],
    ['the combined blob alone', { signatures: [], ownerSigners: [] }]
  ])('counts signatures stored as %s', async (_, row) => {
    Object.assign(stored(), clone(row))
    expect((await patch(alice.address, { request: { value: '2' } })).statusCode).toBe(409)
  })

  it('refuses a change that clears the signatures at once', async () => {
    const res = await patch(alice.address, { request: { value: '2' }, signatures: [], ownerSigners: [] })
    expect(res.statusCode).toBe(409)
    expect(stored().signatures).toHaveLength(1)
  })

  it('accepts the same values spelled differently, and keeps the stored spelling', async () => {
    const res = await patch(
      alice.address,
      appended({
        to: CHECKSUMMED.toLowerCase(),
        value: '001',
        data: '0xABCD',
        txnGas: '050000',
        txnNonce: '007',
        validUntil: '01900000000',
        batchSteps: [{ to: CHECKSUMMED.toLowerCase(), value: '01', data: '0xABCD', txnGas: '030000' }],
        userOpJson: {
          ...userOpJson,
          sender: CHECKSUM_WALLET,
          nonce: '0x01',
          callData: '0xB61D27F6',
          accountGasLimits: `0x${userOpJson.accountGasLimits.slice(2).padStart(64, '0')}`
        },
        userOpHash: `0x${'AB'.repeat(32)}`
      })
    )
    expect(res.statusCode).toBe(200)
    expect(stored().signatures).toHaveLength(2)
    expect(stored().request).toEqual({ ...signed, signatures: '0xb10bb10b' })
  })

  it.each([null, '', undefined])('reads an optional field sent as %p as absent', async (blank) => {
    stored().request = { ...call, signatures: '0xb10b', chainId: sepolia.id }
    const res = await patch(
      alice.address,
      appended({
        txnNonce: blank,
        validUntil: blank,
        operation: blank,
        batchSteps: blank === '' ? [] : blank,
        userOpJson: blank,
        userOpHash: blank
      })
    )
    expect(res.statusCode).toBe(200)
    expect(Object.keys(stored().request)).not.toContain('txnNonce')
  })

  it.each([
    ['a new signature on the full record', () => appended()],
    ['another UserOp signature', () => appended({ userOpNonce: '0x1', userOpGas, userOpJson: { ...userOpJson } })],
    ['the scheduled nonce', () => ({ request: { scheduledNonce: '7' } })],
    [
      'an execution result',
      () => ({
        request: resent({ executionTxHash: HASH, batchResults: [{ success: true, returnData: '0x' }] }),
        isExecuted: true,
        isSuccessful: true,
        dateExecuted: '2'
      })
    ],
    ['the hash the bundler answered with', () => ({ request: resent({ userOpHash: HASH }) })],
    [
      'a UserOp receipt',
      () => ({
        request: resent({ userOpReceipt: { userOpHash: HASH, success: true } }),
        isExecuted: true,
        isSuccessful: true,
        dateExecuted: '2'
      })
    ],
    ['a cancel', () => ({ isCancelled: true })]
  ])('accepts %s', async (_, body) => {
    expect((await patch(alice.address, body())).statusCode).toBe(200)
  })

  it.each([
    ['PATCH', () => patch(alice.address, { request: resent({ signatures: '' }), signatures: [], ownerSigners: [] })],
    ['the reset route', () => invoke('multisig-requests/[id]/reset', { method: 'POST', as: alice.address, query: { id: ID } })]
  ])('can be edited after a reset by %s', async (_, reset) => {
    expect((await reset()).statusCode).toBe(200)
    // The fake database does not run the reset's SQL expression on the JSON.
    stored().request.signatures = ''
    expect((await patch(alice.address, { request: { value: '2' } })).statusCode).toBe(200)
    expect(stored().request.value).toBe('2')
  })

  it.each(['', '0x'])('lets an unsigned request with the blob %p be edited, and signed at once', async (blob) => {
    Object.assign(unsign(), { request: { ...signed, signatures: blob } })
    expect((await patch(alice.address, { request: { value: '2' } })).statusCode).toBe(200)
    // A first UserOp signature after a reset carries the hash of the current nonce.
    expect((await patch(alice.address, appended({ userOpHash: `0x${'cd'.repeat(32)}` }))).statusCode).toBe(200)
    expect(stored().request.userOpHash).toBe(`0x${'cd'.repeat(32)}`)
  })

  it('does not apply an edit when a signature is stored after the request was read', async () => {
    unsign()
    beforeWrite = () => Object.assign(stored(), { signatures: ['0x1234'], ownerSigners: [alice.address] })
    const res = await patch(alice.address, { request: { value: '2' } })
    expect(res.statusCode).toBe(409)
    expect(stored().request.value).toBe('1')
    expect(stored().signatures).toEqual(['0x1234'])
  })
})

describe('a write that lands while a request is being patched', () => {
  const HASH = `0x${'ab'.repeat(32)}`
  const vote = () => {
    Object.assign(stored(), {
      signatures: [...stored().signatures, '0x9999'],
      ownerSigners: [...stored().ownerSigners, bob.address],
      request: { ...stored().request, signatures: '0xb10b9999' }
    })
  }
  const resent = (change: Row = {}) => ({ ...clone(stored().request), ...change })
  const appended = () => ({
    request: resent({ signatures: '0xb10b5678' }),
    signatures: [...stored().signatures, '0x5678'],
    ownerSigners: [...stored().ownerSigners, bob.address]
  })

  it.each([
    ['the scheduled nonce', () => ({ request: { scheduledNonce: '0' } })],
    [
      'an execution result with the whole request',
      () => ({ request: resent({ executionTxHash: HASH }), isExecuted: true, isSuccessful: true, dateExecuted: '2' })
    ],
    ['a UserOp send', () => ({ request: resent({ userOpReceipt: { success: true } }) })],
    ['a cancel', () => ({ isCancelled: true })]
  ])('keeps a signature when the patch is %s', async (_, body) => {
    beforeWrite = vote
    const res = await patch(alice.address, body())
    expect(res.statusCode).toBe(200)
    expect(stored().signatures).toEqual(['0x1234', '0x9999'])
    expect(stored().ownerSigners).toEqual([alice.address, bob.address])
    expect(stored().request.signatures).toBe('0xb10b9999')
  })

  it('keeps what else was written to the request', async () => {
    const body = { request: resent({ executionTxHash: HASH }) }
    beforeWrite = () => Object.assign(stored(), { request: { ...stored().request, scheduledNonce: '4' } })
    expect((await patch(alice.address, body)).statusCode).toBe(200)
    expect(stored().request).toMatchObject({ scheduledNonce: '4', executionTxHash: HASH })
  })

  it('does not undo a cancel', async () => {
    beforeWrite = () => Object.assign(stored(), { isCancelled: true, isActive: false })
    expect((await patch(alice.address, { request: { scheduledNonce: '0' } })).statusCode).toBe(200)
    expect(stored()).toMatchObject({ isCancelled: true, isActive: false })
  })

  it('does not undo a cancel when a signature comes with the whole record', async () => {
    const body = { ...appended(), isActive: true, isCancelled: false, isExecuted: false, dateExecuted: '' }
    beforeWrite = () => Object.assign(stored(), { isCancelled: true, isActive: false })
    expect((await patch(alice.address, body)).statusCode).toBe(200)
    expect(stored()).toMatchObject({ isCancelled: true, isActive: false })
  })

  it('refuses a second signature added at the same moment', async () => {
    const body = appended()
    beforeWrite = vote
    const res = await patch(alice.address, body)
    expect(res.statusCode).toBe(409)
    expect(res.body.message).toMatch(/reload/i)
    expect(stored().signatures).toEqual(['0x1234', '0x9999'])
    expect(stored().request.signatures).toBe('0xb10b9999')
  })

  it('does not bring back signatures that were reset', async () => {
    const body = appended()
    beforeWrite = () =>
      Object.assign(stored(), { signatures: [], ownerSigners: [], request: { ...stored().request, signatures: '' } })
    expect((await patch(alice.address, body)).statusCode).toBe(409)
    expect(stored().signatures).toEqual([])
  })

  it('refuses a signature over a call that was edited meanwhile', async () => {
    unsign()
    const body = appended()
    beforeWrite = () => Object.assign(stored(), { request: { ...stored().request, value: '2' } })
    expect((await patch(alice.address, body)).statusCode).toBe(409)
    expect(stored().signatures).toEqual([])
  })

  it('refuses the later of two edits', async () => {
    unsign()
    beforeWrite = () => Object.assign(stored(), { request: { ...stored().request, to: CHECKSUMMED } })
    expect((await patch(alice.address, { request: { value: '2' } })).statusCode).toBe(409)
    expect(stored().request.value).toBe('1')
  })

  it('takes a signature when only an unsigned field was written meanwhile', async () => {
    const body = appended()
    beforeWrite = () => Object.assign(stored(), { request: { ...stored().request, scheduledNonce: '4' } })
    expect((await patch(alice.address, body)).statusCode).toBe(200)
    expect(stored().signatures).toEqual(['0x1234', '0x5678'])
    expect(stored().request).toMatchObject({ scheduledNonce: '4', signatures: '0xb10b5678' })
  })
})

it('accepts a patch that names nothing to write', async () => {
  expect((await patch(alice.address, {})).statusCode).toBe(200)
  expect(stored().signatures).toEqual(['0x1234'])
})

describe('the txnNonce column', () => {
  it.each([
    ['the request is pinned', '3', undefined, '3'],
    ['only the body names a nonce', undefined, '3', null],
    ['the request leaves it blank', '', '3', null],
    ['the body disagrees', '3', '4', '3']
  ])('follows request.txnNonce on create when %s', async (_, inRequest, beside, column) => {
    tables.multisig_requests = []
    const request = { ...appCall, ...(inRequest === undefined ? {} : { txnNonce: inRequest }) }
    expect((await propose(request, { txnNonce: beside })).statusCode).toBe(200)
    expect(stored().txnNonce).toBe(column)
  })

  it.each([
    ['pinned', undefined, '9', '9'],
    ['moved', '3', '9', '9'],
    ['unpinned with null', '3', null, null],
    ['unpinned with a blank', '3', '', null]
  ])('follows an edit that leaves the request %s', async (_, before, after, column) => {
    unsign()
    Object.assign(stored(), { txnNonce: before ?? null })
    if (before != null) stored().request.txnNonce = before
    expect((await patch(alice.address, { request: { txnNonce: after } })).statusCode).toBe(200)
    expect(stored().txnNonce).toBe(column)
  })

  it.each([
    ['an edit of another field', { request: { value: '2' } }],
    ['an execution result', { isExecuted: true, isSuccessful: false }]
  ])('is left as stored by %s', async (_, body) => {
    unsign()
    stored().txnNonce = '3'
    expect((await patch(alice.address, body)).statusCode).toBe(200)
    expect(stored().txnNonce).toBe('3')
  })
})

describe('a signature added to a request with a chain', () => {
  const CONTRACT_OWNER = '0x00000000000000000000000000000000000000cc'
  const tagged = (chainId: number | undefined = sepolia.id, extra: Row = {}): Row => {
    const row = storedRequest({ chainId, signatures: [] })
    return { ...row, ownerSigners: [], request: { ...row.request, ...extra } }
  }
  const add = (signature: string, signer: string = bob.address) =>
    patch(alice.address, { signatures: [signature], ownerSigners: [signer] })

  beforeEach(() => {
    tables.multisig_requests = [tagged()]
    deploy(sepolia.id, { owners: [alice.address, bob.address], nonce: 5 })
  })

  it('is stored when it recovers to its signer on that chain', async () => {
    expect((await add(await signOn(sepolia.id, bob, 5))).statusCode).toBe(200)
    expect(stored().signatures).toHaveLength(1)
  })

  it('is stored when the wallet nonce has moved since, or the server is a block behind', async () => {
    expect((await add(await signOn(sepolia.id, bob, 3))).statusCode).toBe(200)
    tables.multisig_requests = [tagged()]
    expect((await add(await signOn(sepolia.id, bob, 6))).statusCode).toBe(200)
  })

  it.each([
    ['made for another chain', () => signOn(mainnet.id, bob, 5), bob.address],
    ['of someone else than the signer named', () => signOn(sepolia.id, mallory, 5), bob.address],
    ['with no signer named', () => signOn(sepolia.id, bob, 5), undefined]
  ])('is refused when %s', async (_, sign, signer) => {
    const res = await patch(alice.address, {
      signatures: [await sign()],
      ownerSigners: signer == null ? [] : [signer]
    })
    expect(res.statusCode).toBe(400)
    expect(res.body.message).toContain('chain')
    expect(stored().signatures).toEqual([])
  })

  it('is checked for the pinned nonce only', async () => {
    tables.multisig_requests = [{ ...tagged(sepolia.id, { txnNonce: '7' }), txnNonce: '7' }]
    expect((await add(await signOn(sepolia.id, bob, 5))).statusCode).toBe(400)
    expect((await add(await signOn(sepolia.id, bob, 7))).statusCode).toBe(200)
  })

  it('is checked at the nonce the same patch pins', async () => {
    const row = tagged(sepolia.id, { txnNonce: '7', signatures: '' })
    tables.multisig_requests = [{ ...row, txnNonce: '7' }]
    const repin = async (signedAt: number) =>
      patch(alice.address, {
        request: { txnNonce: '9' },
        signatures: [await signOn(sepolia.id, bob, signedAt)],
        ownerSigners: [bob.address]
      })
    expect((await repin(7)).statusCode).toBe(400)
    expect(stored().signatures).toEqual([])
    expect((await repin(9)).statusCode).toBe(200)
    expect(stored().txnNonce).toBe('9')
  })

  it.each([
    ['unpinned', {}, 5, 9],
    ['pinned to another', { txnNonce: '7' }, 7, 9]
  ])('of a new request %s ignores a nonce sent beside it', async (_, pin, right, beside) => {
    const create = async (signedAt: number) => {
      tables.multisig_requests = []
      return propose(
        { ...appCall, ...pin },
        {
          txnNonce: String(beside),
          signatures: [await signOn(sepolia.id, alice, signedAt)],
          ownerSigners: [alice.address]
        }
      )
    }
    expect((await create(beside)).statusCode).toBe(400)
    expect((await create(right)).statusCode).toBe(200)
  })

  it('of a contract owner is left to the wallet', async () => {
    chains.get(sepolia.id)!.set(CONTRACT_OWNER, 'not-a-wallet')
    expect((await add(`0x${'5'.repeat(130)}`, CONTRACT_OWNER)).statusCode).toBe(200)
  })

  it.each([
    ['that is not an ECDSA one', sepolia.id, {}, '0x1234'],
    ['of a UserOp', sepolia.id, { mode: 'userop' }, `0x${'5'.repeat(130)}`],
    ['on a request without a chain', undefined, {}, `0x${'5'.repeat(130)}`]
  ])('%s is not checked', async (_, chainId, extra, signature) => {
    tables.multisig_requests = [{ ...tagged(sepolia.id, extra), ...(chainId == null ? { request: { ...call } } : {}) }]
    expect((await add(signature)).statusCode).toBe(200)
  })

  it('is not stored while the chain cannot be read', async () => {
    const signature = await signOn(sepolia.id, bob, 5)
    // Ownership was answered just before, and is cached.
    await patch(alice.address, {})
    callsDown.add(sepolia.id)
    const res = await add(signature)
    expect(res.statusCode).toBe(503)
    expect(res.body.retryable).toBe(true)
    expect(stored().signatures).toEqual([])
  })

  it('is checked when the request is created', async () => {
    const create = async (signedOn: number) => {
      tables.multisig_requests = []
      return propose({ ...appCall }, { signatures: [await signOn(signedOn, alice, 5)], ownerSigners: [alice.address] })
    }
    expect((await create(mainnet.id)).statusCode).toBe(400)
    expect(tables.multisig_requests).toHaveLength(0)
    expect((await create(sepolia.id)).statusCode).toBe(200)
  })
})

describe('an owners-only policy saved for some chain of the address', () => {
  // The first row of a list is the newest one.
  const saved = (chainId: number, allowOnlyOwnerRequest: boolean) => ({
    ...walletRow(chainId, [alice.address]),
    allowOnlyOwnerRequest
  })
  const propose = (from: string, chainId?: number) => {
    tables.multisig_requests = []
    const record = storedRequest({ chainId, signatures: [] })
    return invoke('multisig-requests', { method: 'POST', as: from, body: { ...record, submitter: from } })
  }

  it.each([
    ['names no chain', undefined],
    ['names a chain the wallet was not saved on', polygon.id]
  ])('applies to a request that %s, whichever row is newest', async (_, chainId) => {
    tables.multisig_wallets = [saved(mainnet.id, false), saved(sepolia.id, true)]
    expect((await propose(mallory.address, chainId)).statusCode).toBe(403)
    expect(tables.multisig_requests).toHaveLength(0)
    expect((await propose(alice.address, chainId)).statusCode).toBe(200)
  })

  it("accepts an owner of the wallet on the request's chain", async () => {
    tables.multisig_wallets = [saved(mainnet.id, true)]
    expect((await propose(alice.address, sepolia.id)).statusCode).toBe(200)
  })

  it("leaves the decision to a row saved for the request's chain", async () => {
    tables.multisig_wallets = [saved(mainnet.id, true), saved(sepolia.id, false)]
    expect((await propose(mallory.address, sepolia.id)).statusCode).toBe(200)
  })

  it('refuses nothing when no saved row has it on', async () => {
    tables.multisig_wallets = [saved(mainnet.id, false)]
    expect((await propose(mallory.address, polygon.id)).statusCode).toBe(200)
  })
})

describe('raw signatures in the answers of the request routes', () => {
  const ARRAY = `0x${'11'.repeat(65)}`
  const BLOB = `0x${'22'.repeat(65)}`
  const USER_OP = `0x${'33'.repeat(65)}`
  const userOpJson = {
    sender: WALLET,
    nonce: '0x0',
    initCode: '0x',
    callData: '0x',
    accountGasLimits: `0x${'0'.repeat(64)}`,
    preVerificationGas: '0x0',
    gasFees: `0x${'0'.repeat(64)}`,
    paymasterAndData: '0x',
    signature: USER_OP
  }
  const apiKey = (...scopes: string[]) => {
    const token = `mms_${'k'.repeat(32)}`
    tables.agent_api_keys = [
      { id: 'key', ownerAddress: lower(alice.address), scopes, walletAddresses: [], revokedAt: null, expiresAt: null }
    ]
    return token
  }
  beforeEach(() => {
    const row = storedRequest({ chainId: sepolia.id, signatures: [ARRAY] })
    Object.assign(row.request, { signatures: BLOB, userOpJson })
    tables.multisig_requests = [row]
  })
  afterEach(() => {
    delete tables.agent_api_keys
  })

  const act = (action: string, caller: { as?: string; key?: string }) =>
    invoke(`multisig-requests/[id]/${action}`, { method: 'POST', query: { id: ID }, ...caller })
  const update = (caller: { as?: string; key?: string }) =>
    invoke('multisig-requests/[id]', { method: 'PATCH', body: { isConfirmed: true }, query: { id: ID }, ...caller })
  const writes: [string, string, (caller: { as?: string; key?: string }) => ReturnType<typeof update>][] = [
    ['PATCH', 'sign', update],
    ['cancel', 'manage', (caller) => act('cancel', caller)],
    ['a repeated cancel', 'manage', (caller) => ((stored().isCancelled = true), act('cancel', caller))],
    ['reset', 'manage', (caller) => act('reset', caller)]
  ]
  const exposes = (res: { body: unknown }) => [ARRAY, BLOB, USER_OP].some((s) => JSON.stringify(res.body).includes(s))

  it.each(writes)('are left out of %s for a key without read', async (_, scope, write) => {
    const res = await write({ key: apiKey(scope) })
    expect(res.statusCode).toBe(200)
    expect(exposes(res)).toBe(false)
    expect(res.body.content.signatures).toEqual([])
    expect(res.body.content.request.userOpJson).toEqual({ ...userOpJson, signature: '0x' })
    expect(res.body.content.signaturesRedacted).toBe(true)
  })

  it.each(writes)('come with %s for a key that has read', async (_, scope, write) => {
    const res = await write({ key: apiKey(scope, 'read') })
    expect(res.body.content.signaturesRedacted).toBeUndefined()
    expect(res.body.content.request.userOpJson).toEqual(userOpJson)
  })

  it.each(writes)('come with %s for a session', async (_, __, write) => {
    const res = await write({ as: alice.address })
    expect(res.body.content.signaturesRedacted).toBeUndefined()
    expect(res.body.content.request.userOpJson).toEqual(userOpJson)
  })

  it('leave the stored ones in place', async () => {
    await update({ key: apiKey('sign') })
    expect(stored().signatures).toEqual([ARRAY])
    expect(stored().request.userOpJson).toEqual(userOpJson)
  })

  it('are not in the answers that carry no request', async () => {
    const key = apiKey('manage')
    stored().isCancelled = true
    expect(exposes(await act('cascade', { key }))).toBe(false)
    expect(exposes(await invoke('multisig-requests/[id]', { method: 'DELETE', key, query: { id: ID } }))).toBe(false)
  })

  it('include the UserOp signature on reads by anyone else', async () => {
    for (const res of [await read(), await read(mallory.address), await list(mallory.address)]) {
      expect(exposes(res)).toBe(false)
      expect(res.body.content[0].request.userOpJson.signature).toBe('0x')
    }
    expect((await read(alice.address)).body.content[0].request.userOpJson.signature).toBe(USER_OP)
  })
})
