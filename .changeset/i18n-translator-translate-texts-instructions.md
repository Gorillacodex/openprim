---
"@openprim/i18n-translator": minor
---

`translateTexts` sends the library's format rules as the system message (only one JSON object, exactly the given field keys with string values, placeholder tokens and line breaks kept; they win over any other instruction), and takes optional `instructions`: host style guidance (the site's domain, its terms, its tone), placed in the user message in a labelled `<style-guidance>` block below the format rules and before the fields. A conflicting instruction cannot change the answer's form, and the parser stays the final check (`GenerationResponseError` for an answer that is not the fields' JSON object). Omitted or blank, no guidance block is sent. Instructions are trimmed and capped at 8,000 characters; longer rejects with a `RangeError` before any request. `translateEntity`'s request is unchanged.
