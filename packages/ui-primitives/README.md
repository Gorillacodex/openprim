# OpenPrim UI primitives

More on the package page: [openprim.net/packages/ui-primitives](https://openprim.net/packages/ui-primitives)

Choose a UI engine and install its peer packages with `@openprim/ui-primitives`.

## Radix

```sh
npm install @openprim/ui-primitives react react-dom react-day-picker \
  @radix-ui/react-avatar @radix-ui/react-checkbox @radix-ui/react-dialog @radix-ui/react-direction@1.1.4 \
  @radix-ui/react-dropdown-menu @radix-ui/react-radio-group @radix-ui/react-select \
  @radix-ui/react-slot @radix-ui/react-switch @radix-ui/react-tabs \
  @radix-ui/react-toast @radix-ui/react-tooltip
```

```tsx
import { Button } from '@openprim/ui-primitives/radix'
```

### Reading direction

Set `dir="rtl"` on the document so the direction also applies to portalled content. Pass the same direction to the React provider in each React island that uses Radix components.

```tsx
import type { ReactNode } from 'react'
import { DirectionProvider } from '@openprim/ui-primitives/direction'

export function Island({ children }: { children: ReactNode }) {
  return <DirectionProvider dir="rtl">{children}</DirectionProvider>
}
```

Use `useDirection` from the same entry point to read the current direction in a React component.
The provider and Radix components must resolve to the same installed instance of `@radix-ui/react-direction`.

## Astryx

```sh
npm install @openprim/ui-primitives react react-dom @astryxdesign/core@0.6.2
```

```tsx
import { Button } from '@openprim/ui-primitives/astryx'

export function SaveButton() {
  return <Button label="Save" />
}
```

Set `"moduleResolution": "bundler"` in your `tsconfig.json`, so TypeScript finds the Astryx types.

Additional capabilities have their own peers. Install `@tanstack/react-virtual` to use the `/virtual` entry point. The `/editor-widget` entry point uses the peers listed in the manifest for `@openprim/ui-editor`.
