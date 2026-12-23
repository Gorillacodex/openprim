// gen-subpath-exports.test.mjs — behavioral tests for the subpath-exports derivation.
//
// Covers deriveSubpaths (this file's first block). Task 2 appends the codegen
// drift-gate blocks; do not stub them here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deriveSubpaths } from '../tooling/tsdown-config/subpaths.mjs'

/** Build a throwaway src dir with the given file names (empty contents). */
function fixtureSrc(names) {
  const dir = mkdtempSync(join(tmpdir(), 'subpaths-'))
  const src = join(dir, 'src')
  mkdirSync(src)
  for (const n of names) {
    const path = join(src, n)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '')
  }
  return { dir, src }
}

test('deriveSubpaths: derives component modules, excludes index/test/setup/test-utils, sorts, keeps real ext', () => {
  const { dir, src } = fixtureSrc([
    'index.tsx',          // barrel — excluded
    'test-setup.ts',      // setup — excluded
    'sr-test-utils.ts',   // test helper — excluded
    'Button.tsx',
    'Button.test.tsx',    // test — excluded
    'cva.ts',             // real .ts ext, not .tsx
    'Avatar.tsx',
    'editor-widget/index.ts',
    'editor-widget/EditorWidget.tsx',
    'Zen.tsx',
  ])
  try {
    const out = deriveSubpaths(src)
    assert.deepEqual(
      out.map(s => s.name),
      ['Avatar', 'Button', 'Zen', 'cva', 'editor-widget'], // sorted, one nested index subpath
    )
    const button = out.find(s => s.name === 'Button')
    assert.equal(button.srcFile, join(src, 'Button.tsx'))
    assert.equal(button.distJs, './dist/Button.js')
    assert.equal(button.distDts, './dist/Button.d.ts')
    const cva = out.find(s => s.name === 'cva')
    assert.equal(cva.srcFile, join(src, 'cva.ts')) // real ext, no .tsx assumption
    assert.equal(cva.distJs, './dist/cva.js')
    assert.equal(cva.distDts, './dist/cva.d.ts')
    const editorWidget = out.find(s => s.name === 'editor-widget')
    assert.equal(editorWidget.srcFile, join(src, 'editor-widget', 'index.ts'))
    assert.equal(editorWidget.distJs, './dist/editor-widget/index.js')
    assert.equal(editorWidget.distDts, './dist/editor-widget/index.d.ts')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const SCRIPT = fileURLToPath(new URL('./gen-subpath-exports.mjs', import.meta.url))

/** Build a temp package: src components + a minimal package.json with an exports placeholder. */
function fixturePkg(componentFiles) {
  const dir = mkdtempSync(join(tmpdir(), 'genexp-'))
  const src = join(dir, 'src')
  const dist = join(dir, 'dist')
  mkdirSync(src)
  mkdirSync(dist)
  writeFileSync(join(src, 'index.tsx'), '')
  for (const f of componentFiles) {
    const name = f.replace(/\.[cm]?[jt]sx?$/, '')
    const sourcePath = join(src, f)
    mkdirSync(dirname(sourcePath), { recursive: true })
    writeFileSync(sourcePath, '')
    mkdirSync(dirname(join(dist, `${name}.js`)), { recursive: true })
    writeFileSync(join(dist, `${name}.js`), '')
    writeFileSync(join(dist, `${name}.d.ts`), '')
  }
  writeFileSync(join(dist, 'index.js'), '')
  writeFileSync(join(dist, 'index.d.ts'), '')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'fx', version: '0.1.0', exports: { '.': {} }, files: ['dist'] }, null, 2) + '\n',
  )
  return dir
}

const run = (...args) => spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' })

test('gen-subpath-exports: write renders top-level and nested exports; --check survives version changes', () => {
  const dir = fixturePkg(['Avatar.tsx', 'cva.ts', 'editor-widget/index.ts'])
  try {
    assert.equal(run(dir).status, 0)                 // write
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    assert.deepEqual(Object.keys(pkg.exports), ['.', './Avatar', './cva', './editor-widget'])
    assert.deepEqual(pkg.exports['./editor-widget'], {
      types: './dist/editor-widget/index.d.ts',
      import: './dist/editor-widget/index.js',
      default: './dist/editor-widget/index.js',
    })
    assert.deepEqual(pkg.exports['./Avatar'], {
      types: './dist/Avatar.d.ts',
      import: './dist/Avatar.js',
      default: './dist/Avatar.js',
    })
    assert.equal(run('--check', dir).status, 0)
    pkg.version = '0.2.0'
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
    assert.equal(run(dir).status, 0)
    const versioned = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    assert.equal(versioned.version, '0.2.0')
    assert.deepEqual(versioned.exports['./editor-widget'], {
      types: './dist/editor-widget/index.d.ts',
      import: './dist/editor-widget/index.js',
      default: './dist/editor-widget/index.js',
    })
    assert.equal(run('--check', dir).status, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('gen-subpath-exports: --check goes RED on src drift, GREEN after regen', () => {
  const dir = fixturePkg(['Avatar.tsx'])
  try {
    assert.equal(run(dir).status, 0)
    assert.equal(run('--check', dir).status, 0)
    // drift: add a new component on disk (+ its dist) without regenerating exports
    writeFileSync(join(dir, 'src', 'Button.tsx'), '')
    writeFileSync(join(dir, 'dist', 'Button.js'), '')
    writeFileSync(join(dir, 'dist', 'Button.d.ts'), '')
    assert.equal(run('--check', dir).status, 1)      // RED: exports stale
    assert.equal(run(dir).status, 0)                 // regenerate
    assert.equal(run('--check', dir).status, 0)      // GREEN again
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('gen-subpath-exports: --check goes RED when a predicted dist file is missing', () => {
  const dir = fixturePkg(['Avatar.tsx'])
  try {
    assert.equal(run(dir).status, 0)
    rmSync(join(dir, 'dist', 'Avatar.d.ts')) // drop a predicted artifact
    assert.equal(run('--check', dir).status, 1) // RED: would not resolve
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
