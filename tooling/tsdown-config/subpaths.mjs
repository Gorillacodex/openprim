// subpaths.mjs — single source of truth for per-component subpaths.
//
// Both consumers import THIS module (zero reimplementation, so the tsdown entry
// list and the package.json exports map can never drift):
//   - tsdown.config.ts  -> entry points
//   - scripts/gen-subpath-exports.mjs -> exports map + --check gate
//
// Plain ESM (not TS) so it is importable unbuilt from a .ts config loader and
// a .mjs node script alike.
import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const ENTRY_EXT_RE = /\.([cm]?[jt]sx?)$/ // .ts .tsx .js .jsx .mts ...
const TEST_RE = /\.test\.[cm]?[jt]sx?$/  // Button.test.tsx
const SETUP_RE = /(^|[.-])setup\./       // test-setup.ts, setup.ts
const TEST_UTILS_RE = /(^|[.-])test-utils\./ // sr-test-utils.ts, test-utils.ts

/**
 * Derive top-level source modules and cohesive nested directory subpaths from a
 * package's src directory. A nested directory becomes one subpath when it owns
 * an index source file; its internal files remain private.
 *
 * @param {string} srcDir absolute or cwd-relative path to the package's src dir
 * @returns {{name: string, srcFile: string, distJs: string, distDts: string}[]}
 *          sorted ascending by `name` (codepoint-stable, environment-invariant)
 */
export function deriveSubpaths(srcDir) {
  const out = []
  for (const dirent of readdirSync(srcDir, { withFileTypes: true })) {
    if (dirent.isDirectory()) continue
    if (!dirent.isFile()) continue
    const file = dirent.name
    const m = ENTRY_EXT_RE.exec(file)
    if (!m) continue
    if (/\.d\.[cm]?ts$/.test(file)) continue
    if (TEST_RE.test(file)) continue
    if (SETUP_RE.test(file)) continue
    if (TEST_UTILS_RE.test(file)) continue
    const name = file.slice(0, m.index)
    if (name === 'index') continue
    out.push({
      name,
      srcFile: join(srcDir, file),
      distJs: `./dist/${name}.js`,
      distDts: `./dist/${name}.d.ts`,
    })
  }

  const visitDirectories = (directory) => {
    for (const dirent of readdirSync(directory, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue
      const nestedDir = join(directory, dirent.name)
      const indexFile = readdirSync(nestedDir, { withFileTypes: true })
        .find((entry) => entry.isFile() && /^index\.[cm]?[jt]sx?$/.test(entry.name))
      if (indexFile) {
        const name = relative(srcDir, nestedDir).split(sep).join('/')
        const distBase = `${name}/index`
        out.push({
          name,
          srcFile: join(nestedDir, indexFile.name),
          distJs: `./dist/${distBase}.js`,
          distDts: `./dist/${distBase}.d.ts`,
        })
      }
      visitDirectories(nestedDir)
    }
  }
  visitDirectories(srcDir)

  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return out
}
