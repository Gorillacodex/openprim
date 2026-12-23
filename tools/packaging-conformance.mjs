import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = process.cwd()
const PACKAGES_DIR = path.join(ROOT, 'packages')
const ALLOWLIST_FILE = path.join(ROOT, 'tools', 'packaging-conformance.allowlist.json')
const VOIDED_RELEASES_FILE = path.join(ROOT, 'tools', 'packaging-conformance.voided-releases.json')
const SIBLING_PREFIX = '@openprim/'
const PACKAGE_PAGES = 'https://openprim.net/packages/'
const MIN_KEYWORDS = 6
const packageDirs = fs
  .readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => path.join(PACKAGES_DIR, entry.name))

function parseSemver(value) {
  if (typeof value !== 'string') return null
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4]?.split('.') ?? null,
  }
}

function compareSemver(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] - right[key]
  }
  if (left.prerelease == null) return right.prerelease == null ? 0 : 1
  if (right.prerelease == null) return -1
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const a = left.prerelease[index]
    const b = right.prerelease[index]
    if (a == null) return -1
    if (b == null) return 1
    if (a === b) continue
    const aNumber = /^\d+$/.test(a) ? Number(a) : null
    const bNumber = /^\d+$/.test(b) ? Number(b) : null
    if (aNumber != null && bNumber != null) return aNumber - bNumber
    if (aNumber != null) return -1
    if (bNumber != null) return 1
    return a.localeCompare(b)
  }
  return 0
}

function loadVoidedReleases() {
  if (!fs.existsSync(VOIDED_RELEASES_FILE)) {
    return new Map()
  }
  const parsed = readJson(VOIDED_RELEASES_FILE)
  const map = new Map()
  for (const [packageName, versions] of Object.entries(parsed)) {
    const versionMap = new Map()
    for (const [versionText, reason] of Object.entries(versions)) {
      if (typeof reason !== 'string' || reason.length === 0) {
        throw new Error(`voided release ${packageName}@${versionText} must carry a non-empty reason`)
      }
      if (parseSemver(versionText) == null) {
        throw new Error(`voided release ${packageName}@${versionText} is not a valid semantic version`)
      }
      versionMap.set(versionText, reason)
    }
    map.set(packageName, versionMap)
  }
  return map
}

function loadStableReleaseFloors(voidedReleases) {
  const result = spawnSync('git', ['tag', '--list'], { cwd: ROOT, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`cannot read git release tags: ${result.stderr.trim()}`)
  }
  const floors = new Map()
  for (const tag of result.stdout.split('\n').filter(Boolean)) {
    const separator = tag.lastIndexOf('@')
    if (separator <= 0) continue
    const packageName = tag.slice(0, separator)
    const versionText = tag.slice(separator + 1)
    const version = parseSemver(versionText)
    if (version == null || version.prerelease != null) continue
    if (voidedReleases.get(packageName)?.has(versionText)) continue
    const current = floors.get(packageName)
    if (current == null || compareSemver(version, current.version) > 0) {
      floors.set(packageName, { text: versionText, version })
    }
  }
  return floors
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function loadAllowlist() {
  if (!fs.existsSync(ALLOWLIST_FILE)) {
    return new Map()
  }

  const parsed = readJson(ALLOWLIST_FILE)
  const map = new Map()
  for (const [pkgName, rules] of Object.entries(parsed)) {
    map.set(pkgName, new Map(Object.entries(rules)))
  }
  return map
}

function listExportEntries(exportsField) {
  const entries = []

  function visit(subpath, value) {
    if (typeof value === 'string') {
      entries.push({ subpath, value: { import: value }, raw: value })
      return
    }

    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
      entries.push({ subpath, value: null, raw: value })
      return
    }

    entries.push({ subpath, value, raw: value })
  }

  if (typeof exportsField === 'string') {
    visit('.', exportsField)
    return entries
  }

  if (exportsField == null || typeof exportsField !== 'object' || Array.isArray(exportsField)) {
    return entries
  }

  const keys = Object.keys(exportsField)
  const conditionMap = keys.every((key) => !key.startsWith('.'))
  if (conditionMap) {
    visit('.', exportsField)
    return entries
  }

  for (const [subpath, value] of Object.entries(exportsField)) {
    visit(subpath, value)
  }
  return entries
}

function isAllowed(allowlist, pkgName, ruleId) {
  const pkgRules = allowlist.get(pkgName)
  if (!pkgRules) {
    return false
  }
  const reason = pkgRules.get(ruleId)
  return typeof reason === 'string' && reason.length > 0
}

function collectSiblingViolations(pkg, field, allowlist, violations) {
  const entries = Object.entries(pkg[field] ?? {}).filter(([name]) => name.startsWith(SIBLING_PREFIX))
  for (const [name, range] of entries) {
    if (field === 'peerDependencies') {
      if (!isAllowed(allowlist, pkg.name, `peer:${name}`)) {
        violations.push(
          `${pkg.name}: sibling dependency ${name} must not be in peerDependencies`,
        )
      }
      continue
    }

    if (range !== 'workspace:^' && !isAllowed(allowlist, pkg.name, `${field}:${name}`)) {
      violations.push(
        `${pkg.name}: sibling dependency ${name} in ${field} must use version workspace:^`,
      )
    }
  }
}

function validatePackage(pkg, allowlist, releaseFloors) {
  const violations = []

  if (pkg.private === true || pkg.publishConfig?.access !== 'public' ||
    pkg.publishConfig?.registry !== 'https://registry.npmjs.org/') {
    violations.push(`${pkg.name}: package must be configured for public npm publication`)
  }

  const homepage = PACKAGE_PAGES + pkg.name.slice(SIBLING_PREFIX.length)
  if (pkg.homepage !== homepage) {
    violations.push(`${pkg.name}: homepage must be "${homepage}"`)
  }

  const keywords = Array.isArray(pkg.keywords) ? pkg.keywords : []
  const usable = new Set(keywords.filter((word) => typeof word === 'string' && word.trim() !== ''))
  if (usable.size < MIN_KEYWORDS) {
    violations.push(`${pkg.name}: keywords must have at least ${MIN_KEYWORDS} different words people search npm for`)
  }

  if (pkg.type !== 'module' && !isAllowed(allowlist, pkg.name, 'type')) {
    violations.push(`${pkg.name}: package type must be "module"`)
  }

  if (pkg.sideEffects !== false && !isAllowed(allowlist, pkg.name, 'sideEffects')) {
    violations.push(`${pkg.name}: sideEffects must be false`)
  }

  const files = Array.isArray(pkg.files) ? pkg.files : []
  if (!files.includes('dist') && !isAllowed(allowlist, pkg.name, 'files:dist')) {
    violations.push(`${pkg.name}: files must include "dist"`)
  }

  const manifestVersion = parseSemver(pkg.version)
  const releaseFloor = releaseFloors.get(pkg.name)
  if (manifestVersion == null) {
    violations.push(`${pkg.name}: version must be valid semantic version`)
  } else if (releaseFloor != null && compareSemver(manifestVersion, releaseFloor.version) < 0) {
    violations.push(`${pkg.name}: version ${pkg.version} must not be below released version ${releaseFloor.text}`)
  }

  for (const entry of listExportEntries(pkg.exports)) {
    if (entry.value == null) {
      if (!isAllowed(allowlist, pkg.name, `exports:${entry.subpath}`)) {
        violations.push(`${pkg.name}: export ${entry.subpath} must be an object with types/import`)
      }
      continue
    }

    const importTarget = typeof entry.value.import === 'string' ? entry.value.import : null
    // Loaders that use require, such as Drizzle Kit's, look for "default" and never for "import". Conditions match in order.
    if (typeof entry.raw !== 'string' && importTarget != null &&
      (entry.value.default !== importTarget || Object.keys(entry.value).at(-1) !== 'default')) {
      violations.push(`${pkg.name}: export ${entry.subpath} must end with "default": "${importTarget}"`)
    }
    const assetExport =
      typeof entry.raw === 'string'
        ? /\.(css|json|d\.ts)$/.test(entry.raw)
        : typeof importTarget === 'string' && /\.(css|json|d\.ts)$/.test(importTarget)
    if (assetExport) {
      continue
    }

    if (typeof entry.value.types !== 'string' && !isAllowed(allowlist, pkg.name, `exports:${entry.subpath}:types`)) {
      violations.push(`${pkg.name}: export ${entry.subpath} must declare a types condition`)
    }

    if (typeof entry.value.import !== 'string' && !isAllowed(allowlist, pkg.name, `exports:${entry.subpath}:import`)) {
      violations.push(`${pkg.name}: export ${entry.subpath} must declare an import condition`)
    }
  }

  collectSiblingViolations(pkg, 'dependencies', allowlist, violations)
  collectSiblingViolations(pkg, 'optionalDependencies', allowlist, violations)
  collectSiblingViolations(pkg, 'peerDependencies', allowlist, violations)

  return violations
}

const allowlist = loadAllowlist()
const releaseFloors = loadStableReleaseFloors(loadVoidedReleases())
const violations = []

for (const dir of packageDirs) {
  const manifestPath = path.join(dir, 'package.json')
  if (!fs.existsSync(manifestPath)) {
    continue
  }
  const pkg = readJson(manifestPath)
  if (typeof pkg.name !== 'string' || !pkg.name.startsWith(SIBLING_PREFIX)) {
    violations.push(`${path.relative(ROOT, manifestPath)}: package name must use ${SIBLING_PREFIX}`)
    continue
  }
  violations.push(...validatePackage(pkg, allowlist, releaseFloors))
}

if (violations.length > 0) {
  for (const violation of violations) {
    console.error(`PACKAGING CONFORMANCE FAIL: ${violation}`)
  }
  process.exit(1)
}

console.log('PACKAGING CONFORMANCE PASS: package metadata matches platform packaging law')
