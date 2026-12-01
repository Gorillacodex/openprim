import type { JobEnvelope, JobRegistry, DispatchOpts } from './index.js'

/** Minimal `DurableObjectState` alarm surface used by the runner. */
export type DurableObjectAlarmContext = {
  setAlarm(scheduledTime: number | Date): Promise<void>
  getAlarm(): Promise<number | null>
}

export const REARM_DELAY_MS = 1500

/**
 * Alarm-driven job runner — `nudge()` ensures an alarm is pending; `alarm()` drains one unit per tick and re-arms (in
 * `finally`) at `nextDueAt()`: by default `REARM_DELAY_MS` from now while any backlog remains. A subclass whose backlog
 * holds work due later overrides `nextDueAt()` with the earliest due time, so the object sleeps until then instead of
 * waking every `REARM_DELAY_MS` to find nothing due (and sleeps for good when it returns null).
 */
export abstract class JobRunnerDO<E> {
  constructor(
    protected readonly ctx: DurableObjectAlarmContext,
    protected readonly registry: JobRegistry<E>,
    protected readonly env: E,
    protected readonly dispatchOpts?: DispatchOpts<E>,
  ) {}

  /**
   * Idempotent wake. With no argument: sets `setAlarm(now)` only when none is already pending. With `at`: makes sure an
   * alarm is pending no later than `at` (sets it when none is pending or the pending one is later; never moves it later).
   */
  async nudge(at?: number | Date): Promise<void> {
    const pending = await this.ctx.getAlarm()
    if (at === undefined) {
      if (pending != null) return
      await this.ctx.setAlarm(Date.now())
      return
    }
    const target = typeof at === 'number' ? at : at.getTime()
    if (pending != null && pending <= target) return
    await this.ctx.setAlarm(target)
  }

  protected abstract pullNext(): Promise<JobEnvelope | null>
  protected abstract hasBacklog(): Promise<boolean>

  /** When the next alarm is due (epoch ms), or null for none. Default: `REARM_DELAY_MS` from now while any backlog remains. */
  protected async nextDueAt(): Promise<number | null> {
    return (await this.hasBacklog()) ? Date.now() + REARM_DELAY_MS : null
  }

  async alarm(): Promise<void> {
    try {
      const work = await this.pullNext()
      if (work) {
        await this.registry.dispatch(this.env, work, this.dispatchOpts)
      }
    } finally {
      const next = await this.nextDueAt()
      if (next != null) {
        await this.ctx.setAlarm(Math.max(next, Date.now()))
      }
    }
  }
}
