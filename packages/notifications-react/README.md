# @openprim/notifications-react

A notification bell and list for React.

More on the package page: [openprim.net/packages/notifications-react](https://openprim.net/packages/notifications-react)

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

For your own design, `useNotifications(client, { pollMs })` gives you the same data. [`@openprim/notifications`](https://www.npmjs.com/package/@openprim/notifications) runs the inbox. You'll write the `NotificationClient`, and the routes it calls should read the user from the session.
