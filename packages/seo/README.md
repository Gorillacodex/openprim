# @openprim/seo

Sitemaps, robots.txt, canonical URLs, hreflang and structured data.

More on the package page: [openprim.net/packages/seo](https://openprim.net/packages/seo)

```sh
npm install @openprim/seo
```

```ts
import { buildOrganization, renderJsonLdScript } from '@openprim/seo/jsonld'
import { buildRobotsTxt } from '@openprim/seo/robots'
import { buildUrlEntry, renderUrlSet } from '@openprim/seo/sitemap'

const sitemap = renderUrlSet([
  buildUrlEntry('https://example.com/', { lastmod: '2026-01-15' }),
  buildUrlEntry('https://example.com/about'),
])

const robots = buildRobotsTxt({
  sitemapUrl: 'https://example.com/sitemap.xml',
  disallowPaths: ['/admin'],
  groups: [{ userAgents: ['GPTBot'], disallow: ['/'] }],
})

const script = renderJsonLdScript(buildOrganization({ name: 'Example', url: 'https://example.com' }))
```

Import each part by its path. `/canonical` builds page addresses, `/hreflang` links the language versions of a page, and `/gate` decides whether a page can be indexed. The structured data covers organizations, websites and breadcrumbs.
