import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES_DIR = path.join(ROOT, 'packages')
const REGISTRY_PATH = path.join(ROOT, 'docs/registry.json')
const MODULE_PREFIX = '@platform-modules/'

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

function readJson(filePath, label) {
  const text = readText(filePath, label)

  try {
    return JSON.parse(text)
  } catch (error) {
    fatal(`failed to parse ${label}: ${error.message}`)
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

    if (typeof packageJson.name === 'string' && packageJson.name.startsWith(MODULE_PREFIX)) {
      const prior = seen.get(packageJson.name)
      if (prior != null) {
        fatal(`duplicate package name ${packageJson.name} in packages/${prior} and packages/${entry.name}`)
      }
      seen.set(packageJson.name, entry.name)
    }
  }

  return [...seen.keys()].sort()
}

const registry = readJson(REGISTRY_PATH, 'docs/registry.json')
const moduleNames = discoverModulePackages()

const registryErrors = []

for (const name of moduleNames) {
  if (registry.modules?.[name] == null) {
    registryErrors.push(`docs/registry.json missing ${name}`)
  }
}

if (registryErrors.length > 0) {
  for (const error of registryErrors) {
    console.error(`REGISTRY VALIDATE FAIL: ${error}`)
  }
  process.exit(1)
}

console.log(
  `REGISTRY VALIDATE PASS: ${moduleNames.length} @platform-modules/* packages present in registry.json`,
)
