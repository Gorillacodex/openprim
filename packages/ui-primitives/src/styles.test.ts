import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '@tailwindcss/node'
import { describe, expect, it } from 'vitest'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const app = () => compile("@import 'tailwindcss';\n@import './styles.css';", { base: root, onDependency: () => {} })

describe('styles.css', () => {
  it('brings the colors and their names, and tells Tailwind where the components are', async () => {
    const compiler = await app()
    const css = compiler.build(['bg-surface'])
    expect(css).toMatch(/\.bg-surface\s*\{\s*background-color: var\(--openprim-color-surface\)/)
    expect(css).toContain('--openprim-color-accent: #3e63dd')
    expect(css).toContain('--openprim-accent-9: var(--openprim-color-accent)')
    expect(compiler.sources.map((source) => `${source.base}/${source.pattern}`)).toContainEqual(expect.stringMatching(/ui-primitives\/+(\.\/)?dist\/\*\*\/\*\.js$/))
  })

  it('gives the classes of the components no weight, so a class of the app wins', async () => {
    const css = (await app()).build(['ui:px-4', 'hover:ui:bg-surface', 'px-8'])
    expect(css).toMatch(/\.px-8\s*\{/)
    // The whole selector is in `:where`, also the part for the mouse.
    expect(css).toMatch(/^\s*:where\(\.ui\\:px-4\)\s*\{/m)
    expect(css).toMatch(/^\s*:where\(\.hover\\:ui\\:bg-surface:hover\)\s*\{/m)
  })
})

describe('ready.css', () => {
  const ready = readFileSync(join(root, 'dist/ready.css'), 'utf8')
  // `.hover\:ui\:px-4` in CSS is the class `hover:ui:px-4`.
  const classes = (css: string) => new Set([...css.matchAll(/\.((?:\\.|[a-z-])(?:\\.|[\w-])*)/gi)].map(([, name = '']) => name.replace(/\\(.)/g, '$1')))

  it('has a rule for every class of the components', async () => {
    const words = readdirSync(join(root, 'dist')).filter((name) => name.endsWith('.js')).flatMap((name) => readFileSync(join(root, 'dist', name), 'utf8').split(/[\s"'`]+/))
    const wanted = classes((await app()).build(words))
    expect(wanted).toContain('ui:bg-surface')
    expect([...wanted].filter((name) => !classes(ready).has(name))).toEqual([])
  })

  it('needs no Tailwind, and leaves the weight and the page to the app', () => {
    expect(ready).not.toMatch(/@(import|tailwind|theme|source|apply)\b/)
    expect([...new Set([...ready.matchAll(/@layer (\w+)/g)].map(([, name]) => name))]).toEqual(['properties', 'theme', 'base', 'components', 'utilities'])
    expect(ready).toMatch(/:where\(\.ui\\:/)
    // Tailwind's own reset would have rules for these.
    expect(ready).not.toMatch(/[},](button|h1|ol|table)[,{]/)
  })
})
