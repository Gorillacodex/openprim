#!/usr/bin/env node
/**
 * gen-subpath-exports.mjs — derive a package's per-component `exports` map from src.
 *
 * Single source: tooling/tsdown-config/subpaths.mjs (shared with tsdown.config.ts).
 * Default: rewrite the target package.json `exports` block (barrel + one subpath
 *   per src component).
 * --check: exit 0 when the on-disk `exports` block is byte-equal to expected AND
 *   every predicted dist/*.js + *.d.ts exists; exit 1 on drift or a missing artifact.
 *
 * Usage: node scripts/gen-subpath-exports.mjs [--check] [pkgDir]
 *   pkgDir defaults to packages/ui-primitives (the only opted-in package today).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deriveSubpaths } from '../tooling/tsdown-config/subpaths.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_PKG = resolve(ROOT, 'packages/ui-primitives')
const FIX_CMD = 'pnpm gen:subpath-exports'

function parseArgs(argv) {
  let check = false
  let pkgDir = DEFAULT_PKG
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--check') { check = true; continue }
    if (arg.startsWith('-')) {
      console.error(`✗ unknown argument: ${arg}`)
      process.exit(1)
    }
    pkgDir = resolve(arg)
  }
  return { check, pkgDir }
}

/** Render the exports block text (2-space indent, deterministic, barrel first). */
function renderExportsBlock(subpaths) {
  const line = (key, types, imported) =>
    `    ${JSON.stringify(key)}: { "types": ${JSON.stringify(types)}, "import": ${JSON.stringify(imported)}, "default": ${JSON.stringify(imported)} }`
  const rows = [
    line('.', './dist/index.d.ts', './dist/index.js'),
    ...subpaths.map(s => line(`./${s.name}`, s.distDts, s.distJs)),
  ]
  return `  "exports": {\n${rows.join(',\n')}\n  }`
}

/**
 * Replace the `"exports": { ... }` region of a package.json text, brace-matched,
 * leaving every other byte untouched. The brace scan is string-aware so a value
 * containing `{`/`}` cannot truncate the block early.
 */
function spliceExports(pkgText, blockText) {
  const anchor = pkgText.indexOf('"exports"')
  if (anchor === -1) fail('package.json has no "exports" key')
  const open = pkgText.indexOf('{', anchor)
  let depth = 0
  let end = -1
  let inStr = false
  let esc = false
  for (let i = open; i < pkgText.length; i++) {
    const c = pkgText[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; continue }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) { end = i; break } }
  }
  if (end === -1) fail('unbalanced braces in "exports"')
  // Preserve original indentation before "exports" (two spaces in our files).
  const lineStart = pkgText.lastIndexOf('\n', anchor) + 1
  const indent = pkgText.slice(lineStart, anchor)
  const rendered = blockText.replace(/^ {2}/, indent) // align to the file
  return pkgText.slice(0, lineStart) + rendered + pkgText.slice(end + 1)
}

function fail(msg) {
  console.error(`✗ ${msg}`)
  console.error(`  fix: ${FIX_CMD}`)
  process.exit(1)
}

const { check, pkgDir } = parseArgs(process.argv)
const pkgPath = resolve(pkgDir, 'package.json')
const srcDir = resolve(pkgDir, 'src')

let pkgText
try { pkgText = readFileSync(pkgPath, 'utf8') }
catch { fail(`package.json not found: ${pkgPath}`) }

const subpaths = deriveSubpaths(srcDir)
const block = renderExportsBlock(subpaths)
const expected = spliceExports(pkgText, block)

if (check) {
  if (pkgText !== expected) fail(`subpath exports drift in ${pkgPath} (src ↔ exports out of sync)`)
  // Verified-to-resolve: every predicted dist artifact must exist (verify builds first).
  for (const s of [{ distJs: './dist/index.js', distDts: './dist/index.d.ts' }, ...subpaths]) {
    for (const rel of [s.distJs, s.distDts]) {
      if (!existsSync(resolve(pkgDir, rel))) fail(`predicted artifact missing: ${rel} (build first)`)
    }
  }
  process.exit(0)
}

try {
  JSON.parse(expected)
} catch {
  fail(`splice produced invalid JSON for ${pkgPath} (refusing to write)`)
}
writeFileSync(pkgPath, expected, 'utf8')
