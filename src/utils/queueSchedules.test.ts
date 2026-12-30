// Run with `bun test src/utils`.
import type { PublicClient } from 'viem'

import { readSchedules, scheduleHashAt, type ScheduleRow } from './queueSchedules'

const WALLET = '0x1111111111111111111111111111111111111111'

describe('readSchedules', () => {
  // A wallet address can be saved on several chains, and its queue holds the
  // requests of all of them.
  it('leaves out a request of another chain without reading this one', async () => {
    const row = { id: 'other', request: { chainId: 1 }, signatures: [], ownerSigners: [] } as unknown as ScheduleRow
    const unread = {} as PublicClient
    expect(await readSchedules(unread, 11155111, WALLET, [row])).toEqual({})
  })

  const call = { to: WALLET, value: '0', data: '0x', txnGas: '35000', signatures: '' }
  const row = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, request: { ...call, ...extra }, signatures: [], ownerSigners: [] }) as unknown as ScheduleRow
  const rows = [
    row('bad-address', { to: '0x1234' }),
    row('no-data', { data: undefined }),
    row('scheduled', { txnNonce: '2' }),
    row('ordinary', { txnNonce: '3' })
  ]
  const scheduledHash = scheduleHashAt({
    chainId: 11155111,
    wallet: WALLET,
    name: 'Test',
    version: '0.5.3',
    args: rows[2]!.request
  })(2n)

  const client = (down = false) =>
    ({
      multicall: async ({ contracts }: { contracts: { functionName: string; args?: unknown[] }[] }) => {
        if (contracts[0]!.functionName === 'name')
          return ['Test', '0.5.3', 5n, 60n].map((result) => ({ status: 'success', result }))
        if (down) throw new Error('rpc down')
        return contracts.map((contract) => (contract.args![0] === scheduledHash ? 100n : 0n))
      }
    }) as unknown as PublicClient

  it('returns the schedules beside rows that cannot be hashed', async () => {
    const found = await readSchedules(client(), 11155111, WALLET, rows)
    expect(Object.keys(found)).toEqual(['scheduled'])
    expect(found.scheduled).toMatchObject({ nonce: 2n, readyAt: 100n })
  })

  it('still throws when the chain cannot be read', async () => {
    await expect(readSchedules(client(true), 11155111, WALLET, rows)).rejects.toThrow('rpc down')
  })
})
