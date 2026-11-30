import { describe, expect, it } from 'vitest'
import { createPreloader, isPreloadError } from '@platform-modules/util/preload'
import { bindPreloadIntent, installPreloadPolicy } from '@platform-modules/util/preload/browser'
import { createQueryPreloadTask } from '@platform-modules/query-react/prefetch'
import { QueryClient, queryOptions } from '@tanstack/react-query'

describe('published-shape navigation preparation consumer', () => {
  it('consumes actual entrypoint exports and shares data with a foreground fetch', async () => {
    const client = new QueryClient(), preloader = createPreloader({ ready: true })
    const options = queryOptions({ queryKey: ['fixture', 1], queryFn: async () => ({ id: 1 }), staleTime: 1000 })
    expect((await preloader.schedule(createQueryPreloadTask(client, options)).done).status).toBe('ready')
    expect(await client.fetchQuery(options)).toEqual({ id: 1 })
    preloader.dispose(); client.clear()
  })
  it('has a framework-neutral native adapter with safe failure outcomes', async () => {
    const preloader = createPreloader({ ready: true })
    const cleanup = installPreloadPolicy(preloader)
    expect(typeof bindPreloadIntent).toBe('function')
    const result = await preloader.schedule({ key: 'failure', run() { throw Error('fixture failure') } }).done
    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(isPreloadError(result.error)).toBe(true)
    cleanup(); preloader.dispose()
  })
})
