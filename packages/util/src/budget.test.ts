import { describe, expect, expectTypeOf, it } from 'vitest'
import { BudgetExceededError, createBudget, isBudgetExceededError, type Budget } from './budget.js'

function thrownBy(act: () => unknown): unknown {
  try { act() } catch (error) { return error }
  throw new Error('expected a throw')
}

describe('createBudget', () => {
  it('counts uses up to the limit, then refuses with every fact of the refusal', () => {
    const budget = createBudget({ scope: 'POST /orders', limits: { database: 2, mail: 5 } })
    budget.charge('database')
    budget.charge('database')
    budget.charge('mail', 3)
    const error = thrownBy(() => budget.charge('database'))
    expect(error).toBeInstanceOf(BudgetExceededError)
    expect(error).toMatchObject({
      name: 'BudgetExceededError', code: 'BUDGET_EXCEEDED', resource: 'database', limit: 2, used: 2, requested: 1, scope: 'POST /orders',
    })
    expect(budget.used('mail')).toBe(3)
    expect(budget.remaining('mail')).toBe(2)
  })

  it('counts nothing when it refuses, so a smaller amount that still fits is accepted', () => {
    const budget = createBudget({ limits: { mail: 5 } })
    budget.charge('mail', 3)
    expect(thrownBy(() => budget.charge('mail', 3))).toMatchObject({ limit: 5, used: 3, requested: 3, scope: undefined })
    expect(budget.used('mail')).toBe(3)
    budget.charge('mail', 2)
    expect(budget.remaining('mail')).toBe(0)
    expect(isBudgetExceededError(thrownBy(() => budget.charge('mail')))).toBe(true)
  })

  it('refuses every use of a resource limited to 0', () => {
    const budget = createBudget({ limits: { mail: 0 } })
    expect(thrownBy(() => budget.charge('mail'))).toMatchObject({ code: 'BUDGET_EXCEEDED', limit: 0, used: 0, requested: 1 })
  })

  it('stays exact at the largest safe integer', () => {
    const budget = createBudget({ limits: { bytes: Number.MAX_SAFE_INTEGER } })
    budget.charge('bytes', Number.MAX_SAFE_INTEGER - 1)
    expect(isBudgetExceededError(thrownBy(() => budget.charge('bytes', 2)))).toBe(true)
    budget.charge('bytes')
    expect(budget.remaining('bytes')).toBe(0)
  })

  it.each(['mial', '', 'constructor', '__proto__', 'toString', undefined, null, [['mail']], Symbol('mail')])(
    'throws on the unknown resource %s instead of letting the use through',
    (resource) => {
      const budget = createBudget({ limits: { mail: 5 } })
      for (const act of [
        () => budget.charge(resource as never),
        () => budget.used(resource as never),
        () => budget.remaining(resource as never),
      ]) {
        const error = thrownBy(act)
        expect(error).toBeInstanceOf(RangeError)
        expect(isBudgetExceededError(error)).toBe(false)
      }
      expect(budget.snapshot()).toEqual({ mail: 0 })
    },
  )

  it.each([0, -1, 1.5, NaN, Infinity, -Infinity, 2 ** 53, '1', null, 1n])('throws on the amount %s and counts nothing', (amount) => {
    const budget = createBudget({ limits: { mail: 5 } })
    const error = thrownBy(() => budget.charge('mail', amount as never))
    expect(error).toBeInstanceOf(RangeError)
    expect(isBudgetExceededError(error)).toBe(false)
    expect(budget.used('mail')).toBe(0)
  })

  it.each([-1, 1.5, NaN, Infinity, 2 ** 53, '5', null, undefined])('refuses the limit %s when the budget is created', (limit) => {
    expect(() => createBudget({ limits: { database: 1, mail: limit as never } })).toThrow(RangeError)
  })

  it.each([undefined, null, 5, 'mail', [['mail']]])('refuses %s in place of the record of limits', (limits) => {
    expect(() => createBudget({ limits: limits as never })).toThrow(TypeError)
  })

  it('refuses a scope that is not a string', () => {
    expect(() => createBudget({ scope: 7 as never, limits: { mail: 1 } })).toThrow(TypeError)
  })

  it('reads only the own properties of the limits', () => {
    const limits = Object.assign(Object.create({ inherited: 5 }) as { inherited: number }, { mail: 1 })
    const budget = createBudget({ limits })
    expect(() => budget.charge('inherited')).toThrow(RangeError)
    budget.charge('mail')
    expect(budget.used('mail')).toBe(1)
  })

  it('meters a resource whose own name is __proto__ like any other', () => {
    const budget = createBudget({ limits: JSON.parse('{"__proto__":1}') as Record<string, number> })
    budget.charge('__proto__')
    expect(isBudgetExceededError(thrownBy(() => budget.charge('__proto__')))).toBe(true)
    expect(Object.entries(budget.snapshot())).toEqual([['__proto__', 1]])
  })

  it('keeps the limits it was created with when the host changes its record', () => {
    const limits = { mail: 1 }
    const budget = createBudget({ limits })
    limits.mail = 100
    expect(budget.remaining('mail')).toBe(1)
    budget.charge('mail')
    expect(thrownBy(() => budget.charge('mail'))).toMatchObject({ limit: 1 })
  })

  it('keeps two budgets with the same limits apart', () => {
    const limits = { mail: 1 }
    const first = createBudget({ limits })
    const second = createBudget({ limits })
    first.charge('mail')
    expect(second.remaining('mail')).toBe(1)
  })

  it('snapshots every resource as a frozen plain copy that later charges do not change', () => {
    const budget = createBudget({ limits: { database: 1, mail: 5 } })
    budget.charge('mail', 2)
    const snapshot = budget.snapshot()
    budget.charge('mail')
    expect(JSON.stringify(snapshot)).toBe('{"database":0,"mail":2}')
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(budget.snapshot()).toEqual({ database: 0, mail: 3 })
  })

  it('takes resource names only from the keys of the limits, so a misspelt one does not compile', () => {
    const budget = createBudget({ limits: { database: 1, mail: 5 } })
    expectTypeOf(budget.charge).parameter(0).toEqualTypeOf<'database' | 'mail'>()
    expectTypeOf(budget.used).parameter(0).toEqualTypeOf<'database' | 'mail'>()
    expectTypeOf(budget.remaining).parameter(0).toEqualTypeOf<'database' | 'mail'>()
    expectTypeOf(budget.snapshot()).toEqualTypeOf<Readonly<Record<'database' | 'mail', number>>>()
    // A helper that needs one resource takes any budget that has it, and no budget that lacks it.
    expectTypeOf<Budget<'database' | 'mail'>>().toExtend<Budget<'mail'>>()
    expectTypeOf<Budget<'database'>>().not.toExtend<Budget<'mail'>>()
    expectTypeOf<Budget<'mail'>>().not.toExtend<Budget<'database' | 'mail'>>()
    expectTypeOf<Budget<'mail'>>().not.toExtend<Budget<string>>()
  })
})

describe('run', () => {
  it('charges, then calls the action and returns its result', async () => {
    const budget = createBudget({ limits: { mail: 5 } })
    expect(budget.run('mail', () => budget.used('mail'))).toBe(1)
    await expect(budget.run('mail', async () => budget.used('mail'), 3)).resolves.toBe(4)
  })

  it('does not call the action when the charge is refused', () => {
    const budget = createBudget({ limits: { mail: 1 } })
    let calls = 0
    const send = () => { calls += 1 }
    expect(isBudgetExceededError(thrownBy(() => budget.run('mail', send, 2)))).toBe(true)
    expect(() => budget.run('mail', send, NaN)).toThrow(RangeError)
    expect(() => budget.run('mial' as never, send)).toThrow(RangeError)
    expect(calls).toBe(0)
  })

  it('leaves a failed action charged and passes its error on', async () => {
    const budget = createBudget({ limits: { mail: 2 } })
    const failure = new Error('mail service unavailable')
    expect(thrownBy(() => budget.run('mail', () => { throw failure }))).toBe(failure)
    await expect(budget.run('mail', () => Promise.reject(failure))).rejects.toBe(failure)
    expect(budget.remaining('mail')).toBe(0)
  })
})

describe('concurrent work in one request', () => {
  type Act = (budget: Budget<'upload'>, action: () => Promise<void>) => Promise<void>
  const forms: [string, Act][] = [
    ['charge', (budget, action) => { budget.charge('upload'); return action() }],
    ['run', (budget, action) => budget.run('upload', action)],
  ]
  it.each(forms)('starts no more actions than the limit while the first ones are still pending (%s)', async (_form, act) => {
    const budget = createBudget({ limits: { upload: 3 } })
    let finish: () => void = () => undefined
    const pending = new Promise<void>((resolve) => { finish = resolve })
    let started = 0
    let refused = 0
    const upload = async () => {
      await Promise.resolve()
      await act(budget, () => { started += 1; return pending })
    }
    const work = Array.from({ length: 10 }, () => upload().catch((error: unknown) => {
      if (!isBudgetExceededError(error)) throw error
      refused += 1
    }))
    await new Promise((resolve) => setImmediate(resolve))
    expect({ started, refused, used: budget.used('upload') }).toEqual({ started: 3, refused: 7, used: 3 })
    finish()
    await Promise.all(work)
    expect({ started, refused, used: budget.used('upload') }).toEqual({ started: 3, refused: 7, used: 3 })
  })
})

describe('isBudgetExceededError', () => {
  const fields = {
    name: 'BudgetExceededError', code: 'BUDGET_EXCEEDED', message: 'refused', resource: 'mail', limit: 1, used: 1, requested: 1, scope: 'POST /orders',
  }

  it('accepts the error of another copy of the module, with or without a scope', () => {
    expect(isBudgetExceededError(fields)).toBe(true)
    expect(isBudgetExceededError({ ...fields, scope: undefined })).toBe(true)
  })

  it.each([
    null, undefined, 'BUDGET_EXCEEDED', new Error('BUDGET_EXCEEDED'), { ...fields, name: 'Error' }, { ...fields, code: 'OTHER' },
    { ...fields, message: undefined }, { ...fields, resource: undefined }, { ...fields, limit: '1' }, { ...fields, used: undefined },
    { ...fields, requested: null }, { ...fields, scope: 7 },
  ])('rejects the look-alike %#', (value) => {
    expect(isBudgetExceededError(value)).toBe(false)
  })
})
