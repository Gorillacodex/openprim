import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const workspace = mkdtempSync(join(tmpdir(), 'ai-packed-consumer-'))
try {
  // typecheck and the dependency build can run concurrently under Turbo.
  // Build the actual canonical config into private staging; never clean/read
  // the shared dist while another task owns it.
  const stagedPackage = join(workspace, 'package')
  mkdirSync(stagedPackage)
  for (const filename of ['package.json', 'README.md', 'LICENSE']) {
    if (existsSync(join(packageRoot, filename))) {
      copyFileSync(join(packageRoot, filename), join(stagedPackage, filename))
    }
  }
  execFileSync('tsdown', ['--config', join(packageRoot, 'tsdown.config.ts'),
    '--out-dir', join(stagedPackage, 'dist')], { cwd: packageRoot, stdio: 'inherit' })
  const packed = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', workspace],
    { cwd: stagedPackage, encoding: 'utf8' }))
  const artifact = Array.isArray(packed) ? packed[0] : packed['@platform-modules/ai']
  if (!artifact?.filename || !artifact?.integrity) throw new Error('npm pack omitted artifact metadata')
  const manifest = JSON.parse(readFileSync(join(stagedPackage, 'package.json'), 'utf8'))
  if (manifest.dependencies?.['@google/genai'] || manifest.peerDependencies?.['@google/genai']) {
    throw new Error('Google SDK must not be required by the packed AI primitive')
  }
  const packedPaths = new Set(artifact.files?.map(file => file.path))
  for (const entry of Object.values(manifest.exports)) {
    for (const target of Object.values(entry)) {
      if (!packedPaths.has(target.replace(/^\.\//, ''))) {
        throw new Error('npm pack omitted advertised export artifact: ' + target)
      }
    }
  }
  const installed = join(workspace, 'node_modules', '@platform-modules', 'ai')
  mkdirSync(installed, { recursive: true })
  execFileSync('tar', ['-xzf', join(workspace, artifact.filename), '--strip-components=1', '-C', installed])
  copyFileSync(join(packageRoot, 'tests', 'fixtures', 'generation-consumer.ts'), join(workspace, 'consumer.ts'))
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  writeFileSync(join(workspace, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { strict: true, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext',
      lib: ['ES2022', 'DOM'], types: [], outDir: 'dist' }, include: ['consumer.ts'],
  }))
  execFileSync('tsc', ['-p', join(workspace, 'tsconfig.json')],
    { cwd: workspace, stdio: 'inherit' })
  execFileSync(process.execPath, [join(workspace, 'dist', 'consumer.js')], { cwd: workspace, stdio: 'inherit' })
  console.log('PACKED ARTIFACT INTEGRITY:', artifact.integrity)
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
