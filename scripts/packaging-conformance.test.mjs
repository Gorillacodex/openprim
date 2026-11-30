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

function createFixture(version) {
  const root = mkdtempSync(join(tmpdir(), 'packaging-conformance-'))
  const packageDir = join(root, 'packages', 'billing')
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
    name: '@platform-modules/billing',
    version,
    type: 'module',
    sideEffects: false,
    files: ['dist'],
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
  }))
  run(root, 'git', ['init', '--quiet'])
  run(root, 'git', ['config', 'user.email', 'test@example.invalid'])
  run(root, 'git', ['config', 'user.name', 'Packaging Test'])
  run(root, 'git', ['commit', '--allow-empty', '--quiet', '-m', 'fixture'])
  run(root, 'git', ['tag', '@platform-modules/billing@1.0.1'])
  run(root, 'git', ['tag', '@platform-modules/billing@2.0.0-beta.1'])
  run(root, 'git', ['tag', '@platform-modules/billing@not-semver'])
  run(root, 'git', ['tag', '@platform-modules/other@9.0.0'])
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
    assert.match(result.stderr, /@platform-modules\/billing: version 0\.2\.0 must not be below released version 1\.0\.1/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function writeVoidedReleases(root, contents) {
  mkdirSync(join(root, 'tools'), { recursive: true })
  writeFileSync(join(root, 'tools', 'packaging-conformance.voided-releases.json'), JSON.stringify(contents))
}

test('packaging conformance ignores a voided release when computing floors', () => {
  const root = createFixture('0.2.0')
  writeVoidedReleases(root, {
    '@platform-modules/billing': { '1.0.1': 'released in violation of the pre-1.0.0 law; reverted to 0.x' },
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
  run(root, 'git', ['tag', '@platform-modules/billing@0.3.0'])
  writeVoidedReleases(root, {
    '@platform-modules/billing': { '1.0.1': 'released in violation of the pre-1.0.0 law; reverted to 0.x' },
  })

  try {
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /@platform-modules\/billing: version 0\.2\.0 must not be below released version 0\.3\.0/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('packaging conformance fails closed on a voided release without a reason', () => {
  const root = createFixture('0.2.0')
  writeVoidedReleases(root, { '@platform-modules/billing': { '1.0.1': '' } })

  try {
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: cleanGitEnv })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /voided release @platform-modules\/billing@1\.0\.1 must carry a non-empty reason/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
