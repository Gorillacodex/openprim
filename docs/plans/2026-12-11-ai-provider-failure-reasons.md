# Provider failure reasons: plan

Spec: `docs/specs/2026-12-11-ai-provider-failure-reasons.md`.

1. Tests first: `packages/ai/src/google-failure-reasons.test.ts` (every Google answer the spec lists, through `callWithMetadata`, `call` and `listModels`, the injected client, the redaction and `withTimeout`), and `translateTexts`' unusable answers in `packages/i18n-translator/src/translate-texts.test.ts`.
2. `@openprim/ai` `index.ts`: `ProviderFailure`, `ProviderFailureReason`, the closed lists `PROVIDER_STATUSES` and `PROVIDER_DETAIL_REASONS`, `providerFailureOf` (every error class keeps its failure through it; never the provider's message); the optional `failure` on `AIError` and the constructors; `withTimeout`'s reason.
3. `google.ts`: one reading of Google's error answer (`googleAnswerError`) for the REST path and the injected client's errors; the class by HTTP status as before; the catch blocks keep the failure (re-redacted); the text call's blocked reply.
4. `@openprim/i18n-translator` `translateTexts`: the reason of an unusable answer.
5. README and changesets. The existing conformance and list tests stay as they are.
