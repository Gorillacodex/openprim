# @openprim/ui-editor

A rich text editor for React, built on Tiptap.

More on the package page: [openprim.net/packages/ui-editor](https://openprim.net/packages/ui-editor)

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

npm installs the Tiptap packages for you. With another package manager, add the peers listed in `package.json`.

You get bold, italic, two heading levels, bullet lists, undo, and left-to-right or right-to-left text. Pass `extensions` to change the set, and `renderToolbar` for your own toolbar. The value is HTML from the browser, so sanitize it on your server before you store or show it.
