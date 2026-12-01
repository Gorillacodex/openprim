import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { findViolations } from '../tools/check-ui-engine-boundary.mjs'

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'ui-engine-boundary-'))
  for (const [relativePath, contents] of Object.entries(files)) {
    const path = join(root, relativePath)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, contents)
  }
  return root
}

test('rejects root, raw engine, and legacy engine-specific imports', () => {
  const root = fixture({
    'packages/fixture/src/demo.ts': [
      "import { Button } from '@openprim/ui-primitives'",
      "import * as Dialog from '@radix-ui/react-dialog'",
      "import { TextInput } from '@astryxdesign/core/TextInput'",
      "import { Tabs } from '@openprim/ui-primitives/Tabs'",
    ].join('\n'),
  })
  try {
    const violations = findViolations(root)
    assert.equal(violations.length, 4)
    assert.deepEqual(
      violations.map((v) => v.specifier),
      [
        '@openprim/ui-primitives',
        '@radix-ui/react-dialog',
        '@astryxdesign/core/TextInput',
        '@openprim/ui-primitives/Tabs',
      ],
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('allows selected engine leaves, independent capabilities, Astryx CSS, and ui-primitives internals', () => {
  const root = fixture({
    'packages/fixture/src/demo.ts': [
      "import { Button } from '@openprim/ui-primitives/radix'",
      "import { TextInput } from '@openprim/ui-primitives/astryx'",
      "import { DirectionProvider } from '@openprim/ui-primitives/direction'",
      "import { EditorWidget } from '@openprim/ui-primitives/editor-widget'",
      "import { QueryBoundary } from '@openprim/ui-primitives/QueryBoundary'",
      "import '@astryxdesign/core/astryx.css'",
    ].join('\n'),
    'packages/ui-primitives/src/internal.ts': "import * as Dialog from '@radix-ui/react-dialog'\nexport * from '@astryxdesign/core'",
  })
  try {
    assert.deepEqual(findViolations(root), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
