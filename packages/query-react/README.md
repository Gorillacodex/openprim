# @platform-modules/query-react

Opt-in headless TanStack Query helpers. React and TanStack remain adopter-supplied peers; other platform modules do not depend on this package.

## Navigation preparation

Shared scheduling is independently available in `@platform-modules/util/preload`; no router or UI kit is required.

```tsx
import { createPreloader } from '@platform-modules/util/preload'
import { installPreloadPolicy, warmPreloads } from '@platform-modules/util/preload/browser'
import { createQueryPreloadTask, usePrefetchOnIntent } from '@platform-modules/query-react/prefetch'

// Construct once per application identity scope, never on every link render.
const coordinator = createPreloader()
const task = createQueryPreloadTask(queryClient, listQueryOptions())
const stopPolicy = installPreloadPolicy(coordinator)
// After the actual initial page is usable:
coordinator.setReady(true)
const stopWarmup = warmPreloads(coordinator, [task])
// In a component under QueryClientProvider:
const handlers = usePrefetchOnIntent(task.key, (_client, { signal }) => task.run(signal), { preloader: coordinator })
// Spread handlers on the host's semantic Link/button; navigate normally on click.
// On scope change/unmount, clean up owned work; identity cache clearing stays in the host:
stopWarmup()
stopPolicy()
coordinator.dispose()
```

Use the **same** query definitions for real screens and preparation. Use separate code-loader tasks instead of importing component bodies eagerly into a route registry. Successful work is not recorded in a permanent Set; query freshness/invalidation remains QueryClient's decision. `fetchQuery` failures become settled preparation outcomes, and the next intent may retry.

Keyboard/touch intent is immediate, hover has a short cancellable delay. Link cleanup only releases queued interest; it never cancels a request already used by a foreground screen. Scope disposal aborts owned work and prevents an old query result from committing after cancellation. Host identity changes must also clear old queries before rendering another account. No automatic disk persistence is enabled by prefetching.

Each export has co-located behavioral tests.
