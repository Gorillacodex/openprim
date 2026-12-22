# @openprim/content-react

React editor form with autosave, content hooks and a consent banner.

```sh
npm install @openprim/content-react react react-dom
```

```tsx
import { ConsentBanner, ContentEditorForm, useContentList, type ContentClient } from '@openprim/content-react'

export function Posts({ client }: { client: ContentClient }) {
  const { entries, loading, error, reload } = useContentList(client, { type: 'post' })
  if (error) return <p role="alert">{error.message}</p>
  return (
    <>
      <ul aria-busy={loading}>{entries.map((entry) => <li key={entry.id}>{entry.title}</li>)}</ul>
      <ContentEditorForm client={client} entry={null} onSaved={reload} />
      <ConsentBanner version="2026-01" policyHref="/privacy" />
    </>
  )
}
```

`useAutosave` saves an entry while someone types. `useConsent` reads the visitor's choice, so you can load analytics only after they agree.

## Limits

- You write the `ContentClient`. Its routes must check permissions and sanitize HTML on the server.
- The consent banner records a choice. Blocking the scripts is up to you.
