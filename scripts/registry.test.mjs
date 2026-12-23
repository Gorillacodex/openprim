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
    writeFileSync(join(root, 'README.md'), '<!-- packages:start -->\n<!-- packages:end -->\n')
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

test('README lists the packages by family and keeps the text around them', () => {
  const root = mkdtempSync(join(tmpdir(), 'openprim-readme-'))
  try {
    const tool = join(root, 'tools', 'validate-registry.mjs')
    const readme = join(root, 'README.md')
    mkdirSync(join(root, 'tools'))
    mkdirSync(join(root, 'docs'))
    copyFileSync(new URL('../tools/validate-registry.mjs', import.meta.url), tool)
    const add = (name, description) => {
      mkdirSync(join(root, 'packages', name), { recursive: true })
      writeFileSync(join(root, 'packages', name, 'package.json'),
        JSON.stringify({ name: `@openprim/${name}`, version: '0.1.0', description, exports: './dist/index.js' }))
    }
    const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' })

    add('something-new', 'Costs $& more.')
    add('auth-react', 'React hooks for sign-in.')
    add('auth', 'Sign-in and sessions.')
    writeFileSync(readme, 'Before\n\n<!-- packages:start, generated -->\nold\n<!-- packages:end -->\n\nAfter\n')
    assert.equal(run('--write').status, 0)
    assert.equal(readFileSync(readme, 'utf8'), `Before

<!-- packages:start, generated -->

### Accounts and access

- [@openprim/auth](https://openprim.net/packages/auth): Sign-in and sessions.
- [@openprim/auth-react](https://openprim.net/packages/auth-react): React hooks for sign-in.

### Foundations

- [@openprim/something-new](https://openprim.net/packages/something-new): Costs $& more.

<!-- packages:end -->

After
`)
    assert.equal(run().status, 0)

    writeFileSync(readme, readFileSync(readme, 'utf8').replace('Sign-in and sessions.', 'Sign-in.'))
    const stale = run()
    assert.equal(stale.status, 1)
    assert.match(stale.stderr, /README\.md differs from the package manifests\. Run pnpm gen:registry/)

    writeFileSync(readme, 'No list\n')
    const missing = run('--write')
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /README\.md must have packages:start and packages:end/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
