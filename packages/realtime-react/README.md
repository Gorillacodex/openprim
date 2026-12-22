# @openprim/realtime-react

React provider and hooks for live events and presence.

```sh
npm install @openprim/realtime-react @openprim/realtime react
```

```tsx
import { createRealtimeClient } from '@openprim/realtime/client'
import { RealtimeProvider, useChannel, usePresence } from '@openprim/realtime-react'

const client = createRealtimeClient({ url: 'wss://example.com/live' })

export function Room() {
  return (
    <RealtimeProvider client={client}>
      <Status />
    </RealtimeProvider>
  )
}

function Status() {
  const { status, lastFrame } = useChannel()
  const { online } = usePresence()
  return <p>{status}, {online.length} online, last event: {lastFrame?.type ?? 'none'}</p>
}
```

All hooks under one provider share one connection. It opens with the first hook and closes after the last.

## Limits

- Your server decides who is online and sends the list in a `presence` event.
- The server helpers in [`@openprim/realtime`](https://www.npmjs.com/package/@openprim/realtime) run on Cloudflare Workers.
