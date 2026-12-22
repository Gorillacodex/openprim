import type { JobEnvelope, JobRegistry, DispatchOpts } from './index.js'

/** Minimal `DurableObjectState` alarm surface used by the runner. */
export type DurableObjectAlarmContext = {
  setAlarm(scheduledTime: number | Date): Promise<void>
  getAlarm(): Promise<number | null>
}

/** The delay before the next tick while backlog remains. The default back-off starts from it. */
export const REARM_DELAY_MS = 1500

/** The longest delay of the default back-off, while tick after tick finds nothing ready. */
export const REARM_MAX_DELAY_MS = 60_000

/**
 * Alarm-driven job runner. `nudge()` ensures an alarm is pending. `alarm()` drains one unit per tick and re-arms in
 * `finally` using `nextDueAt()`. By default this is `REARM_DELAY_MS` from now while backlog remains, backing off to
 * `REARM_MAX_DELAY_MS` while nothing is ready. Subclasses can return the earliest due time to wake exactly then, or
 * null when no follow-up alarm is needed. A wake that `nudge()` displaced is armed again whatever `nextDueAt()` returns.
 */
export abstract class JobRunnerDO<E> {
  #alarmUpdates = Promise.resolve()
  /** Ticks in a row whose `pullNext()` returned null. In memory only, so eviction restarts the back-off. */
  #idleTicks = 0
  /**
   * Times of the alarms that a no-argument `nudge()`, or arming one of these times again, displaced. `alarm()` arms the
   * earliest again until it has passed. In memory only: an eviction while an earlier alarm is pending falls back to
   * `hasBacklog()`.
   */
  readonly #displaced = new Set<number>()
  /** The last re-arm from `nextDueAt()`. It is not remembered when displaced: the next tick asks `nextDueAt()` again. */
  #ownAlarm: number | undefined
  /** When the last tick ended. In memory only, so the first `nudge()` after an eviction is not held back. */
  #lastTickAt = -Infinity

  constructor(
    protected readonly ctx: DurableObjectAlarmContext,
    protected readonly registry: JobRegistry<E>,
    protected readonly env: E,
    protected readonly dispatchOpts?: DispatchOpts<E>,
  ) {}

  /**
   * With no argument, ensure an alarm is pending. With `at`, ensure it is pending by that time.
   * Use `nudge(Date.now())` to advance a future alarm when newly queued work is ready immediately.
   *
   * With the default `nextDueAt()` and `runNext()`, no argument also brings a backed-off alarm forward to now, or to
   * `REARM_DELAY_MS` after the last tick when that is later, so frequent calls wake no more often than a flat re-arm. The
   * stored alarm does not say who set it, so any alarm more than `REARM_DELAY_MS` and at most `REARM_MAX_DELAY_MS`
   * away counts as backed off, one from `nudge(at)` included. Unless this instance re-armed it itself, the tick then arms
   * the displaced time again, also when `hasBacklog()` is false, which costs at most one extra wake. That time is held in
   * memory: an eviction while an earlier alarm is pending falls back to `hasBacklog()`.
   */
  async nudge(at?: number | Date): Promise<void> {
    const target = typeof at === 'number' ? at : at?.getTime()
    return this.#scheduleAlarm(target)
  }

  #scheduleAlarm(target?: number, keepDisplaced = target === undefined): Promise<void> {
    const update = this.#alarmUpdates.then(async () => {
      const pending = await this.ctx.getAlarm()
      let soonest = Date.now()
      if (pending != null) {
        if (target === undefined ? !this.#isBackedOff(pending) : pending <= target) return
        if (keepDisplaced && pending !== this.#ownAlarm) this.#displaced.add(pending)
        soonest = Math.max(soonest, this.#lastTickAt + REARM_DELAY_MS)
      }
      await this.ctx.setAlarm(target ?? soonest)
    })
    // The caller receives any failure. Later updates still run.
    this.#alarmUpdates = update.catch(() => undefined)
    return update
  }

  /** Whether the default back-off applies. An own `runNext()` does not report idle ticks; an own `nextDueAt()` decides itself. */
  #backsOff(): boolean {
    return this.nextDueAt === JobRunnerDO.prototype.nextDueAt && this.runNext === JobRunnerDO.prototype.runNext
  }

  /** Judged from the stored time alone, so it also holds on a new instance after eviction. */
  #isBackedOff(pending: number): boolean {
    const wait = pending - Date.now()
    return this.#backsOff() && wait > REARM_DELAY_MS && wait <= REARM_MAX_DELAY_MS
  }

  /** The next unit of work that is ready, or null when none is. */
  protected abstract pullNext(): Promise<JobEnvelope | null>
  /** Whether any work remains, work due later included: the default `nextDueAt()` stops waking once this is false. */
  protected abstract hasBacklog(): Promise<boolean>

  /**
   * When the next alarm is due (epoch ms), or null for none. Default, while any backlog remains: `REARM_DELAY_MS` from
   * now, doubled for each tick in a row that found nothing ready, up to `REARM_MAX_DELAY_MS`. So work due later can
   * start that much late. Override it with the earliest due time to be exact.
   */
  protected async nextDueAt(): Promise<number | null> {
    if (!(await this.hasBacklog())) {
      this.#idleTicks = 0
      return null
    }
    const delay = this.#backsOff() ? Math.min(REARM_DELAY_MS * 2 ** this.#idleTicks, REARM_MAX_DELAY_MS) : REARM_DELAY_MS
    return Date.now() + delay
  }

  /** Execute one unit of work. Override when the worker manages its own claim and result. */
  protected async runNext(): Promise<void> {
    const idleTicks = this.#idleTicks
    this.#idleTicks = 0 // work that is found, and a throw, end the run of idle ticks
    const work = await this.pullNext()
    if (work) {
      await this.registry.dispatch(this.env, work, this.dispatchOpts)
    } else {
      this.#idleTicks = idleTicks + 1
    }
  }

  async alarm(): Promise<void> {
    // Only what has passed before the tick: work due while it runs still needs its wake.
    for (const at of this.#displaced) if (at <= Date.now()) this.#displaced.delete(at)
    try {
      await this.runNext()
    } finally {
      this.#lastTickAt = Date.now()
      // Before nextDueAt(), which may throw. An alarm set during this tick is displaced in turn.
      if (this.#displaced.size > 0) await this.#scheduleAlarm(Math.min(...this.#displaced), true)
      const next = await this.nextDueAt()
      if (next != null) {
        this.#ownAlarm = Math.max(next, Date.now())
        await this.#scheduleAlarm(this.#ownAlarm)
      }
    }
  }
}
