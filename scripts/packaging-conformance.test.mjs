import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const script = resolve('tools/packaging-conformance.mjs')
const { GIT_DIR: _gitDir, GIT_WORK_TREE: _gitWorkTree, ...cleanGitEnv } = process.env

function run(root, command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: cleanGitEnv, ...options })
  assert.equal(result.status, 0, result.stderr)
  return result
}

function createFixture(version, fields = {}) {
  const root = mkdtempSync(join(tmpdir(), 'packaging-conformance-'))
  const packageDir = join(root, 'packages', 'billing')
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
    name: '@openprim/billing',
    version,
    homepage: 'https://openprim.net/packages/billing',
    keywords: ['payments', 'refunds', 'subscriptions', 'webhooks', 'stripe', 'paypal'],
    publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
    type: 'module',
    sideEffects: false,
    files: ['dist'],
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js', default: './dist/index.js' }, './base.css': './src/base.css' },
    ...fields,
  }))
  run(root, 'git', ['init', '--quiet'])
  run(root, 'git', ['config', 'user.email', 'test@example.invalid'])
  run(root, 'git', ['config', 'user.name', 'Packaging Test'])
  run(root, 'git', ['commit', '--allow-empty', '--quiet', '-m', 'fixture'])
  run(root, 'git', ['tag', '@openprim/billing@1.0.1'])
  run(root, 'git', ['tag', '@openprim/billing@2.0.0-beta.1'])
  run(root, 'git', ['tag', '@openprim/billing@not-semver'])
  run(root, 'git', ['tag', '@openprim/other@9.0.0'])
  return root
}

test('packaging conformance accepts a deliberate public release version', () => {
  const root = createFixture('1.0.1')

  try {
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
    assert.equal(result.status, 0, result.stderr)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('packaging conformance rejects a manifest below its highest stable release tag', () => {
  const root = createFixture('0.2.0')

  try {
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /@openprim\/billing: version 0\.2\.0 must not be below released version 1\.0\.1/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

for (const [problem, fields, message] of [
  ['an export that require cannot find', { exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } } }, /@openprim\/billing: export \. must end with "default": "\.\/dist\/index\.js"/],
  ['another file for require', { exports: { './stripe': { types: './dist/stripe.d.ts', import: './dist/stripe.js', default: './dist/index.js' } } }, /@openprim\/billing: export \.\/stripe must end with "default": "\.\/dist\/stripe\.js"/],
  ['"default" before "import"', { exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js', import: './dist/index.js' } } }, /@openprim\/billing: export \. must end with "default"/],
  ['no homepage', { homepage: undefined }, /@openprim\/billing: homepage must be "https:\/\/openprim\.net\/packages\/billing"/],
  ['the homepage of another package', { homepage: 'https://openprim.net/packages/ledger' }, /@openprim\/billing: homepage must be/],
  ['no keywords', { keywords: undefined }, /@openprim\/billing: keywords must have at least 6 different words/],
  ['five keywords', { keywords: ['a', 'b', 'c', 'd', 'e'] }, /@openprim\/billing: keywords must have at least 6 different words/],
  ['a repeated and an empty keyword', { keywords: ['a', 'b', 'c', 'd', 'e', 'e', ' '] }, /@openprim\/billing: keywords must have at least 6 different words/],
]) {
  test(`packaging conformance rejects a package with ${problem}`, () => {
    const root = createFixture('1.0.1', fields)

    try {
      const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
      assert.equal(result.status, 1)
      assert.match(result.stderr, message)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}

function writeVoidedReleases(root, contents) {
  mkdirSync(join(root, 'tools'), { recursive: true })
  writeFileSync(join(root, 'tools', 'packaging-conformance.voided-releases.json'), JSON.stringify(contents))
}

test('packaging conformance ignores a voided release when computing floors', () => {
  const root = createFixture('0.2.0')
  writeVoidedReleases(root, {
    '@openprim/billing': { '1.0.1': 'released in violation of the pre-1.0.0 law; reverted to 0.x' },
  })

  try {
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
    assert.equal(result.status, 0, result.stderr)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('packaging conformance keeps the highest non-voided tag as the floor', () => {
  const root = createFixture('0.2.0')
  run(root, 'git', ['tag', '@openprim/billing@0.3.0'])
  writeVoidedReleases(root, {
    '@openprim/billing': { '1.0.1': 'released in violation of the pre-1.0.0 law; reverted to 0.x' },
  })

  try {
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /@openprim\/billing: version 0\.2\.0 must not be below released version 0\.3\.0/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('packaging conformance fails closed on a voided release without a reason', () => {
  const root = createFixture('0.2.0')
  writeVoidedReleases(root, { '@openprim/billing': { '1.0.1': '' } })

  try {
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /voided release @openprim\/billing@1\.0\.1 must carry a non-empty reason/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
