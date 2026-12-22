# @openprim/forms-react

Renders a form and a submissions table in React.

```sh
npm install @openprim/forms-react @openprim/forms react react-dom
```

```tsx
import type { FormDef } from '@openprim/forms'
import { FormRenderer, type SubmitFn } from '@openprim/forms-react'

const contact: FormDef = {
  id: 'contact',
  fields: [
    { name: 'email', type: 'email', label: 'Email', required: true },
    { name: 'message', type: 'textarea', label: 'Message' },
  ],
}

const submit: SubmitFn = async (formId, data, renderToken) => {
  const response = await fetch(`/api/forms/${formId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data, renderToken }),
  })
  return response.json()
}

export function Contact({ renderToken }: { renderToken: string }) {
  return <FormRenderer form={contact} submit={submit} renderToken={renderToken} onSuccess={(id) => console.log('stored', id)} />
}
```

`SubmissionsTable` lists what came in, for an admin page.

## Limits

The browser only sends the form. Validate it and check for spam on the server with [`@openprim/forms`](https://www.npmjs.com/package/@openprim/forms).
