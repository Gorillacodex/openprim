# @openprim/commerce-reviews-react

React hooks for showing and submitting reviews.

```sh
npm install @openprim/commerce-reviews-react react react-dom
```

```tsx
import { ReviewsProvider, useReviewList, useSubmitReview, type ReviewsClient } from '@openprim/commerce-reviews-react'

export function Reviews(props: { client: ReviewsClient; productId: string; purchaseId: string }) {
  return (
    <ReviewsProvider client={props.client}>
      <ReviewList productId={props.productId} />
      <RateButton productId={props.productId} purchaseId={props.purchaseId} />
    </ReviewsProvider>
  )
}

function ReviewList({ productId }: { productId: string }) {
  const { data, error } = useReviewList(productId)
  if (error) return <p role="alert">{error.message}</p>
  return <ul>{data?.items.map((review) => <li key={review.id}>{review.rating} of 5: {review.body}</li>)}</ul>
}

function RateButton({ productId, purchaseId }: { productId: string; purchaseId: string }) {
  const { submit, pending } = useSubmitReview()
  return (
    <button disabled={pending} onClick={() => void submit({ productId, purchaseId, rating: 5 })}>
      Rate it 5 of 5
    </button>
  )
}
```

The client returns the parsed JSON of your routes; the hooks check it and restore its dates.

## Limits

You write the `ReviewsClient` and the routes behind it. The submit route must take the user from the session.
