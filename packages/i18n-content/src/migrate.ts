/** Idempotent DDL for locale and translation storage. */
import { sql } from 'drizzle-orm'
import type { Querier, Schema } from '@platform-modules/db'

export const i18nContentMigrationSql = `
CREATE TABLE IF NOT EXISTS languages (
  code          text PRIMARY KEY,
  name_native   text,
  name_english  text,
  direction     text,
  search_config text,
  is_active     boolean NOT NULL,
  is_default    boolean NOT NULL DEFAULT false,
  sort_order    integer NOT NULL DEFAULT 0,
  created_at    timestamptz(3) NOT NULL DEFAULT NOW(),
  updated_at    timestamptz(3) NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS languages_one_default_uq
  ON languages (is_default) WHERE is_default = true;
CREATE INDEX IF NOT EXISTS languages_active_sort_idx ON languages (is_active, sort_order);
CREATE TABLE IF NOT EXISTS translation_value (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type     text NOT NULL,
  entity_id       text NOT NULL,
  field_key       text NOT NULL,
  locale          text NOT NULL REFERENCES languages(code),
  value           text NOT NULL,
  source_hash     text NOT NULL DEFAULT '',
  manual_override boolean NOT NULL DEFAULT false,
  model_id        text,
  status          text NOT NULL DEFAULT 'OK',
  translated_at   timestamptz(3),
  created_at      timestamptz(3) NOT NULL DEFAULT NOW(),
  updated_at      timestamptz(3) NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS tv_entity_field_locale_uq
  ON translation_value (entity_type, entity_id, field_key, locale);
CREATE INDEX IF NOT EXISTS tv_entity_locale_idx
  ON translation_value (entity_type, entity_id, locale);
CREATE INDEX IF NOT EXISTS tv_locale_status_idx
  ON translation_value (locale, status);
CREATE INDEX IF NOT EXISTS tv_entity_field_locale_val_idx
  ON translation_value (entity_type, field_key, locale, value) WHERE length(value) <= 512;
`.trim()

function migrationStatements(): string[] {
  return i18nContentMigrationSql
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

export async function pushSchema<S extends Schema>(db: Querier<S>): Promise<void> {
  for (const statement of migrationStatements()) {
    await db.execute(sql.raw(statement))
  }
}
