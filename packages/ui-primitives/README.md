# OpenPrim UI primitives

Choose a UI engine and install its peer packages with `@openprim/ui-primitives`.

## Radix

```sh
npm install @openprim/ui-primitives@0.1.0 react react-dom react-day-picker \
  @radix-ui/react-avatar @radix-ui/react-checkbox @radix-ui/react-dialog \
  @radix-ui/react-dropdown-menu @radix-ui/react-radio-group @radix-ui/react-select \
  @radix-ui/react-slot @radix-ui/react-switch @radix-ui/react-tabs \
  @radix-ui/react-toast @radix-ui/react-tooltip
```

```tsx
import { Button } from '@openprim/ui-primitives/radix'
```

## Astryx

```sh
npm install @openprim/ui-primitives@0.1.0 react react-dom @astryxdesign/core@0.6.2
```

```tsx
import { Button } from '@openprim/ui-primitives/astryx'
```

Additional capabilities have their own peers. Install `@tanstack/react-virtual` to use the `/virtual` entry point. The `/editor-widget` entry point uses the peers listed in the manifest for `@openprim/ui-editor`.
