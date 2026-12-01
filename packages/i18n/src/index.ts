export type NestedMessages = { readonly [key: string]: string | NestedMessages }

export interface I18n<L extends string = string> {
  locales: readonly L[]
  defaultLocale: L
  messages: Record<L, NestedMessages>
}

export class I18nConfigError extends Error {
  constructor(message: string, public readonly offending: Record<string, unknown>) {
    super(message)
    this.name = 'I18nConfigError'
  }
}

export function createI18n<L extends string>(config: I18n<L>): I18n<L> {
  if (!(config.locales as readonly string[]).includes(config.defaultLocale)) {
    throw new I18nConfigError(
      `createI18n: defaultLocale "${config.defaultLocale}" not in locales [${config.locales.join(', ')}]`,
      { defaultLocale: config.defaultLocale, locales: config.locales },
    )
  }
  for (const locale of config.locales) {
    if (!Object.hasOwn(config.messages, locale)) {
      throw new I18nConfigError(
        `createI18n: messages missing entry for locale "${locale}"`,
        { missingLocale: locale, locales: config.locales },
      )
    }
  }
  return Object.freeze({ ...config }) as I18n<L>
}

const TOKEN = /\{(\w+)\}/g
const DUAL_TOKEN = /\{\{(\w+)\}\}|\{(\w+)\}/g

/** Literal substitution only; rendering/HTML escaping remains the host's responsibility. */
export function interpolate(
  template: string,
  vars: Record<string, string | number>,
  options?: { doubleBraces?: boolean },
): string {
  return template.replace(options?.doubleBraces ? DUAL_TOKEN : TOKEN,
    (match: string, first: string | undefined, second?: string) => {
      const key = first ?? second!
      return Object.hasOwn(vars, key) ? String(vars[key]) : match
    })
}

function resolveMessage(table: NestedMessages | undefined, key: string): string | undefined {
  if (!table) return undefined
  const direct = table[key]
  if (typeof direct === 'string') return direct
  if (!key.includes('.')) return undefined
  let cur: unknown = table
  for (const part of key.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as NestedMessages)[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

export function t<L extends string>(
  i18n: I18n<L>,
  locale: L,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const table = i18n.messages[locale] ?? i18n.messages[i18n.defaultLocale]
  const str =
    resolveMessage(table, key) ??
    resolveMessage(i18n.messages[i18n.defaultLocale], key) ??
    key
  return vars ? interpolate(str, vars) : str
}

export type LocaleSource = 'path' | 'cookie' | 'accept-language'

export interface ResolveLocaleOptions {
  /**
   * Sources consulted in order before falling back to `defaultLocale`.
   * Defaults to `['path', 'cookie', 'accept-language']`. Pass `['path']` when every URL must
   * render exactly one locale (SEO sites, shared caches keyed by URL).
   */
  sources?: readonly LocaleSource[]
}

const DEFAULT_LOCALE_SOURCES: readonly LocaleSource[] = ['path', 'cookie', 'accept-language']

function localeFromSource(request: Request, source: LocaleSource, locales: readonly string[]): string | undefined {
  if (source === 'path') {
    const seg = new URL(request.url).pathname.split('/')[1]
    return seg && locales.includes(seg) ? seg : undefined
  }
  if (source === 'cookie') {
    const cookie = request.headers.get('cookie') ?? ''
    const m = cookie.match(/(?:^|;\s*)locale=([^;]+)/)
    return m && locales.includes(m[1]!) ? m[1] : undefined
  }
  if (source !== 'accept-language') return undefined
  const al = request.headers.get('accept-language') ?? ''
  for (const part of al.split(',')) {
    const code = part.trim().split(/[-;]/)[0]
    if (code && locales.includes(code)) return code
  }
  return undefined
}

export function resolveLocale<L extends string>(
  i18n: I18n<L>,
  request: Request,
  options?: ResolveLocaleOptions,
): L {
  const locales = i18n.locales as readonly string[]
  for (const source of options?.sources ?? DEFAULT_LOCALE_SOURCES) {
    const locale = localeFromSource(request, source, locales)
    if (locale !== undefined) return locale as L
  }
  return i18n.defaultLocale
}
