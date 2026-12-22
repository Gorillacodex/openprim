/**
 * When a job runner or an alarm wakes next: at its earliest due time, at a steady pace while there is work, and not at
 * all while there is none. Pure functions: the host reads the clock and its sources, and sets the alarm.
 */

/** Epoch milliseconds or a Date. */
export type WakeTime = number | Date

/** What one source of work holds after a pass. A source that cannot say reports `undefined` instead. */
export type WakeReport =
  /** Has work due now, or did work in this pass. */
  | { readonly state: 'active' }
  /** Holds nothing due yet. The first pending item is due at `dueAt`. */
  | { readonly state: 'scheduled'; readonly dueAt: WakeTime }
  /** Holds no pending work at all. */
  | { readonly state: 'empty' }

export interface NextWakeInput {
  readonly now: WakeTime
  /** The longest wait while there is work, or while a source cannot say. */
  readonly periodMs: number
  /** One entry per source of work. */
  readonly sources: readonly (WakeReport | undefined)[]
  /** A safety wake for when every source is empty. Without it an empty owner does not wake. */
  readonly maxIdleMs?: number | undefined
}

export interface HeldRetryInput {
  /** When the work was first blocked. A time after `now` counts as just blocked. */
  readonly heldSince: WakeTime
  readonly now: WakeTime
  /** The first wait, and the shortest. */
  readonly baseMs: number
  /** The longest wait. */
  readonly maxMs: number
  /** When the work expires. */
  readonly deadlineAt?: WakeTime | undefined
}

/** The state a host keeps for a retry between wakes. */
export interface StoredRetry {
  /** The attempts already made. */
  readonly attempts: number
  /** When the next attempt may run. */
  readonly eligibleAt: WakeTime
}

export type RetryGate =
  | { readonly due: true; readonly attempts: number }
  | { readonly due: false; readonly attempts: number; readonly eligibleAt: number }

export type JobWakeErrorCode = 'JOB_WAKE_INVALID_INPUT'

/** An input that is missing, not finite or out of range. `field` names it. */
export class JobWakeError extends Error {
  override readonly name = 'JobWakeError'
  constructor(readonly code: JobWakeErrorCode, readonly field: string) {
    super(`${code}: ${field}`)
  }
}

export function isJobWakeError(error: unknown): error is JobWakeError {
  if (!error || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'JobWakeError' && value.code === 'JOB_WAKE_INVALID_INPUT' && typeof value.field === 'string'
}

/** Workers refuse an alarm time of 0 or less, and name 2189 as the last year they support. */
const FIRST_ALARM_MS = 1
const LAST_ALARM_MS = Date.UTC(2189, 0, 1)

/**
 * The next wake in epoch milliseconds, or null when none is needed. It is the earliest `dueAt`, never before `now`, and
 * at most `periodMs` away while any source is active or cannot say, or when the list has no sources. When every source
 * is empty the answer is `now + maxIdleMs`, or null without it.
 */
export function nextWakeAt(input: NextWakeInput): number | null {
  object(input, 'input')
  const now = clock(input.now)
  const periodMs = interval(input.periodMs, 'periodMs')
  const maxIdleMs = input.maxIdleMs === undefined ? undefined : interval(input.maxIdleMs, 'maxIdleMs')
  if (!Array.isArray(input.sources)) invalid('sources')

  // No sources is no proof of idleness.
  let pending = input.sources.length === 0
  let earliest: number | undefined
  // Every report is checked before any of them decides, so a bad one is refused wherever it stands.
  for (const [index, report] of input.sources.entries()) {
    const field = `sources[${index}]`
    // Null is outside the type, but it says no more than undefined does.
    if (report === undefined || report === null) {
      pending = true
      continue
    }
    object(report, field)
    switch (report.state) {
      case 'active':
        pending = true
        break
      case 'scheduled': {
        const dueAt = instant(report.dueAt, `${field}.dueAt`)
        earliest = earliest === undefined ? dueAt : Math.min(earliest, dueAt)
        break
      }
      case 'empty':
        break
      default:
        invalid(field)
    }
  }

  const due = earliest === undefined ? Infinity : Math.max(now, earliest)
  if (pending) return alarmTime(Math.min(now + periodMs, due))
  if (due !== Infinity) return alarmTime(due)
  return maxIdleMs === undefined ? null : alarmTime(now + maxIdleMs)
}

/**
 * How many milliseconds to wait before looking at blocked work again: as long as it has been blocked so far, at least
 * `baseMs` and at most `maxMs`, so each wait is about twice the last with no counter to store. The wait ends at the
 * deadline at the latest. 0 means the deadline has passed: settle the work instead of waiting again.
 */
export function heldRetryDelayMs(input: HeldRetryInput): number {
  object(input, 'input')
  const now = clock(input.now)
  const heldMs = now - instant(input.heldSince, 'heldSince')
  const baseMs = interval(input.baseMs, 'baseMs')
  const maxMs = interval(input.maxMs, 'maxMs')
  if (maxMs < baseMs) invalid('maxMs')
  const deadlineAt = input.deadlineAt === undefined ? LAST_ALARM_MS : Math.min(instant(input.deadlineAt, 'deadlineAt'), LAST_ALARM_MS)
  return Math.max(0, Math.min(Math.max(baseMs, heldMs), maxMs, deadlineAt - now))
}

/**
 * Whether a stored retry may run now. Ask on every wake of an alarm that also serves other work: until `eligibleAt` the
 * stored retry stays as it is, so it neither runs early nor waits longer. With nothing stored the work may run.
 */
export function retryGate(stored: StoredRetry | null | undefined, now: WakeTime): RetryGate {
  const nowMs = clock(now)
  if (stored === undefined || stored === null) return { due: true, attempts: 0 }
  object(stored, 'stored')
  const { attempts } = stored
  if (!Number.isSafeInteger(attempts) || attempts < 0) invalid('attempts')
  const eligibleAt = instant(stored.eligibleAt, 'eligibleAt')
  return nowMs < eligibleAt ? { due: false, attempts, eligibleAt: alarmTime(eligibleAt) } : { due: true, attempts }
}

/** A time an alarm accepts. Rounded up, since a runtime that drops the fraction would wake before the work is due. */
function alarmTime(ms: number): number {
  return Math.min(LAST_ALARM_MS, Math.max(FIRST_ALARM_MS, Math.ceil(ms)))
}

function instant(value: unknown, field: string): number {
  const ms = value instanceof Date ? value.getTime() : value
  if (typeof ms !== 'number' || !Number.isFinite(ms)) invalid(field)
  return ms
}

/** The current time. No alarm can follow a clock past the last alarm time. */
function clock(value: unknown): number {
  const now = instant(value, 'now')
  if (now > LAST_ALARM_MS) invalid('now')
  return now
}

function interval(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) invalid(field)
  return value
}

function object(value: unknown, field: string): void {
  if (!value || typeof value !== 'object') invalid(field)
}

function invalid(field: string): never {
  throw new JobWakeError('JOB_WAKE_INVALID_INPUT', field)
}
