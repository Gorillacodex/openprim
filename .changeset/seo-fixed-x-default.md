---
"@openprim/seo": minor
---

`buildHrefLangs` now declares the same `x-default` for every locale of a page, as Google expects. **Behaviour change:** `x-default` used to point at the `current` locale's URL; it now points at `locales[0]`, or at the locale passed as the new optional fourth argument `{ xDefault }`. The `current` argument no longer affects the result and is kept only for compatibility.