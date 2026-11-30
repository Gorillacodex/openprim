#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.astro'])
const ALLOWED_PLATFORM_SUBPATHS = new Set([
  'radix',
  'astryx',
  'editor-widget',
  'virtual',
  'QueryBoundary',
  'RefreshSignal',
  'SkeletonGuard',
])
const ALLOWED_ASTRYX_ASSETS = new Set([
  '@astryxdesign/core/reset.css',
  '@astryxdesign/core/astryx.css',
  '@astryxdesign/core/tailwind-theme.css',
])

function walk(directory, out = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue
    const absolute = join(directory, entry.name)
    if (entry.isDirectory()) walk(absolute, out)
    else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) out.push(absolute)
  }
  return out
}

export function collectImportSpecifiers(source) {
  const imports = []
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      imports.push({ specifier: match[1], index: match.index ?? 0 })
    }
  }
  return imports
}

function reasonForSpecifier(specifier) {
  if (specifier === '@platform-modules/ui-primitives') {
    return 'select an explicit UI engine leaf (/radix or /astryx)'
  }

  if (specifier.startsWith('@platform-modules/ui-primitives/')) {
    const subpath = specifier.slice('@platform-modules/ui-primitives/'.length).split('/')[0]
    if (!ALLOWED_PLATFORM_SUBPATHS.has(subpath)) {
      return `legacy engine-specific primitive subpath "${subpath}" bypasses the selected engine leaf`
    }
    return null
  }

  if (specifier.startsWith('@radix-ui/')) {
    return 'raw Radix component import bypasses @platform-modules/ui-primitives/radix'
  }

  if (specifier === '@astryxdesign/core' || specifier.startsWith('@astryxdesign/core/')) {
    if (ALLOWED_ASTRYX_ASSETS.has(specifier)) return null
    return 'raw Astryx component import bypasses @platform-modules/ui-primitives/astryx'
  }

  return null
}

export function findViolations(root = ROOT) {
  const violations = []
  const files = walk(join(root, 'packages'))
  const consumerSource = join(root, 'tests/consumer/src')
  if (existsSync(consumerSource)) walk(consumerSource, files)
  for (const file of files) {
    const rel = relative(root, file).split('\\').join('/')
    if (rel.startsWith('packages/ui-primitives/')) continue
    const source = readFileSync(file, 'utf8')
    for (const { specifier, index } of collectImportSpecifiers(source)) {
      const reason = reasonForSpecifier(specifier)
      if (!reason) continue
      const line = source.slice(0, index).split('\n').length
      violations.push({ file: rel, line, specifier, reason })
    }
  }
  return violations
}

export function run(root = ROOT) {
  const violations = findViolations(root)
  if (violations.length === 0) {
    console.log('UI ENGINE BOUNDARY PASS: first-party consumers select platform engine leaves')
    return 0
  }

  console.error('UI ENGINE BOUNDARY FAIL')
  for (const violation of violations) {
    console.error(`  ${violation.file}:${violation.line} — ${violation.reason}: ${violation.specifier}`)
  }
  return 1
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run()
}
