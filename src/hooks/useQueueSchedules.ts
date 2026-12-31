import { useCallback, useEffect, useState } from 'react'
import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { useConfig } from 'wagmi'
import { getPublicClient } from 'wagmi/actions'

import { readSchedules, type ScheduleRow } from '../utils/queueSchedules'
import { SCHEDULE_EXECUTED_SENTINEL, type FoundSchedule } from '../utils/scheduleLookup'

export type ScheduleQueue = { chainId: number; address: string; rows: ScheduleRow[] }

const nowSeconds = () => BigInt(Math.floor(Date.now() / 1000))

// The timelock schedules of queued requests, by request id: one cached read per
// wallet however many rows it has, refreshed every 30s. `now` moves on when
// the next schedule becomes ready.
const useQueueSchedules = (queues: ScheduleQueue[]) => {
  const config = useConfig()
  const combine = useCallback(
    (results: UseQueryResult<Record<string, FoundSchedule>>[]): Record<string, FoundSchedule> =>
      Object.assign({}, ...results.map((result) => result.data)),
    []
  )
  const schedules = useQueries({
    queries: queues.map(({ chainId, address, rows }) => ({
      queryKey: [
        'queueSchedules',
        chainId,
        address.toLowerCase(),
        rows.map((row) => [row.id, row.request.scheduledNonce ?? '', row.signatures.length])
      ],
      enabled: rows.length > 0,
      staleTime: 30_000,
      refetchInterval: 30_000,
      retry: 1,
      queryFn: async () => {
        const client = getPublicClient(config, { chainId })
        return client == null ? {} : readSchedules(client, chainId, address as `0x${string}`, rows)
      }
    })),
    combine
  })

  const [now, setNow] = useState(nowSeconds)
  useEffect(() => {
    const current = nowSeconds()
    setNow(current)
    const next = Object.values(schedules)
      .map((schedule) => schedule.readyAt)
      .filter((readyAt) => readyAt > current && readyAt !== SCHEDULE_EXECUTED_SENTINEL)
      .sort((a, b) => (a < b ? -1 : 1))[0]
    if (next == null) return
    // setTimeout overflows past about 24 days.
    const handle = setTimeout(() => setNow(nowSeconds()), Math.min(Number(next - current) * 1000, 2 ** 31 - 1))
    return () => clearTimeout(handle)
  }, [schedules, now])

  return { schedules, now }
}

// A schedule that appears while a queue is on screen consumed a nonce, so what
// the server said about the other requests' signatures is out of date.
export const useReloadOnSchedule = (schedules: Record<string, FoundSchedule>, reload: () => unknown) => {
  const scheduled = Object.keys(schedules)
    .filter((id) => schedules[id]!.confirmed)
    .sort()
    .join()
  useEffect(() => {
    if (scheduled !== '') void reload()
    // Only a change in what is scheduled: reload is not a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduled])
}

export default useQueueSchedules
