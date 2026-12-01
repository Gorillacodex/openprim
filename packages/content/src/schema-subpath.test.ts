import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as schemaLeaf from './schema.js'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  exports: Record<string, { types: string; import: string }>
}
const tsdownConfig = readFileSync(new URL('../tsdown.config.ts', import.meta.url), 'utf8')

describe('@openprim/content/schema subpath', () => {
  it('is exported with types and import conditions and built as its own entry', () => {
    expect(pkg.exports['./schema']).toMatchObject({ types: './dist/schema.d.ts', import: './dist/schema.js' })
    expect(tsdownConfig).toContain("'src/schema.ts'")
  })

  it('carries contentSchema without the rest of the barrel', () => {
    expect(schemaLeaf.contentSchema).toBeDefined()
    expect(Object.keys(schemaLeaf.contentSchema).length).toBeGreaterThan(0)
  })
})
