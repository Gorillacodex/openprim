import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES_DIR = path.join(ROOT, 'packages')
const REGISTRY_PATH = path.join(ROOT, 'docs/registry.json')
const MODULE_PREFIX = '@openprim/'

function fatal(detail) {
  console.error(`REGISTRY VALIDATE FAIL: ${detail}`)
  process.exit(1)
}

function readText(filePath, label) {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    fatal(`failed to read ${label}: ${error.message}`)
  }
}

function isPackageDir(name) {
  // Dirent.isDirectory() is false for a symlink pointing at a directory — statSync follows it.
  // A missing package dir here means the entry vanished mid-scan; treat as fatal, not skippable.
  try {
    return fs.statSync(path.join(PACKAGES_DIR, name)).isDirectory()
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false
    }
    fatal(`failed to stat packages/${name}: ${error.message}`)
  }
}

function readPackageJson(name) {
  const packageJsonPath = path.join(PACKAGES_DIR, name, 'package.json')
  let text

  try {
    text = fs.readFileSync(packageJsonPath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    fatal(`failed to read packages/${name}/package.json: ${error.message}`)
  }

  try {
    return JSON.parse(text)
  } catch (error) {
    fatal(`failed to parse packages/${name}/package.json: ${error.message}`)
  }
}

function discoverModulePackages() {
  let entries

  try {
    entries = fs.readdirSync(PACKAGES_DIR, { withFileTypes: true })
  } catch (error) {
    fatal(`failed to read packages directory: ${error.message}`)
  }

  const seen = new Map()

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) {
      continue
    }
    if (!isPackageDir(entry.name)) {
      continue
    }

    const packageJson = readPackageJson(entry.name)
    if (packageJson == null) {
      continue
    }

    if (packageJson.private !== true && typeof packageJson.name === 'string' && packageJson.name.startsWith(MODULE_PREFIX)) {
      const prior = seen.get(packageJson.name)
      if (prior != null) {
        fatal(`duplicate package name ${packageJson.name} in ${prior.directory} and packages/${entry.name}`)
      }
      seen.set(packageJson.name, { directory: `packages/${entry.name}`, manifest: packageJson })
    }
  }

  return seen
}

function publicSubpaths({ name, exports }) {
  if (exports == null) {
    fatal(`${name} must declare package exports`)
  }
  if (typeof exports === 'string' || Array.isArray(exports)) {
    return [{ name: '.' }]
  }
  const keys = Object.keys(exports)
  if (keys.length === 0) return []
  const subpaths = keys.filter(key => key === '.' || key.startsWith('./'))
  if (subpaths.length === 0) {
    return [{ name: '.' }]
  }
  return subpaths
    .filter(key => exports[key] !== null)
    .sort()
    .map(key => ({ name: key === '.' ? '.' : key.slice(2) }))
}

function registryEntry({ directory, manifest }) {
  const deps = Object.keys(manifest.dependencies ?? {}).sort()
  const optionalDeps = Object.keys(manifest.optionalDependencies ?? {}).sort()
  const peer = Object.keys(manifest.peerDependencies ?? {}).sort()
  const optionalPeers = peer.filter(name => manifest.peerDependenciesMeta?.[name]?.optional === true)
  return {
    version: manifest.version,
    directory,
    ...(manifest.description ? { description: manifest.description } : {}),
    deps,
    ...(optionalDeps.length ? { optional_deps: optionalDeps } : {}),
    ...(peer.length ? { peer } : {}),
    ...(optionalPeers.length ? { optional_peers: optionalPeers } : {}),
    subpaths: publicSubpaths(manifest),
  }
}

const packages = discoverModulePackages()
const modules = Object.fromEntries(
  [...packages.keys()].sort().map(name => [name, registryEntry(packages.get(name))]),
)
const expected = JSON.stringify({
  _meta: {
    description: 'Public OpenPrim packages and their import paths. A subpath of "." is the package root.',
    generatedBy: 'pnpm gen:registry',
  },
  modules,
}, null, 2) + '\n'

if (process.argv[2] === '--write') {
  fs.writeFileSync(REGISTRY_PATH, expected)
  console.log(`REGISTRY GENERATED: ${packages.size} packages in docs/registry.json`)
} else {
  if (readText(REGISTRY_PATH, 'docs/registry.json') !== expected) {
    fatal('docs/registry.json differs from the package manifests. Run pnpm gen:registry.')
  }
  console.log(`REGISTRY VALIDATE PASS: docs/registry.json matches ${packages.size} package manifests`)
}
