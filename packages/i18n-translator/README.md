# @openprim/i18n-translator

Translates stored content with an AI model and tracks what needs redoing.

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

`translateTexts` stores nothing. `translateEntity` translates a record and saves the result with [`@openprim/i18n-content`](https://www.npmjs.com/package/@openprim/i18n-content). `createTranslationWorker` redoes stale translations in a background job.

## Limits

- You bring the model, its key and its cost.
- The answer is checked for shape, not for meaning. Have someone read the texts that matter.
