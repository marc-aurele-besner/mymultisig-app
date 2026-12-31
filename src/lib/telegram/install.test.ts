// Registering a bot. The route and the neon-http driver run for real; only the
// HTTP call to Neon and the Telegram API are faked.

import { neonConfig } from '@neondatabase/serverless'
import type { NextApiRequest, NextApiResponse } from 'next'

import handler from '../../pages/api/telegram/installations'

jest.mock('../api/middleware', () => ({
  withSession: (route: (req: unknown, res: unknown, verified: string) => unknown) => (req: unknown, res: unknown) =>
    route(req, res, '0x1111111111111111111111111111111111111111')
}))

jest.mock('./telegramApi', () => ({
  TelegramApiError: class extends Error {},
  telegramApi: async (method: string) =>
    method === 'getMe' ? { ok: true, result: { id: 42, username: 'msig_bot' } } : { ok: true, result: true }
}))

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

neonConfig.fetchFunction = async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body) as Statement | { queries: Statement[] }
  const statements = 'queries' in body ? body.queries : [body]
  requests.push(statements)
  if (failure != null) return new Response(JSON.stringify({ message: failure }), { status: 400 })
  const results = statements.map(({ query }) => result(query.startsWith('insert') ? [ROW] : []))
  return new Response(JSON.stringify('queries' in body ? { results } : results[0]), { status: 200 })
}

const install = async () => {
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
    method: 'POST',
    headers: { host: 'mymultisig.app' },
    body: { token: '42:abcdefghijklmnopqrstuvwxyz' }
  }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return sent
}

beforeAll(() => {
  process.env.DATABASE_URL = 'postgresql://user:password@db.invalid/app'
  process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64')
})

beforeEach(() => {
  requests = []
  failure = null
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
