# @openprim/content-react

A content editor for React with autosave, plus a consent banner.

More on the package page: [openprim.net/packages/content-react](https://openprim.net/packages/content-react)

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

`useAutosave` saves an entry while someone types. `useConsent` tells you what the visitor chose, so you can load analytics once they agree.

You'll write the `ContentClient`. Check permissions and sanitize the HTML in the routes it calls.
