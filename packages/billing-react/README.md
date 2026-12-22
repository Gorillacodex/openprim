# @openprim/billing-react

Stripe payment form and confirmation hooks for React.

```sh
npm install @openprim/billing-react @stripe/stripe-js @stripe/react-stripe-js react react-dom
```

```tsx
import { PaymentElement, StripePaymentProvider, useConfirmPayment } from '@openprim/billing-react'

export function Pay({ publishableKey, clientSecret }: { publishableKey: string; clientSecret: string }) {
  return (
    <StripePaymentProvider publishableKey={publishableKey} clientSecret={clientSecret}>
      <PaymentElement />
      <PayButton />
    </StripePaymentProvider>
  )
}

function PayButton() {
  const { confirm, status, error } = useConfirmPayment()
  return (
    <>
      <button
        disabled={status === 'confirming'}
        onClick={() => void confirm({ returnUrl: 'https://shop.example.com/orders' })}
      >
        Pay
      </button>
      {error && <p role="alert">{error.message}</p>}
    </>
  )
}
```

The `clientSecret` comes from a charge your server started, for example with [`@openprim/billing`](https://www.npmjs.com/package/@openprim/billing).

## Limits

- Stripe is the only provider here.
- `succeeded` means that the browser step finished. Deliver the order when your server receives the payment webhook.
