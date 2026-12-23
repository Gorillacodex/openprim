# @openprim/commerce-catalog-react

React hooks for product pages and lists.

More on the package page: [openprim.net/packages/commerce-catalog-react](https://openprim.net/packages/commerce-catalog-react)

```sh
npm install @openprim/commerce-catalog-react react react-dom
```

```tsx
import { CatalogProvider, reviveProduct, useProductBySlug, type CatalogClient } from '@openprim/commerce-catalog-react'

/** One method of your client: call your own route and restore the dates and bigint prices that JSON cannot carry. */
export const getProductBySlug: CatalogClient['getProductBySlug'] = async (slug) => {
  const response = await fetch(`/api/products/${encodeURIComponent(slug)}`)
  return response.status === 404 ? null : reviveProduct(await response.json())
}

export function ProductPage({ client, slug }: { client: CatalogClient; slug: string }) {
  return (
    <CatalogProvider client={client}>
      <ProductTitle slug={slug} />
    </CatalogProvider>
  )
}

function ProductTitle({ slug }: { slug: string }) {
  const { product, loading, error } = useProductBySlug(slug)
  if (loading) return <p>Loading</p>
  if (error) return <p role="alert">{error.message}</p>
  return <h1>{product?.title ?? 'Not found'}</h1>
}
```

`useProductById` and `useProductList` work the same way. You'll write the `CatalogClient` and the routes it calls, and those routes decide which products a visitor can see.
