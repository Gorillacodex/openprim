# @openprim/menus-react

A React menu editor and menu hooks.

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

`useMenus` and `useMenuTree` give you the data if you want to build your own screen. [`@openprim/menus`](https://www.npmjs.com/package/@openprim/menus) stores the menus.

## Limits

You write the `MenuClient`. Its routes must check who may edit menus.
