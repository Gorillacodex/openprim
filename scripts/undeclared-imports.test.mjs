import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { undeclaredImports } from '../tools/undeclared-imports.mjs'

test('finds what the built files import and the manifest leaves out', () => {
  const dist = mkdtempSync(join(tmpdir(), 'openprim-imports-'))
  try {
    mkdirSync(join(dist, 'nested'))
    writeFileSync(join(dist, 'index.js'), [
      "import { a } from 'dependency/sub'",
      "import { b } from './nested/chunk.js'",
      "import { createHash } from 'node:crypto'",
      "import { DurableObject } from 'cloudflare:workers'",
      "import { self } from '@openprim/example/other'",
      "const lazy = () => import('@scope/lazy/entry')",
      '// import "only-in-a-comment"',
    ].join('\n'))
    writeFileSync(join(dist, 'index.d.ts'), [
      '/// <reference types="node" />',
      "import type { Peer } from 'peer'",
      "import { Schema } from '@scope/types'",
      "export declare const value: import('inline-type').Value",
    ].join('\n'))
    writeFileSync(join(dist, 'nested', 'chunk.js'), "export { c } from '@scope/lazy'")
    writeFileSync(join(dist, 'index.js.map'), "import 'only-in-a-map'")

    const manifest = {
      name: '@openprim/example',
      dependencies: { dependency: '^1.0.0' },
      peerDependencies: { peer: '^1.0.0', '@types/node': '>=20' },
      devDependencies: { '@scope/types': '^1.0.0' },
    }
    assert.deepEqual(undeclaredImports(dist, manifest), [
      { name: '@scope/types', files: ['index.d.ts'] },
      { name: 'inline-type', files: ['index.d.ts'] },
      { name: '@scope/lazy', files: ['index.js', join('nested', 'chunk.js')] },
    ])
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
})
