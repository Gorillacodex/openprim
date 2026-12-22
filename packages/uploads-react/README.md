# @openprim/uploads-react

React hooks for uploading, plus a media library component.

```sh
npm install @openprim/uploads-react react react-dom
```

```tsx
import { MediaLibrary, useUpload, type MediaClient } from '@openprim/uploads-react'

export function Avatar({ client, onPick }: { client: MediaClient; onPick: (url: string) => void }) {
  const { upload, uploading, progress, error } = useUpload(client)
  return (
    <>
      <input
        type="file"
        accept="image/*"
        aria-label="Upload a picture"
        disabled={uploading}
        onChange={(event) => {
          const file = event.target.files?.[0]
          // A failure is also in `error`, so the rejection needs no second handler.
          if (file) upload(file).then((item) => onPick(item.url), () => {})
        }}
      />
      {uploading && <progress value={progress} />}
      {error && <p role="alert">{error.message}</p>}
      <MediaLibrary client={client} onSelect={(item) => onPick(item.url)} allowDelete={false} />
    </>
  )
}
```

You write the `MediaClient`: `upload`, `list` and `remove` call routes on your server.

## Limits

- Check the file's size and type on the server, for example with [`@openprim/uploads`](https://www.npmjs.com/package/@openprim/uploads).
- `useUpload` handles one file at a time.
