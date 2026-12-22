# @openprim/i18n-react

React provider and hooks for translations and text direction.

```sh
npm install @openprim/i18n-react @openprim/i18n react
```

```tsx
import { createI18n } from '@openprim/i18n'
import { DirectionProvider, I18nProvider, LanguageSwitcher, useDirection, useT } from '@openprim/i18n-react'

const i18n = createI18n({
  locales: ['en', 'he'],
  defaultLocale: 'en',
  messages: { en: { cart: { title: 'Your cart' } }, he: { cart: { title: 'העגלה שלך' } } },
})

export function App({ locale, setLocale }: { locale: string; setLocale: (locale: string) => void }) {
  return (
    <I18nProvider i18n={i18n} locale={locale}>
      <DirectionProvider>
        <nav aria-label="Language">
          <LanguageSwitcher locales={i18n.locales} onChange={setLocale} />
        </nav>
        <Cart />
      </DirectionProvider>
    </I18nProvider>
  )
}

function Cart() {
  const t = useT('cart')
  return <h1 dir={useDirection()}>{t('title')}</h1>
}
```

`@openprim/i18n-react/store` keeps the chosen locale in a Zustand store (peer: `zustand`).

## Limits

You hold the current locale and pass it in. Set `lang` and `dir` on the `<html>` element yourself.
