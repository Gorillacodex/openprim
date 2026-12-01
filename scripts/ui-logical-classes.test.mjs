import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const physical = [
  'pl-8',
  'pr-2',
  'ml-0',
  'rtl:!mr-2',
  'focus:-left-2',
  '-right-1',
  'border-l',
  'md:border-r-2',
  'text-left',
  'text-right!',
]
const logical = [
  'ps-8',
  'pe-2',
  'ms-0',
  'rtl:!me-2',
  'focus:-start-2',
  '-end-1',
  'border-s',
  'md:border-e-2',
  'text-start',
  'text-end!',
]
const cases = [
  {
    extension: 'tsx',
    rule: 'openprim-ui-logical-classes',
    render: (classes) => `<span className="${classes}" />`,
  },
  {
    extension: 'ts',
    rule: 'openprim-ui-logical-classes-ts',
    render: (classes) => `\`${classes}\``,
  },
]

for (const { extension, rule, render } of cases) {
  test(`UI direction rule distinguishes physical and logical classes in ${extension}`, () => {
    const root = mkdtempSync(join(tmpdir(), 'ui-logical-classes-'))
    try {
      const source = join(root, 'packages', 'ui-primitives', 'src')
      const file = join(source, `example.${extension}`)
      const config = fileURLToPath(new URL(`../.slopgate/rules/ast/${rule}.yml`, import.meta.url))
      mkdirSync(source, { recursive: true })
      const run = (classes) => {
        writeFileSync(file, `export const classes = [${classes.map(render).join(', ')}]`)
        return spawnSync('ast-grep', ['scan', '--json=compact', '--rule', config, 'packages/ui-primitives/src'], {
          cwd: root,
          encoding: 'utf8',
        })
      }

      const rejected = run(physical)
      assert.equal(rejected.status, 1, rejected.error?.message ?? rejected.stderr)
      assert.deepEqual(JSON.parse(rejected.stdout).map(({ text }) => text).sort(), [...physical].sort())
      const accepted = run(logical)
      assert.equal(accepted.status, 0, accepted.error?.message ?? accepted.stderr)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}
