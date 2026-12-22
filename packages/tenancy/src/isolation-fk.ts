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

/**
 * The key under which a scoped query with `$withCache({ tag })` stores its result, one for each tenant.
 * Use it as the tag of a query you build around a scoped one, too.
 * Clear it with `db.$cache.invalidate({ tags: tenantCacheTag(tenantId, tag) })`.
 */
export function tenantCacheTag(tenantId: string, tag: string): string {
  return JSON.stringify([tenantId, tag])
}

type CacheConfig = false | { tag?: string }
type ConflictNothing = { where?: SQL }
type ConflictUpdate = { set: object; where?: SQL; targetWhere?: SQL; setWhere?: SQL }
type Method = (...args: unknown[]) => unknown

/** They return the query, and none of them adds rows the tenant condition does not cover. */
const queryMethods = new Set(['$dynamic', 'for', 'groupBy', 'having', 'limit', 'offset', 'orderBy', 'returning'])

/** They run the query or turn it into SQL. Drizzle calls `getSQL` and `getSelectedFields` on a query inside another one. */
const resultMethods = new Set(['as', 'catch', 'execute', 'finally', 'getSQL', 'getSelectedFields', 'then', 'toSQL'])

/** They run a prepared query. A Neon batch calls the last two. */
const preparedMethods = new Set(['execute', 'isResponseInArrayMode', 'mapResult'])

/**
 * Shows only the members `expose` returns and throws for the rest. The empty object keeps the prototype, so Drizzle
 * still recognises the query, and holds nothing to read or change.
 */
function guard(
  source: object,
  tenantId: string,
  expose: (name: string, call: Method, value: unknown) => unknown,
): object {
  return new Proxy(Object.freeze(Object.create(Object.getPrototypeOf(source) as object | null) as object), {
    has: (_empty, name) => Reflect.has(source, name),
    get(_empty, name) {
      const value: unknown = Reflect.get(source, name, source)
      // Drizzle also asks for names a query does not have, such as `shouldOmitSQLParens`.
      if (value === undefined || typeof name === 'symbol' || value === Reflect.get(Object.prototype, name)) return value
      const call: Method = (...args) => Reflect.apply(value as Method, source, args)
      return expose(name, call, value) ?? scopeViolation(tenantId, `"${name}" is not available on a scoped query`)
    },
  })
}

function guardPrepared(prepared: object, tenantId: string): object {
  return guard(prepared, tenantId, (name, call) => {
    if (preparedMethods.has(name)) return call
    if (name !== 'getQuery') return undefined
    return () => {
      const query = call() as { params: unknown[] }
      return { ...query, params: [...query.params] }
    }
  })
}

function guardQuery(query: object, tenantId: string, tenantCol: TenantColumn): object {
  const guarded = (next: unknown) => guardQuery(next as object, tenantId, tenantCol)
  return guard(query, tenantId, (name, call, value) => {
    if (resultMethods.has(name)) return call
    if (queryMethods.has(name)) return (...args: unknown[]) => guarded(call(...args))
    switch (name) {
      case '_':
        return { selectedFields: (value as { selectedFields: unknown }).selectedFields }
      case 'prepare':
      case '_prepare':
        return (...args: unknown[]) => guardPrepared(call(...args) as object, tenantId)
      case 'where':
        return (condition?: SQL) => guarded(call(tenantCondition(tenantCol, tenantId, condition)))
      case '$withCache':
        // Drizzle uses the tag as the whole key, so two tenants with one tag would read each other's rows.
        return (config?: CacheConfig) =>
          guarded(call(config && config.tag != null ? { ...config, tag: tenantCacheTag(tenantId, config.tag) } : config))
      case 'onConflictDoNothing':
        return (config?: ConflictNothing) =>
          guarded(call(config?.where ? { ...config, where: bracketed(config.where) } : config))
      case 'onConflictDoUpdate':
        // The conflicting row can belong to another tenant, so the update needs the tenant condition too.
        return (config: ConflictUpdate) => {
          const propertyKey = tenantPropertyKey(tenantCol.table, tenantCol.name, tenantId)
          assertTenantUnchanged(config.set, propertyKey, tenantCol.name, tenantId)
          return guarded(call({
            ...config,
            ...(config.targetWhere && { targetWhere: bracketed(config.targetWhere) }),
            ...(config.where
              ? { where: tenantCondition(tenantCol, tenantId, config.where) }
              : { setWhere: tenantCondition(tenantCol, tenantId, config.setWhere) }),
          }))
        }
      default:
        return undefined
    }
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
          return guardQuery(scoped, tenantId, tenantCol)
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
          return guardQuery(scoped, tenantId, tenantCol)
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
          return guardQuery(scoped, tenantId, tenantCol)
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
          return guardQuery(builder.values(stamped as InferInsertModel<TTable>), tenantId, tenantCol)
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
          return guardQuery(scoped, tenantId, tenantCol)
        },
      }
    },
    delete<TTable extends Table>(table: TTable) {
      assertRegistered(table, registered, tenantId)
      const tenantCol = findTenantColumn(table, columnName, tenantId)
      const builder = q.delete(table)
      const scoped = builder.where(eq(tenantCol, tenantId))
      return guardQuery(scoped, tenantId, tenantCol)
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
