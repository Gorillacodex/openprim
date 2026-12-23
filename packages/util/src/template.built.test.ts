import { vi } from 'vitest'

// Runs the tests of template.test.ts on the built file, which contains the HTML parser that ships.
vi.mock('./template.js', () => import(new URL('../dist/template.js', import.meta.url).href))
await import('./template.test.js')
