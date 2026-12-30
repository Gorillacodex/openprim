import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile, optimize } from '@tailwindcss/node'
import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

// One file for each part, so that an app gets only the parts it imports. `package.json` offers the main path alone.
const parts = readdirSync('src').filter((name) => /\.tsx?$/.test(name) && !/\.test\.|\.d\.ts$|test-setup|test-utils/.test(name))

// For apps without Tailwind: every word in the built files that is a class gets its rule.
async function writeReadyStyles() {
  const compiler = await compile(readFileSync('src/ready.css', 'utf8'), { base: resolve('src'), onDependency: () => {} })
  const words = readdirSync('dist').filter((name) => name.endsWith('.js')).flatMap((name) => readFileSync(`dist/${name}`, 'utf8').split(/[\s"'`]+/))
  writeFileSync('dist/ready.css', optimize(compiler.build(words), { minify: true }).code)
}

export default defineConfig({
  ...tsdownBase({ entry: parts.map((name) => `src/${name}`) }),
  hooks: { 'build:done': writeReadyStyles },
})
