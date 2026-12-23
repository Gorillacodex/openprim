# @openprim/i18n

Translations, plurals, number formats, right-to-left text and locale URLs.

More on the package page: [openprim.net/packages/i18n](https://openprim.net/packages/i18n)

```sh
npm install @openprim/i18n
```

```ts
import { createI18n, resolveLocale, t } from '@openprim/i18n'
import { formatCurrency } from '@openprim/i18n/format'
import { plural } from '@openprim/i18n/plural'
import { dir } from '@openprim/i18n/rtl'

const i18n = createI18n({
  locales: ['en', 'he'],
  defaultLocale: 'en',
  messages: { en: { cart: { title: 'Cart for {name}' } }, he: { cart: { title: 'העגלה של {name}' } } },
})

const locale = resolveLocale(i18n, new Request('https://example.com/he/cart')) // 'he'
t(i18n, locale, 'cart.title', { name: 'Ada' })
dir(locale) // 'rtl'
formatCurrency('en', 1234.5, 'EUR') // '€1,234.50'
plural('en', 2, { one: '{count} item', other: '{count} items' }) // '2 items'
```

| Import | What it has |
| --- | --- |
| `@openprim/i18n/routing` | Read and build locale URLs such as `/he/cart` |
| `@openprim/i18n/loader` | Load message files on demand |
| `@openprim/i18n/zod` | Translated messages for Zod errors (peer: `zod`) |

If a message is missing, `t` uses the default locale, then the key itself. Escape the result before you put it in HTML. For React, there's [`@openprim/i18n-react`](https://www.npmjs.com/package/@openprim/i18n-react).
