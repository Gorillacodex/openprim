import type { FallbackChainEntry } from '@openprim/ai'

export interface SourceTextProvider {
  getSourceText(args: {
    entityType: string
    entityId: string
    fields: readonly string[]
  }): Promise<{ locale: string; fields: Record<string, string> }>
}

export type EntityTranslationStatus = 'missing' | 'failed' | 'partial' | 'stale' | 'complete'

export interface TranslateEntityArgs {
  entityType: string
  entityId: string
  fields: readonly string[]
  targetLocales: readonly string[]
  source: SourceTextProvider
  modelId?: string
  /**
   * Exact, host-resolved provider/model order. Entries are already bound to
   * host credentials. When omitted, the translator's compatibility defaults
   * are used. An explicitly empty chain fails closed.
   */
  fallbackChain?: readonly FallbackChainEntry[]
  skipUnchanged?: boolean
}

export interface TranslateTextsArgs {
  sourceLocale: string
  targetLocale: string
  /** Field key to source text. Keys are echoed back; an empty text is not sent. */
  fields: Readonly<Record<string, string>>
  /** Exact, host-resolved provider/model order, bound to host credentials. Required: no compatibility defaults. */
  fallbackChain: readonly FallbackChainEntry[]
  /** Overrides the first entry's model. */
  modelId?: string
  /** Per-attempt timeout (executeWithFallback's; default 30 s). */
  timeoutMs?: number
  maxTokens?: number
  /**
   * Optional host instructions for the model (the site's domain, its terms, its tone): style guidance, sent in the user message,
   * labelled, below the format rules. The library's format rules (one JSON object, the same field keys, placeholders kept) are the
   * system message and win over anything here; the parser still checks the answer. Blank or omitted: no guidance block. Trimmed;
   * at most 8,000 characters, or translateTexts rejects with a RangeError before any request.
   */
  instructions?: string
}

export interface TranslateTextsResult {
  /** Every requested key with its translation ('' for an empty source). */
  fields: Record<string, string>
  /** The model and provider that answered. */
  model: string
  provider: string
}

export type FieldOutcome = { fieldKey: string; outcome: 'OK' | 'SKIPPED' | 'FAILED' }

export type LocaleResult = { locale: string; fields: FieldOutcome[] }

export type EntityTranslationResult = { results: LocaleResult[] }

export interface GetEntityTranslationStatusArgs {
  entityType: string
  entityId: string
  locale: string
  fields: readonly string[]
}

export interface GetEntityTranslationStatusForArgs {
  entityType: string
  entityIds: readonly string[]
  locale: string
  fields: readonly string[]
}

export interface StaleUnit {
  entityType: string
  entityId: string
  fieldKey: string
  locale: string
  sourceHash: string
}

export interface TranslationWorker {
  runSweep(args?: { limitPerLocale?: number }): Promise<void>
}
