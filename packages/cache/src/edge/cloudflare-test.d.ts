// The part of the Workers test runtime that the *.cf.test.ts files use. The types the runtime ships with need the global
// Workers types, which cannot be loaded next to the DOM types of this package.
declare module 'cloudflare:test' {
  interface TestExecutionContext {
    waitUntil(promise: Promise<unknown>): void
  }
  export function createExecutionContext(): TestExecutionContext
  export function waitOnExecutionContext(context: TestExecutionContext): Promise<void>
}
