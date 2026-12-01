import { it, expect, vi } from 'vitest'
import { createJobRegistry } from './index.js'
import { JobRunnerDO, REARM_DELAY_MS, type DurableObjectAlarmContext } from './do-runner.js'
import type { JobEnvelope } from './index.js'

type Env = Record<string, never>

function okSchema() {
  return {
    '~standard': {
      version: 1 as const,
      vendor: 'test',
      validate: (value: unknown) => ({ value: value as { n: number } }),
    },
  }
}

function fakeCtx(): DurableObjectAlarmContext & { alarmAt: () => number | null } {
  let alarm: number | null = null
  return {
    setAlarm: vi.fn(async (ts: number | Date) => {
      alarm = typeof ts === 'number' ? ts : ts.getTime()
    }),
    getAlarm: vi.fn(async () => alarm),
    alarmAt: () => alarm,
  }
}

class TestRunner extends JobRunnerDO<Env> {
  constructor(
    ctx: DurableObjectAlarmContext,
    registry: ReturnType<typeof createJobRegistry<Env>>,
    private queue: JobEnvelope[],
  ) {
    super(ctx, registry, {})
  }

  protected async pullNext(): Promise<JobEnvelope | null> {
    return this.queue.shift() ?? null
  }

  protected async hasBacklog(): Promise<boolean> {
    return this.queue.length > 0
  }
}

it('nudge sets alarm when none pending', async () => {
  const ctx = fakeCtx()
  const registry = createJobRegistry<Env>()
  const runner = new TestRunner(ctx, registry, [])
  await runner.nudge()
  expect(ctx.setAlarm).toHaveBeenCalledOnce()
  expect(ctx.alarmAt()).toBeTypeOf('number')
})

it('nudge is no-op when alarm already pending', async () => {
  const ctx = fakeCtx()
  await ctx.setAlarm(Date.now() + 5000)
  const registry = createJobRegistry<Env>()
  const runner = new TestRunner(ctx, registry, [])
  await runner.nudge()
  expect(ctx.setAlarm).toHaveBeenCalledOnce()
})

it('alarm re-arms when backlog remains', async () => {
  const ctx = fakeCtx()
  const registry = createJobRegistry<Env>()
  registry.register('a', okSchema(), async () => {})
  const runner = new TestRunner(ctx, registry, [
    { type: 'a', payload: { n: 1 } },
    { type: 'a', payload: { n: 2 } },
  ])
  const before = Date.now()
  await runner.alarm()
  expect(ctx.setAlarm).toHaveBeenCalledOnce()
  const scheduled = ctx.alarmAt()!
  expect(scheduled).toBeGreaterThanOrEqual(before + REARM_DELAY_MS - 50)
})

it('alarm does not re-arm when backlog is drained', async () => {
  const ctx = fakeCtx()
  const registry = createJobRegistry<Env>()
  registry.register('solo', okSchema(), async () => {})
  const runner = new TestRunner(ctx, registry, [{ type: 'solo', payload: { n: 1 } }])
  await runner.alarm()
  expect(ctx.setAlarm).not.toHaveBeenCalled()
})

it('alarm re-arms in finally when handler throws and backlog remains', async () => {
  const ctx = fakeCtx()
  const registry = createJobRegistry<Env>()
  registry.register('boom', okSchema(), async () => {
    throw new Error('transient')
  })
  const runner = new TestRunner(ctx, registry, [
    { type: 'boom', payload: { n: 1 } },
    { type: 'boom', payload: { n: 2 } },
  ])
  await expect(runner.alarm()).rejects.toThrow('transient')
  expect(ctx.setAlarm).toHaveBeenCalledOnce()
})

class DueRunner extends TestRunner {
  constructor(
    ctx: DurableObjectAlarmContext,
    registry: ReturnType<typeof createJobRegistry<Env>>,
    queue: JobEnvelope[],
    private due: number | null,
  ) {
    super(ctx, registry, queue)
  }

  protected override async nextDueAt(): Promise<number | null> {
    return this.due
  }
}

it('nudge(at) sets the alarm for a future due time, not now', async () => {
  const ctx = fakeCtx()
  const runner = new TestRunner(ctx, createJobRegistry<Env>(), [])
  const at = Date.now() + 3_600_000
  await runner.nudge(at)
  expect(ctx.alarmAt()).toBe(at)
})

it('nudge(at) moves a pending alarm earlier, never later', async () => {
  const ctx = fakeCtx()
  const runner = new TestRunner(ctx, createJobRegistry<Env>(), [])
  const later = Date.now() + 3_600_000
  await runner.nudge(later)
  await runner.nudge(later + 60_000)
  expect(ctx.alarmAt()).toBe(later)
  await runner.nudge(later - 60_000)
  expect(ctx.alarmAt()).toBe(later - 60_000)
  expect(ctx.setAlarm).toHaveBeenCalledTimes(2)
})

it('keeps the earliest due time when nudges overlap', async () => {
  const ctx = fakeCtx()
  const runner = new TestRunner(ctx, createJobRegistry<Env>(), [])
  const early = Date.now() + 60_000
  await Promise.all([runner.nudge(new Date(early)), runner.nudge(early + 60_000)])
  expect(ctx.alarmAt()).toBe(early)
})

it('continues scheduling after an alarm write fails', async () => {
  const ctx = fakeCtx()
  vi.mocked(ctx.setAlarm).mockRejectedValueOnce(new Error('storage unavailable'))
  const runner = new TestRunner(ctx, createJobRegistry<Env>(), [])
  const at = Date.now() + 60_000
  await expect(runner.nudge(at)).rejects.toThrow('storage unavailable')
  await runner.nudge(at)
  expect(ctx.alarmAt()).toBe(at)
})

it('preserves an earlier nudge while an alarm computes its next due time', async () => {
  const ctx = fakeCtx()
  let computingDue!: () => void
  const computing = new Promise<void>((resolve) => { computingDue = resolve })
  let finishDue!: (due: number) => void
  const due = new Promise<number>((resolve) => { finishDue = resolve })
  class PausedRunner extends TestRunner {
    protected override async nextDueAt(): Promise<number> {
      computingDue()
      return due
    }
  }
  const runner = new PausedRunner(ctx, createJobRegistry<Env>(), [])
  const early = Date.now() + 60_000
  const alarm = runner.alarm()
  await computing
  await runner.nudge(early)
  finishDue(early + 60_000)
  await alarm
  expect(ctx.alarmAt()).toBe(early)
})

it('with nextDueAt, alarm re-arms at the backlog\'s due time instead of polling every REARM_DELAY_MS', async () => {
  const ctx = fakeCtx()
  const registry = createJobRegistry<Env>()
  registry.register('a', okSchema(), async () => {})
  const due = Date.now() + 3_600_000
  const runner = new DueRunner(ctx, registry, [{ type: 'a', payload: { n: 1 } }], due)
  await runner.alarm()
  expect(ctx.setAlarm).toHaveBeenCalledOnce()
  expect(ctx.alarmAt()).toBe(due)
})

it('with nextDueAt returning null, alarm does not re-arm', async () => {
  const ctx = fakeCtx()
  const registry = createJobRegistry<Env>()
  registry.register('a', okSchema(), async () => {})
  const runner = new DueRunner(ctx, registry, [{ type: 'a', payload: { n: 1 } }, { type: 'a', payload: { n: 2 } }], null)
  await runner.alarm()
  expect(ctx.setAlarm).not.toHaveBeenCalled()
})

it('a due time already past re-arms at once', async () => {
  const ctx = fakeCtx()
  const registry = createJobRegistry<Env>()
  registry.register('a', okSchema(), async () => {})
  const before = Date.now()
  const runner = new DueRunner(ctx, registry, [{ type: 'a', payload: { n: 1 } }], before - 10_000)
  await runner.alarm()
  expect(ctx.alarmAt()).toBeGreaterThanOrEqual(before)
  expect(ctx.alarmAt()).toBeLessThan(before + REARM_DELAY_MS)
})
