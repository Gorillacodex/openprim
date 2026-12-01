import { describe, expect, it } from 'vitest'
import { createI18n, I18nConfigError, t, resolveLocale, interpolate, type LocaleSource } from './index'

const i18n = createI18n({
  locales: ['he', 'en'] as const,
  defaultLocale: 'he',
  messages: {
    he: { hello: 'שלום', greet: 'שלום {name}' },
    en: { hello: 'Hello' },
  },
})

describe('t', () => {
  it('returns the string for the locale', () => {
    expect(t(i18n, 'he', 'hello')).toBe('שלום')
    expect(t(i18n, 'en', 'hello')).toBe('Hello')
  })
  it('interpolates vars', () => {
    expect(t(i18n, 'he', 'greet', { name: 'דנה' })).toBe('שלום דנה')
  })
  it('falls back to default locale then key', () => {
    expect(t(i18n, 'en', 'greet')).toBe('שלום {name}') // missing in en -> he
    expect(t(i18n, 'he', 'missing')).toBe('missing')
  })
})

describe('resolveLocale', () => {
  it('prefers path segment', () => {
    const r = new Request('https://x.com/en/about')
    expect(resolveLocale(i18n, r)).toBe('en')
  })
  it('falls back to cookie then accept-language then default', () => {
    expect(resolveLocale(i18n, new Request('https://x.com/', { headers: { cookie: 'locale=en' } }))).toBe('en')
    expect(resolveLocale(i18n, new Request('https://x.com/', { headers: { 'accept-language': 'en-US,en;q=0.9' } }))).toBe('en')
    expect(resolveLocale(i18n, new Request('https://x.com/'))).toBe('he')
  })
  it("ignores cookie and Accept-Language under sources: ['path']", () => {
    const r = new Request('https://x.com/', {
      headers: { cookie: 'locale=en', 'accept-language': 'en-US,en;q=0.9' },
    })
    expect(resolveLocale(i18n, r, { sources: ['path'] })).toBe('he')
  })
  it("still reads the path prefix under sources: ['path']", () => {
    const r = new Request('https://x.com/en/about', { headers: { cookie: 'locale=he' } })
    expect(resolveLocale(i18n, r, { sources: ['path'] })).toBe('en')
  })
  it('consults only the listed sources, in the given order', () => {
    const r = new Request('https://x.com/en/about', {
      headers: { cookie: 'locale=he', 'accept-language': 'en' },
    })
    expect(resolveLocale(i18n, r, { sources: ['cookie', 'path'] })).toBe('he')
    expect(resolveLocale(i18n, r, { sources: ['accept-language'] })).toBe('en')
    expect(resolveLocale(i18n, r, { sources: [] })).toBe('he')
  })
  it('falls back to the default when runtime configuration names an unrecognized source', () => {
    const r = new Request('https://x.com/', { headers: { 'accept-language': 'en' } })
    expect(resolveLocale(i18n, r, { sources: ['unknown' as LocaleSource] })).toBe('he')
  })
})

describe('createI18n', () => {
  it('returns a frozen object', () => {
    expect(Object.isFrozen(i18n)).toBe(true)
  })

  it('throws I18nConfigError when defaultLocale not in locales', () => {
    expect(() =>
      createI18n({
        locales: ['en', 'de'] as const,
        defaultLocale: 'fr' as 'en' | 'de',
        messages: { en: {}, de: {} },
      }),
    ).toThrow(I18nConfigError)
  })

  it('throws I18nConfigError when messages missing a locale entry', () => {
    expect(() =>
      createI18n({
        locales: ['en', 'de'] as const,
        defaultLocale: 'en',
        messages: { en: {} } as Record<'en' | 'de', Record<string, string>>,
      }),
    ).toThrow(I18nConfigError)
  })

  it('error carries offending values', () => {
    let caught: unknown
    try {
      createI18n({
        locales: ['en'] as const,
        defaultLocale: 'fr' as 'en',
        messages: { en: {} },
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(I18nConfigError)
    expect((caught as I18nConfigError).offending).toMatchObject({ defaultLocale: 'fr' })
  })
})

describe('raw-template interpolation', () => {
  it('retains default single-brace behavior, including doubled outer braces', () => {
    expect(interpolate('Hello {name} / {{name}}', { name: 'Alex' })).toBe('Hello Alex / {Alex}')
    const instance = createI18n({ locales: ['en'], defaultLocale: 'en', messages: { en: { value: '{{name}}' } } })
    expect(t(instance, 'en', 'value', { name: 'Alex' })).toBe('{Alex}')
  })
  it('opts into both brace forms atomically and preserves unknown tokens', () => {
    expect(interpolate('שלום {name} {{name}} {missing} {{missing}}', { name: 'אלכס' }, { doubleBraces: true }))
      .toBe('שלום אלכס אלכס {missing} {{missing}}')
  })
  it('preserves zero and empty strings without recursively expanding values', () => {
    expect(interpolate('{zero}/{{empty}}/{literal}', { zero: 0, empty: '', literal: '$&{zero}' }, { doubleBraces: true }))
      .toBe('0//$&{zero}')
  })
  it('does not substitute inherited properties', () => {
    const values = Object.assign(Object.create({ inherited: 'leak' }), { own: 'ok' })
    expect(interpolate('{own}/{inherited}/{constructor}/{{toString}}', values, { doubleBraces: true }))
      .toBe('ok/{inherited}/{constructor}/{{toString}}')
  })
  it('accepts a null-prototype variable record', () => {
    const values = Object.assign(Object.create(null), { value: 'ok' })
    expect(interpolate('{{value}}', values, { doubleBraces: true })).toBe('ok')
  })
})
