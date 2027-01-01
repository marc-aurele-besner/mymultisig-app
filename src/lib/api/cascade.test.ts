let mockWhere: unknown
jest.mock('../db/neon', () => ({
  getDb: () => ({
    // One candidate, so the cascade goes on to its update. A UserOp has no
    // schedule, so no chain is read (scheduledCascade.test.ts covers those).
    select: () => ({
      from: () => ({
        where: async () => [{ id: 'other', request: { chainId: 11155111, mode: 'userop' }, signatures: [], ownerSigners: [] }]
      })
    }),
    update: () => ({
      set: () => ({
        where: (where: unknown) => {
          mockWhere = where
          return { returning: async () => [] }
        }
      })
    })
  })
}))

import { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'

import {
  cascadeInvalidate,
  cascadePredicate,
  CascadeScope,
  CascadeTrigger,
  requestWithoutBlob,
  triggerFromState
} from './cascade'

const dialect = new PgDialect()
const render = (...args: Parameters<typeof cascadePredicate>) => dialect.sqlToQuery(cascadePredicate(...args))

const source = (txnNonce: string | null) => ({ id: 'src', multiSigAddress: '0xabc', txnNonce, request: {} })

describe('cascadePredicate', () => {
  it('cancels every other request after an execution, pinned or not', () => {
    for (const trigger of ['executed', 'failed'] as const) {
      expect(render(source('7'), trigger, '3').sql).toBe('TRUE')
      expect(render(source(null), trigger, '3').sql).toBe('TRUE')
    }
  })

  it('compares pinned nonces numerically on a pinned reset', () => {
    const { sql, params } = render(source('10'), 'reset', '3')
    expect(sql).toContain('::numeric')
    expect(sql).toContain('> $1::numeric')
    expect(params).toEqual(['10'])
    expect(sql).not.toContain('IS NULL')
  })

  it('cancels unpinned requests and pinned ones above the wallet nonce on an unpinned cancel', () => {
    const { sql, params } = render(source(null), 'cancelled', '9')
    expect(sql).toContain('"txn_nonce" is null')
    expect(sql).toContain('::numeric')
    expect(params).toEqual(['9'])
  })

  it('treats a non-numeric stored nonce as unpinned', () => {
    const { sql } = render(source('abc'), 'reset', '4')
    expect(sql).toContain('"txn_nonce" is null')
  })
})

// Splits a rendered clause at the AND / OR operators that sit outside every
// inner pair of parentheses, once the pair and() puts around the whole is gone.
const topLevel = (clause: string) => {
  const body = clause.slice(1, -1)
  const terms: string[] = []
  const operators: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '(') depth++
    if (body[i] === ')') depth--
    const operator = depth === 0 ? /^ (and|or) /i.exec(body.slice(i)) : null
    if (operator) {
      terms.push(body.slice(start, i))
      operators.push(operator[1].toLowerCase())
      start = i + operator[0].length
    }
  }
  terms.push(body.slice(start))
  return { terms, operators }
}

describe('cascadeInvalidate WHERE clause', () => {
  const triggers: CascadeTrigger[] = ['executed', 'failed', 'reset', 'cancelled']
  const cases = triggers.flatMap((trigger) => [null, '7'].map((txnNonce) => ({ trigger, txnNonce })))

  it.each(cases)('keeps every condition in force ($trigger, nonce $txnNonce)', async ({ trigger, txnNonce }) => {
    await cascadeInvalidate(source(txnNonce), trigger, 3, { chainId: null, includeUntagged: false })
    const { terms, operators } = topLevel(dialect.sqlToQuery(mockWhere as SQL).sql)

    expect(operators).toEqual(Array(6).fill('and'))
    expect(terms.slice(0, 6)).toEqual([
      'LOWER("multisig_requests"."multi_sig_address") = LOWER($1)',
      '"multisig_requests"."is_active" = $2',
      '"multisig_requests"."is_executed" = $3',
      '"multisig_requests"."is_cancelled" = $4',
      '("multisig_requests"."id") <> $5',
      `("multisig_requests"."request"->>'mode') IS DISTINCT FROM 'userop'`
    ])
    expect(terms[6]).toBe(dialect.sqlToQuery(cascadePredicate(source(txnNonce), trigger, '3')).sql.replace(/\$1/, '$6'))
  })

  const scopes: CascadeScope[] = [
    { chainId: 1, includeUntagged: false },
    { chainId: 1, includeUntagged: true }
  ]

  it.each(scopes)('adds the chain as one more condition (untagged rows: $includeUntagged)', async (scope) => {
    for (const { trigger, txnNonce } of cases) {
      await cascadeInvalidate(source(txnNonce), trigger, 3, scope)
      const { terms, operators } = topLevel(dialect.sqlToQuery(mockWhere as SQL).sql)

      expect(operators).toEqual(Array(7).fill('and'))
      expect(terms[6]).toContain("->>'chainId')")
    }
  })
})

describe('requestWithoutBlob', () => {
  it('empties the combined blob and keeps the rest of the request', () => {
    const { sql, params } = dialect.sqlToQuery(requestWithoutBlob())
    expect(sql).toBe('"multisig_requests"."request" || \'{"signatures":""}\'::jsonb')
    expect(params).toEqual([])
  })
})

describe('triggerFromState', () => {
  const base = { isExecuted: false, isSuccessful: false, isCancelled: false, signatures: ['0xsig'] }

  it('derives the trigger from the stored request', () => {
    expect(triggerFromState({ ...base, isExecuted: true, isSuccessful: true })).toBe('executed')
    expect(triggerFromState({ ...base, isExecuted: true })).toBe('failed')
    expect(triggerFromState({ ...base, isCancelled: true })).toBe('cancelled')
    expect(triggerFromState({ ...base, signatures: [] })).toBe('reset')
  })

  it('refuses a live request that still holds signatures', () => {
    expect(triggerFromState(base)).toBeNull()
  })
})
