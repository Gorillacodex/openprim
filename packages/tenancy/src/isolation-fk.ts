import {
  and,
  eq,
  getTableColumns,
  sql,
  type InferInsertModel,
  type SQL,
  type Table,
} from 'drizzle-orm'
import type { Querier } from '@openprim/db'
import {
  ScopeViolationError,
  type IsolationAdapter,
  type ScopedInsertValues,
  type ScopedQuerier,
} from './index.js'

export type FkIsolationConfig<C extends string = 'tenant_id'> = {
  column?: C
  tables: readonly Table[]
}

function scopeViolation(tenantId: string, reason: string): never {
  throw new ScopeViolationError(reason, tenantId)
}

function assertRegistered(
  table: Table,
  registered: ReadonlySet<Table>,
  tenantId: string,
): void {
  if (!registered.has(table)) {
    scopeViolation(tenantId, 'table is not registered for tenant scoping')
  }
}

function findTenantColumn(table: Table, columnName: string, tenantId: string) {
  const columns = getTableColumns(table)
  for (const col of Object.values(columns)) {
    if (col.name === columnName) return col
  }
  scopeViolation(tenantId, `registered table is missing tenant column "${columnName}"`)
}

function tenantPropertyKey(table: Table, columnName: string, tenantId: string): string {
  const columns = getTableColumns(table)
  for (const [key, col] of Object.entries(columns)) {
    if (col.name === columnName) return key
  }
  scopeViolation(tenantId, `registered table is missing tenant column "${columnName}"`)
}

type TenantColumn = NonNullable<ReturnType<typeof findTenantColumn>>

function assertTenantUnchanged(
  patch: object,
  propertyKey: string,
  columnName: string,
  tenantId: string,
): void {
  if (Object.prototype.hasOwnProperty.call(patch, propertyKey)) {
    scopeViolation(
      tenantId,
      `cannot reassign the tenant column "${columnName}" through a scoped update`,
    )
  }
}

/** The brackets keep an `or` in the caller's raw SQL from binding looser than what stands next to it. */
function bracketed(condition: SQL): SQL {
  return sql`(${condition})`
}

function tenantCondition(tenantCol: TenantColumn, tenantId: string, condition?: SQL): SQL {
  const own = eq(tenantCol, tenantId)
  return condition ? and(own, bracketed(condition))! : own
}

type ConflictNothing = { where?: SQL }
type ConflictUpdate = { set: object; where?: SQL; targetWhere?: SQL; setWhere?: SQL }

/**
 * Every method that brings in rows the tenant condition does not cover. `from` is the one on an update;
 * `addSetOperators` is what the standalone `union(a, b)` and its siblings call.
 */
const joinProps = new Set([
  'innerJoin',
  'innerJoinLateral',
  'leftJoin',
  'leftJoinLateral',
  'rightJoin',
  'fullJoin',
  'crossJoin',
  'crossJoinLateral',
  'union',
  'unionAll',
  'except',
  'exceptAll',
  'intersect',
  'intersectAll',
  'addSetOperators',
  'from',
])

function guardBuilder(
  builder: object,
  tenantId: string,
  tenantCol: TenantColumn,
): object {
  return new Proxy(builder, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      // A subquery also exposes the table's columns, and a column may be named `from` or `union`.
      if (typeof value === 'function' && typeof prop === 'string' && joinProps.has(prop)) {
        scopeViolation(tenantId, `join shape "${prop}" cannot be proven tenant-scoped`)
      }
      if (prop === 'where' && typeof value === 'function') {
        return (condition?: SQL, ...rest: unknown[]) => {
          const merged = tenantCondition(tenantCol, tenantId, condition)
          const next = (value as (...a: unknown[]) => unknown).apply(target, [merged, ...rest])
          return typeof next === 'object' && next !== null
            ? guardBuilder(next as object, tenantId, tenantCol)
            : next
        }
      }
      if (prop === 'onConflictDoNothing' && typeof value === 'function') {
        return (config?: ConflictNothing) => {
          const next = config?.where ? { ...config, where: bracketed(config.where) } : config
          return guardBuilder((value as (c?: object) => object).call(target, next), tenantId, tenantCol)
        }
      }
      if (prop === 'onConflictDoUpdate' && typeof value === 'function') {
        // The conflicting row can belong to another tenant, so the update needs the tenant condition too.
        return (config: ConflictUpdate) => {
          const propertyKey = tenantPropertyKey(tenantCol.table, tenantCol.name, tenantId)
          assertTenantUnchanged(config.set, propertyKey, tenantCol.name, tenantId)
          const scoped = {
            ...config,
            ...(config.targetWhere && { targetWhere: bracketed(config.targetWhere) }),
            ...(config.where
              ? { where: tenantCondition(tenantCol, tenantId, config.where) }
              : { setWhere: tenantCondition(tenantCol, tenantId, config.setWhere) }),
          }
          return guardBuilder((value as (c: object) => object).call(target, scoped), tenantId, tenantCol)
        }
      }
      if (typeof value === 'function') {
        return (...args: unknown[]) => {
          const next = (value as (...a: unknown[]) => unknown).apply(target, args)
          return typeof next === 'object' && next !== null
            ? guardBuilder(next as object, tenantId, tenantCol)
            : next
        }
      }
      return value
    },
  })
}

function createScopeQuerier<
  S extends Record<string, unknown>,
  C extends string,
>(
  q: Querier<S>,
  tenantId: string,
  columnName: C,
  registered: ReadonlySet<Table>,
): ScopedQuerier<S, C> {
  return {
    select(...args: unknown[]) {
      const builder = q.select(...(args as Parameters<Querier<S>['select']>))
      return {
        from(table: Table, ...rest: unknown[]) {
          assertRegistered(table, registered, tenantId)
          const tenantCol = findTenantColumn(table, columnName, tenantId)
          const next = (builder.from as (t: Table, ...r: unknown[]) => object).call(
            builder,
            table,
            ...rest,
          )
          const scoped = (next as { where: (c: unknown) => object }).where(eq(tenantCol, tenantId))
          return guardBuilder(scoped, tenantId, tenantCol)
        },
      }
    },
    selectDistinct(...args: unknown[]) {
      const builder = q.selectDistinct(...(args as Parameters<Querier<S>['selectDistinct']>))
      return {
        from(table: Table, ...rest: unknown[]) {
          assertRegistered(table, registered, tenantId)
          const tenantCol = findTenantColumn(table, columnName, tenantId)
          const next = (builder.from as (t: Table, ...r: unknown[]) => object).call(
            builder,
            table,
            ...rest,
          )
          const scoped = (next as { where: (c: unknown) => object }).where(eq(tenantCol, tenantId))
          return guardBuilder(scoped, tenantId, tenantCol)
        },
      }
    },
    selectDistinctOn(...args: unknown[]) {
      const builder = q.selectDistinctOn(...(args as Parameters<Querier<S>['selectDistinctOn']>))
      return {
        from(table: Table, ...rest: unknown[]) {
          assertRegistered(table, registered, tenantId)
          const tenantCol = findTenantColumn(table, columnName, tenantId)
          const next = (builder.from as (t: Table, ...r: unknown[]) => object).call(
            builder,
            table,
            ...rest,
          )
          const scoped = (next as { where: (c: unknown) => object }).where(eq(tenantCol, tenantId))
          return guardBuilder(scoped, tenantId, tenantCol)
        },
      }
    },
    insert<TTable extends Table>(table: TTable) {
      assertRegistered(table, registered, tenantId)
      const tenantCol = findTenantColumn(table, columnName, tenantId)
      const propertyKey = tenantPropertyKey(table, columnName, tenantId)
      const builder = q.insert(table)
      return {
        values(
          values: ScopedInsertValues<TTable, C> | ScopedInsertValues<TTable, C>[],
        ) {
          const stamped = Array.isArray(values)
            ? values.map((row) => ({ ...row, [propertyKey]: tenantId }))
            : { ...values, [propertyKey]: tenantId }
          return guardBuilder(builder.values(stamped as InferInsertModel<TTable>), tenantId, tenantCol)
        },
      }
    },
    update<TTable extends Table>(table: TTable) {
      assertRegistered(table, registered, tenantId)
      const tenantCol = findTenantColumn(table, columnName, tenantId)
      const propertyKey = tenantPropertyKey(table, columnName, tenantId)
      const builder = q.update(table)
      return {
        set(patch: Partial<ScopedInsertValues<TTable, C>>) {
          assertTenantUnchanged(patch, propertyKey, columnName, tenantId)
          const next = builder.set(patch as Parameters<typeof builder.set>[0])
          const scoped = next.where(eq(tenantCol, tenantId))
          return guardBuilder(scoped, tenantId, tenantCol)
        },
      }
    },
    delete<TTable extends Table>(table: TTable) {
      assertRegistered(table, registered, tenantId)
      const tenantCol = findTenantColumn(table, columnName, tenantId)
      const builder = q.delete(table)
      const scoped = builder.where(eq(tenantCol, tenantId))
      return guardBuilder(scoped, tenantId, tenantCol)
    },
    get execute() {
      return scopeViolation(tenantId, 'escape hatch "execute" is not available on a scoped querier')
    },
    get $client() {
      return scopeViolation(tenantId, 'escape hatch "$client" is not available on a scoped querier')
    },
    get transaction() {
      return scopeViolation(tenantId, 'escape hatch "transaction" is not available on a scoped querier')
    },
  } as ScopedQuerier<S, C>
}

/**
 * Wraps a querier so that every statement carries the tenant filter for the rows of its main table.
 *
 * Use it for queries built with Drizzle's query builder. Use `runInTenant` from `@openprim/tenancy/isolation-rls`, with
 * a row-level security policy on each tenant table, for SQL you write yourself.
 */
export function createFkIsolation<
  S extends Record<string, unknown> = Record<string, never>,
  C extends string = 'tenant_id',
>(config: FkIsolationConfig<C>): IsolationAdapter<S, C> {
  const column = (config.column ?? 'tenant_id') as C
  const registered = new Set(config.tables)

  return {
    scopeQuerier(q, tenantId) {
      return createScopeQuerier(q, tenantId, column, registered)
    },
  }
}
