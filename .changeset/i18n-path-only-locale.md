---
"@openprim/i18n": minor
---

`resolveLocale` accepts an optional third argument, `{ sources }`, that lists which of `'path'`, `'cookie'` and `'accept-language'` to consult and in what order. Pass `{ sources: ['path'] }` on SEO sites so `/` always resolves to the default locale regardless of the visitor's cookie or `Accept-Language`. Calls without the argument behave as before.
