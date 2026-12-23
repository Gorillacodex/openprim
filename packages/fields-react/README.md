# @openprim/fields-react

React editors for custom fields and content blocks.

More on the package page: [openprim.net/packages/fields-react](https://openprim.net/packages/fields-react)

```sh
npm install @openprim/fields-react react react-dom
```

```tsx
import { FieldValuesForm, type FieldValueMap, type ResolvedFieldGroup } from '@openprim/fields-react'

export function ProductFields(props: {
  groups: ResolvedFieldGroup[]
  save: (groupId: string, values: FieldValueMap) => Promise<void>
}) {
  return (
    <FieldValuesForm
      groups={props.groups}
      onSubmit={async (changed) => {
        for (const { groupId, values } of changed) await props.save(groupId, values)
      }}
    />
  )
}
```

`FieldGroupEditor` lets people define the fields, and `BlockDocumentEditor` edits content blocks. [`@openprim/fields`](https://www.npmjs.com/package/@openprim/fields) stores the values. Check them again on your server before you save.
