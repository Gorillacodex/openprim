import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const invalidRampNamespace = /--openprim-color-(?:neutral|accent|success|warning|danger|info)-(?:a?\d+|contrast)/g

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) return sourceFiles(path)
    if (!/\.tsx?$/.test(name) || /\.(?:test|sr\.test)\.tsx?$/.test(name)) return []
    return [path]
  })
}

describe('ui-primitives token namespace', () => {
  it('uses primitive ramp variables, never the nonexistent semantic+ramp namespace', () => {
    const violations = sourceFiles(sourceRoot).flatMap((path) => {
      const matches = readFileSync(path, 'utf8').match(invalidRampNamespace) ?? []
      return matches.map((match) => `${path.replace(sourceRoot, 'src')}: ${match}`)
    })
    expect(violations).toEqual([])
  })
})
