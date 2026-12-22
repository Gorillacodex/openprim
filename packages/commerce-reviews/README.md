# @openprim/commerce-reviews

Ratings and reviews with purchase checks, moderation and seller replies.

```sh
npm install @openprim/commerce-reviews @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import {
  getRatingAggregate, listReviews, moderateReview, pushReviewsSchema, reviewsSchema, submitReview,
} from '@openprim/commerce-reviews'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: reviewsSchema })
await pushReviewsSchema(db)

const productId = '11111111-1111-4111-8111-111111111111'
const review = await submitReview(
  db,
  {
    productId,
    userId: '22222222-2222-4222-8222-222222222222',
    purchaseId: '33333333-3333-4333-8333-333333333333',
    vendorId: null,
    rating: 5,
    body: 'Fits well.',
  },
  // Look the purchase up in your own orders.
  { verifiedPurchase: { hasPurchased: async (userId, product, purchaseId) => Boolean(userId && product && purchaseId) } },
)

await moderateReview(db, review.id, 'approve')
const { items } = await listReviews(db, productId, { audience: 'public' })
const { avg, count } = await getRatingAggregate(db, productId)
```

PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- You supply the purchase check. Without a purchase, `submitReview` throws `NotPurchasedError`.
- Check who may moderate or reply before you call `moderateReview` or `replyToReview`.
- IDs are UUIDs.
