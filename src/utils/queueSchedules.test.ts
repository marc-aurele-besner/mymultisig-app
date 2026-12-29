// Run with `bun test src/utils`.
import type { PublicClient } from 'viem'

import { readSchedules, type ScheduleRow } from './queueSchedules'

describe('readSchedules', () => {
  // A wallet address can be saved on several chains, and its queue holds the
  // requests of all of them.
  it('leaves out a request of another chain without reading this one', async () => {
    const row = { id: 'other', request: { chainId: 1 }, signatures: [], ownerSigners: [] } as unknown as ScheduleRow
    const unread = {} as PublicClient
    expect(await readSchedules(unread, 11155111, '0x1111111111111111111111111111111111111111', [row])).toEqual({})
  })
})
