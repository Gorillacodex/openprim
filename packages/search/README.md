# @openprim/search

Runs one cleaned-up query across the search providers you write, and groups the results.

```sh
npm install @openprim/search
```

```ts
import { searchEntities, type SearchProvider } from '@openprim/search'

type Context = { userId: string }

const products: SearchProvider<Context> = async (query, context, { limit, offset }) => {
  // Search your own index here, only for rows this user may see.
  console.log(query, context.userId, limit, offset) // oak:* & tab:* ...
  return { hits: [{ entityType: 'product', id: 'product-1', rank: 1, title: 'Oak table' }], total: 1 }
}

const { groups, nextCursor } = await searchEntities(
  { product: products },
  { query: 'oak tab', ctx: { userId: 'user-1' }, limit: 20 },
)
```

[`@openprim/content`](https://www.npmjs.com/package/@openprim/content) has a provider for posts and pages.

## Limits

- It has no index of its own. You write a provider for each kind of record.
- The query reaches your provider in the form PostgreSQL's `to_tsquery` reads. Pass it as a bound parameter.
- Paging works when one kind of record is searched. With several, you get the first page of each.
