#!/usr/bin/env node
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PKG = resolve(ROOT, 'packages/ui-primitives')
const DIST = resolve(PKG, 'dist')

function read(rel) {
  return readFileSync(resolve(PKG, rel), 'utf8')
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function emittedFiles(directory, out = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = join(directory, entry.name)
    if (entry.isDirectory()) emittedFiles(absolute, out)
    else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts'))) out.push(absolute)
  }
  return out
}

export async function run() {
  const manifest = JSON.parse(read('package.json'))
  assert(manifest.exports?.['./radix']?.import === './dist/radix/index.js', 'missing ./radix package export')
  assert(manifest.exports?.['./astryx']?.import === './dist/astryx/index.js', 'missing ./astryx package export')

  const files = emittedFiles(DIST)
  for (const file of files) {
    const rel = relative(DIST, file).split('\\').join('/')
    const source = readFileSync(file, 'utf8')
    if (!rel.startsWith('astryx/')) {
      assert(!source.includes('@astryxdesign/'), `non-Astryx build artifact references Astryx: ${rel}`)
    }
    if (rel.startsWith('astryx/')) {
      assert(!source.includes('@radix-ui/'), `/astryx build artifact references Radix: ${rel}`)
    }
  }

  const astryxJs = read('dist/astryx/index.js')
  const astryxDts = read('dist/astryx/index.d.ts')
  assert(astryxJs.includes('@astryxdesign/core'), '/astryx build must preserve the Astryx upstream seam')
  assert(astryxDts.includes('@astryxdesign/core'), '/astryx DTS must preserve Astryx public types')

  const radix = await import(pathToFileURL(resolve(PKG, 'dist/radix/index.js')).href)
  const astryx = await import(pathToFileURL(resolve(PKG, 'dist/astryx/index.js')).href)

  for (const name of ['Button', 'Input', 'Select', 'Dialog']) {
    assert(radix[name] !== undefined, `/radix missing representative export ${name}`)
  }
  for (const name of ['Button', 'TextInput', 'Selector', 'Card', 'Table', 'pixel', 'proportional']) {
    assert(astryx[name] !== undefined, `/astryx missing representative export ${name}`)
  }

  console.log('UI ENGINE BUILD PASS: /radix and /astryx resolve and emitted engine graphs remain isolated')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    console.error(`UI ENGINE BUILD FAIL: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
