import fs from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import ts from 'typescript'

const MANIFEST_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies']

function packageName(specifier) {
  return specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
}

/**
 * The packages that the built JavaScript and declarations in `dir` import and the manifest does not declare, each with
 * the files that import it. A consumer's install leaves such a package out, so the import or the type check fails.
 */
export function undeclaredImports(dir, manifest) {
  const declared = new Set([manifest.name, ...MANIFEST_FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {}))])
  const missing = new Map()
  for (const file of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
    if (!/\.[cm]?js$|\.d\.[cm]?ts$/.test(file)) continue
    const { importedFiles, typeReferenceDirectives } = ts.preProcessFile(fs.readFileSync(path.join(dir, file), 'utf8'), true, true)
    for (const { fileName } of [...importedFiles, ...typeReferenceDirectives]) {
      // A scheme such as cloudflare: names a module of the runtime.
      if (/^[./]|^[a-z]+:/.test(fileName) || isBuiltin(fileName)) continue
      const name = packageName(fileName)
      if (declared.has(name) || declared.has(`@types/${name}`)) continue
      if (!missing.has(name)) missing.set(name, new Set())
      missing.get(name).add(file)
    }
  }
  return [...missing].map(([name, files]) => ({ name, files: [...files] }))
}
