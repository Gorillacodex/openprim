import fs from 'node:fs'
import path from 'node:path'

/** The folder of the package `name` as Node finds it from `dir`. */
function find(name, dir) {
  const candidate = path.join(dir, 'node_modules', name)
  if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate)
  const parent = path.dirname(dir)
  return parent === dir ? undefined : find(name, parent)
}

/**
 * The packages that `npm install` adds next to the package in `dir`: its dependencies, its optional dependencies and the
 * peers it requires, and theirs in turn. npm leaves out dev dependencies and the peers a manifest marks as optional.
 */
export function installedPackages(dir) {
  const names = new Set()
  const pending = [fs.realpathSync(dir)]
  const visited = new Set(pending)
  for (const current of pending) {
    const manifest = JSON.parse(fs.readFileSync(path.join(current, 'package.json'), 'utf8'))
    const optional = Object.keys(manifest.optionalDependencies ?? {})
    const peers = Object.keys(manifest.peerDependencies ?? {})
      .filter((name) => manifest.peerDependenciesMeta?.[name]?.optional !== true)
    for (const name of [...Object.keys(manifest.dependencies ?? {}), ...optional, ...peers]) {
      names.add(name)
      const found = find(name, current)
      if (found === undefined && !optional.includes(name)) throw new Error(`${manifest.name} needs ${name}, which is not installed`)
      if (found === undefined || visited.has(found)) continue
      visited.add(found)
      pending.push(found)
    }
  }
  return [...names].sort()
}
