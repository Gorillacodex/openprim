import { sql } from 'drizzle-orm'
import { check, customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { base64, binary } from './values.js'

const bytea = customType<{ data: Uint8Array; driverData: unknown }>({
  dataType() { return 'bytea' },
  toDriver(value) { return sql`decode(${base64(value)}, 'base64')` },
  fromDriver(value) { return binary(value) },
})
export const uploadStorageObjects = pgTable('upload_storage_object', {
  namespace: text('namespace').notNull(), key: text('key').notNull(), body: bytea('body').notNull(),
  size: integer('size').notNull(), etag: text('etag').notNull(), contentType: text('content_type'), cacheControl: text('cache_control'),
  customMetadata: jsonb('custom_metadata').$type<Record<string,string>>().notNull().default({}),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true, precision: 3 }).notNull().default(sql`clock_timestamp()`),
}, table => [
  primaryKey({ columns: [table.namespace, table.key] }),
  index('upload_storage_object_cursor_idx').on(table.namespace, sql`${table.key} COLLATE "C"`),
  check('upload_storage_object_identity_ck', sql`${table.namespace} ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' AND length(${table.key}) BETWEEN 1 AND 512 AND octet_length(${table.key}) <= 2048`),
  check('upload_storage_object_bytes_ck', sql`${table.size} BETWEEN 0 AND 16777216 AND octet_length(${table.body}) = ${table.size} AND ${table.etag} ~ '^[a-f0-9]{64}$'`),
  check('upload_storage_object_headers_ck', sql`(${table.contentType} IS NULL OR length(${table.contentType}) BETWEEN 1 AND 256) AND (${table.cacheControl} IS NULL OR length(${table.cacheControl}) BETWEEN 1 AND 512)`),
  check('upload_storage_object_metadata_ck', sql`jsonb_typeof(${table.customMetadata}) = 'object' AND octet_length(${table.customMetadata}::text) <= 16384 AND NOT jsonb_path_exists(${table.customMetadata}, '$.* ? (@.type() != "string")')`),
])
export const postgresStorageSchema = { uploadStorageObjects }
export type PostgresStorageSchema = typeof postgresStorageSchema
