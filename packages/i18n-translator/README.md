# @openprim/i18n-translator

Translates your content with AI and keeps track of what needs redoing.

More on the package page: [openprim.net/packages/i18n-translator](https://openprim.net/packages/i18n-translator)

```sh
npm install @openprim/i18n-translator @openprim/ai drizzle-orm
```

```ts
import { makeGoogleAdapter } from '@openprim/ai/google'
import { translateTexts } from '@openprim/i18n-translator'

declare const apiKey: string // from your secret store

const { fields } = await translateTexts({
  sourceLocale: 'en',
  targetLocale: 'de',
  fields: { title: 'Oak table', body: 'Seats six.' },
  fallbackChain: [{ adapter: makeGoogleAdapter({ apiKey }), model: 'your-model-id' }],
  instructions: 'A furniture shop. Address the reader as "du".',
})
```

`translateTexts` hands you the translations. `translateEntity` translates a record and saves the result with [`@openprim/i18n-content`](https://www.npmjs.com/package/@openprim/i18n-content), and `createTranslationWorker` redoes out-of-date ones in a background job.

You pick the model and bring the API key. Have someone read the important texts before you publish them.
