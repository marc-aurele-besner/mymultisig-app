// Registering a bot. The route, the session cookie, the admin check and the
// neon-http driver run for real; only the HTTP call to Neon, the Telegram API
// and the session wrapper are faked.

import type { NextApiRequest, NextApiResponse } from 'next'

import { setSession } from '../auth/siwe'

// The real wrapper pulls in modules this Jest setup cannot resolve.
jest.mock('../api/middleware', () => ({
  withSession: (route: (req: unknown, res: unknown, verified: string) => unknown) => (req: unknown, res: unknown) =>
    route(req, res, require('../auth/siwe').getVerifiedAddress(req))
}))

jest.mock('./telegramApi', () => ({
  TelegramApiError: class extends Error {},
  telegramApi: async (method: string) => {
    mockTelegramCalls.push(method)
    return method === 'getMe' ? { ok: true, result: { id: 42, username: 'msig_bot' } } : { ok: true, result: true }
  }
}))

const mockTelegramCalls: string[] = []

const ADMIN = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'

type Statement = { query: string; params: unknown[] }

// The columns of telegram_installations, in the order the driver reads them.
const ROW = [
  '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  'msig_bot',
  '42',
  'token',
  'secret',
  '0x1111111111111111111111111111111111111111',
  't',
  '2026-01-01 00:00:00+00',
  '2026-01-01 00:00:00+00'
]

// is_active is described as a boolean (type 16), every other column as text (25).
const result = (rows: unknown[][]) => ({
  command: 'SELECT',
  rowCount: rows.length,
  fields: ROW.map((_, i) => ({ name: `column${i}`, dataTypeID: i === 6 ? 16 : 25 })),
  rows
})

// Every HTTP request sent to the database, each holding its statements. Neon
// runs the statements of one request in one transaction.
let requests: Statement[][] = []
let failure: string | null = null

const fakeNeon = async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body) as Statement | { queries: Statement[] }
  const statements = 'queries' in body ? body.queries : [body]
  requests.push(statements)
  if (failure != null) return new Response(JSON.stringify({ message: failure }), { status: 400 })
  const results = statements.map(({ query }) => result(query.startsWith('insert') ? [ROW] : []))
  return new Response(JSON.stringify('queries' in body ? { results } : results[0]), { status: 200 })
}

// The route reads ADMIN_ADDRESSES when it loads, so each load starts afresh.
const loadRoute = (admins: string) => {
  jest.resetModules()
  process.env.ADMIN_ADDRESSES = admins
  require('@neondatabase/serverless').neonConfig.fetchFunction = fakeNeon
  return require('../../pages/api/telegram/installations').default
}

const sessionCookie = (address: string) => {
  let cookies: string[] = []
  const res = { getHeader: () => cookies, setHeader: (_name: string, value: string[]) => (cookies = value) }
  setSession(res as unknown as NextApiResponse, address)
  return cookies[0].split(';')[0].replace('siwe-session=', '')
}

let bodyReads = 0

const call = async (method: 'GET' | 'POST', wallet = ADMIN, admins = ADMIN) => {
  const sent: { status?: number; body?: any } = {}
  const res = {
    setHeader: () => res,
    status: (status: number) => {
      sent.status = status
      return res
    },
    json: (body: unknown) => {
      sent.body = body
      return res
    }
  }
  const req = {
    method,
    headers: { host: 'mymultisig.app' },
    cookies: { 'siwe-session': sessionCookie(wallet) },
    get body() {
      bodyReads += 1
      return { token: '42:abcdefghijklmnopqrstuvwxyz' }
    }
  }
  await loadRoute(admins)(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return sent
}

const install = () => call('POST')

beforeAll(() => {
  process.env.SESSION_SECRET = 'test-session-secret'
  process.env.DATABASE_URL = 'postgresql://user:password@db.invalid/app'
  process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64')
})

beforeEach(() => {
  requests = []
  failure = null
  bodyReads = 0
  mockTelegramCalls.length = 0
})

describe('POST /api/telegram/installations', () => {
  it('deactivates the previous bot and inserts the new one in one transaction', async () => {
    const sent = await install()

    expect(sent.status).toBe(201)
    expect(sent.body.installation).toMatchObject({ botUsername: 'msig_bot', isActive: true, hasToken: true })
    expect(requests).toHaveLength(1)
    expect(requests[0].map(({ query }) => query.split(' ')[0])).toEqual(['update', 'insert'])
    expect(requests[0][0].query).toContain('where "telegram_installations"."is_active" = $')
  })

  it('fails the request when the database refuses the transaction', async () => {
    failure = 'duplicate key value violates unique constraint "idx_telegram_installations_active"'

    await expect(install()).rejects.toThrow()
    expect(requests).toHaveLength(1)
  })
})

describe('only admins can register the bot', () => {
  it.each([
    ['a wallet that is not an admin', OTHER, ADMIN],
    ['any wallet when ADMIN_ADDRESSES is empty', ADMIN, '']
  ])('refuses %s before anything else happens', async (_, wallet, admins) => {
    const sent = await call('POST', wallet, admins)

    expect(sent.status).toBe(403)
    expect(sent.body).toEqual({ error: expect.any(String) })
    expect(bodyReads).toBe(0)
    expect(mockTelegramCalls).toEqual([])
    expect(requests).toEqual([])
  })

  it.each([
    [ADMIN, true],
    [OTHER, false]
  ])('tells %s on GET whether it can install: %s', async (wallet, canInstall) => {
    const sent = await call('GET', wallet)

    expect(sent.status).toBe(200)
    expect(sent.body).toEqual({ installations: [], canInstall })
    expect(requests[0][0].params).toContain(wallet)
  })
})
