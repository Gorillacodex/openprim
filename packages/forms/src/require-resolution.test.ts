/// <reference types="node" />
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

describe('CommonJS resolution (drizzle-kit loads schema modules through require)', () => {
  it('resolves the @openprim/forms/store schema subpath under the require conditions', () => {
    const require = createRequire(import.meta.url)
    expect(require.resolve('@openprim/forms/store')).toMatch(/[\\/]dist[\\/]store\.js$/)
  })
})
