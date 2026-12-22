# @openprim/notifications-react

A notification bell and list for React.

```sh
npm install @openprim/notifications-react react react-dom
```

```tsx
import { useState } from 'react'
import { NotificationBell, NotificationList, type NotificationClient } from '@openprim/notifications-react'

export function Notifications({ client }: { client: NotificationClient }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <NotificationBell client={client} onOpen={() => setOpen(!open)} />
      {open && <NotificationList client={client} emptyState={<p>Nothing new.</p>} />}
    </>
  )
}
```

`useNotifications(client, { pollMs })` gives you the same data for your own design. The inbox itself is in [`@openprim/notifications`](https://www.npmjs.com/package/@openprim/notifications).

## Limits

You write the `NotificationClient`. Its routes must take the user from the session, never from the request.
