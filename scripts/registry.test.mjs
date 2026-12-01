import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('registry reflects manifest changes even when the package names are unchanged', () => {
  const root = mkdtempSync(join(tmpdir(), 'openprim-registry-'))
  try {
    const tool = join(root, 'tools', 'validate-registry.mjs')
    const registry = join(root, 'docs', 'registry.json')
    const manifest = join(root, 'packages', 'example', 'package.json')
    mkdirSync(join(root, 'tools'))
    mkdirSync(join(root, 'docs'))
    mkdirSync(join(root, 'packages', 'example'), { recursive: true })
    copyFileSync(new URL('../tools/validate-registry.mjs', import.meta.url), tool)

    const pkg = {
      name: '@openprim/example',
      version: '0.1.0',
      exports: { '.': './dist/index.js', './adapter': './dist/adapter.js', './private': null },
      dependencies: { lib: '^1.0.0' },
      peerDependencies: { driver: '^2.0.0' },
      peerDependenciesMeta: { driver: { optional: true } },
    }
    writeFileSync(manifest, JSON.stringify(pkg))
    const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' })
    const generate = () => {
      const result = run('--write')
      assert.equal(result.status, 0, result.stderr)
      return JSON.parse(readFileSync(registry, 'utf8')).modules[pkg.name]
    }

    assert.deepEqual(generate(), {
      version: '0.1.0',
      directory: 'packages/example',
      deps: ['lib'],
      peer: ['driver'],
      optional_peers: ['driver'],
      subpaths: [{ name: '.' }, { name: 'adapter' }],
    })
    assert.equal(run().status, 0)

    pkg.version = '0.2.0'
    pkg.exports = { './next': './dist/next.js' }
    pkg.dependencies = { replacement: '^1.0.0' }
    writeFileSync(manifest, JSON.stringify(pkg))
    const stale = run()
    assert.equal(stale.status, 1)
    assert.match(stale.stderr, /Run pnpm gen:registry/)
    const refreshed = generate()
    assert.equal(refreshed.version, '0.2.0')
    assert.deepEqual(refreshed.subpaths, [{ name: 'next' }])
    assert.deepEqual(refreshed.deps, ['replacement'])
    assert.equal(run().status, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
