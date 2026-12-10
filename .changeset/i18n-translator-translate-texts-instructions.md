---
"@openprim/i18n-translator": minor
---

`translateTexts` takes optional `instructions`: host text for the model (the site's domain, its terms, its tone), sent as a system message before the translation prompt. The prompt, with its JSON-object rules, is unchanged and stays the last message, so those rules win. Omitted or blank, no system message is sent. They are trimmed and capped at 8,000 characters; longer rejects with a `RangeError` before any request.
