import { SCHEDULE_EXECUTED_SENTINEL, type FoundSchedule } from './scheduleLookup'

// Its delay has passed and it has not run yet.
export const isScheduleReady = ({ readyAt }: FoundSchedule, now: bigint): boolean =>
  readyAt !== SCHEDULE_EXECUTED_SENTINEL && readyAt <= now

// How the queue list, Inbox and overview word a request's timelock schedule. An
// unconfirmed one may belong to an identical request (see scheduleLookup.ts).
export const scheduleLabel = ({ readyAt, confirmed }: FoundSchedule, now: bigint): string => {
  if (readyAt === SCHEDULE_EXECUTED_SENTINEL) return confirmed ? 'Executed through the timelock' : 'May be executed'
  const prefix = confirmed ? 'Scheduled' : 'May be scheduled'
  if (readyAt <= now) return `${prefix} — ready to execute`
  return `${prefix} — executable after ${new Date(Number(readyAt) * 1000).toLocaleString()}`
}
