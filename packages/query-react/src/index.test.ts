import { describe, expect, it } from 'vitest'

describe('@openprim/query-react package contract', () => {
  it('loads each standalone subpath module', async () => {
    await expect(import('./persist')).resolves.toBeDefined()
    await expect(import('./prefetch')).resolves.toBeDefined()
    await expect(import('./optimistic')).resolves.toBeDefined()
    await expect(import('./broadcast')).resolves.toBeDefined()
  })
})
