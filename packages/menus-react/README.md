# @openprim/menus-react

A menu editor for React.

More on the package page: [openprim.net/packages/menus-react](https://openprim.net/packages/menus-react)

```sh
npm install @openprim/menus-react react react-dom
```

```tsx
import { MenuEditor, MenuProvider, type MenuClient } from '@openprim/menus-react'

export function MenuPage({ client }: { client: MenuClient }) {
  return (
    <MenuProvider client={client}>
      <MenuEditor
        menuKey="main"
        availableTargets={[{ entityType: 'category', entityId: 'tables', label: 'Tables' }]}
      />
    </MenuProvider>
  )
}
```

To build your own screen, use `useMenus` and `useMenuTree`. [`@openprim/menus`](https://www.npmjs.com/package/@openprim/menus) stores the menus. You'll write the `MenuClient`, and the routes it calls should check who can edit menus.
