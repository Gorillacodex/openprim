# @openprim/ui-editor

A rich-text editor for React, built on Tiptap.

```sh
npm install @openprim/ui-editor react react-dom
```

```tsx
import { useState } from 'react'
import { RichTextEditor } from '@openprim/ui-editor'

export function BodyField() {
  const [html, setHtml] = useState('<p>Hello</p>')
  return <RichTextEditor value={html} onChange={setHtml} aria-label="Body" />
}
```

npm installs the Tiptap packages it needs. With another package manager, add the peers listed in `package.json`.

It has bold, italic, two heading levels, bullet lists, undo, and left-to-right or right-to-left text. Pass `extensions` for a different set and `renderToolbar` for your own toolbar.

## Limits

The value is HTML from the browser. Sanitize it on the server before you store or show it.
