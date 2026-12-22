# @openprim/ui-tokens

Design tokens and a theme engine for color, spacing, radius and type.

```sh
npm install @openprim/ui-tokens tailwindcss
```

```css
@import "tailwindcss";
@import "@openprim/ui-tokens/base.css";
@import "@openprim/ui-tokens/theme.css";
```

Now classes such as `bg-surface`, `text-fg-muted` and `rounded-md` follow the tokens. Turn your own colors into CSS with the theme engine:

```ts
import { themeToCss, validateContrast, type PaletteSet } from '@openprim/ui-tokens/theme-engine'

export function buildThemeCss(theme: PaletteSet): string {
  const report = validateContrast(theme)
  if (!report.pass) throw new Error(`${report.failures.length} color pairs are too close to read`)
  return themeToCss(theme)
}
```

The CSS applies to elements with matching `data-theme` and `data-palette` attributes. It follows the system's light or dark setting unless you set `data-mode`.

## Limits

- `base.css` is dark. Light mode comes from your theme.
- A theme sets the named colors. The numbered shades, such as `--openprim-accent-9`, keep their defaults, and the buttons in `@openprim/ui-primitives` use those. Override the shades yourself to recolor them.
- There are no spacing tokens.
