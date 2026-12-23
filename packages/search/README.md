# @openprim/search

One search across everything in your app, with results grouped by type.

More on the package page: [openprim.net/packages/search](https://openprim.net/packages/search)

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

Write a provider for each kind of record you want to search. [`@openprim/content`](https://www.npmjs.com/package/@openprim/content) has one for posts and pages. The query comes in the format that Postgres's `to_tsquery` reads, so pass it as a bound parameter. To page through results, search one kind at a time.
