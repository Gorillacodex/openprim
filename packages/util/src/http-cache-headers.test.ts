import { describe, expect, it } from 'vitest'
import { CacheHeaderError, cacheHeaders, etagFrom, notModified, sharedMaxAge } from './http-cache-headers'

describe('cacheHeaders', () => {
  it('emits Cache-Control for the browser block', () => {
    expect(
      cacheHeaders({
        browser: {
          maxAge: 60,
          staleWhileRevalidate: 120,
          staleIfError: 300,
          mustRevalidate: true,
          immutable: true,
        },
      }),
    ).toEqual({
      'Cache-Control': 'max-age=60, stale-while-revalidate=120, stale-if-error=300, must-revalidate, immutable',
    })
  })

  it('defaults to Cloudflare-CDN-Cache-Control for CDN directives', () => {
    expect(cacheHeaders({ cdn: { maxAge: 600, staleWhileRevalidate: 3600 } })).toEqual({
      'Cache-Control': 'max-age=0, must-revalidate',
      'Cloudflare-CDN-Cache-Control': 'max-age=600, stale-while-revalidate=3600',
    })
  })

  it('emits CDN-Cache-Control for the generic profile', () => {
    expect(cacheHeaders({ profile: 'generic', cdn: { maxAge: 600 } })).toEqual({
      'Cache-Control': 'max-age=0, must-revalidate',
      'CDN-Cache-Control': 'max-age=600',
    })
  })

  it('emits Surrogate-Control for the fastly profile', () => {
    expect(cacheHeaders({ profile: 'fastly', cdn: { maxAge: 600 } })).toEqual({
      'Cache-Control': 'max-age=0, must-revalidate',
      'Surrogate-Control': 'max-age=600',
    })
  })

  it('joins tags into Cache-Tag', () => {
    expect(cacheHeaders({ tags: ['route:home', 'epoch:42'] })).toEqual({
      'Cache-Tag': 'route:home,epoch:42',
    })
  })

  it('returns an empty record when browser and cdn are absent', () => {
    expect(cacheHeaders({})).toEqual({})
  })

  it('rejects s-maxage with stale-while-revalidate in the CDN block', () => {
    expect(() => cacheHeaders({ cdn: { sMaxage: 60, staleWhileRevalidate: 120 } })).toThrow(CacheHeaderError)
    expect(() => cacheHeaders({ cdn: { sMaxage: 60, staleWhileRevalidate: 120 } })).toThrow(
      expect.objectContaining({ code: 'cdn_smaxage_with_stale_while_revalidate' }),
    )
  })

  it('rejects browser private with CDN directives', () => {
    expect(() => cacheHeaders({ browser: { private: true }, cdn: { maxAge: 60 } })).toThrow(
      expect.objectContaining({ code: 'private_browser_with_cdn' }),
    )
  })

  it('rejects browser no-store with CDN directives', () => {
    expect(() => cacheHeaders({ browser: { noStore: true }, cdn: { maxAge: 60 } })).toThrow(
      expect.objectContaining({ code: 'private_browser_with_cdn' }),
    )
  })

  it('rejects empty cache tags', () => {
    expect(() => cacheHeaders({ tags: ['route:home', ''] })).toThrow(
      expect.objectContaining({ code: 'invalid_cache_tag' }),
    )
  })

  it('rejects cache tags containing spaces', () => {
    expect(() => cacheHeaders({ tags: ['route:home page'] })).toThrow(
      expect.objectContaining({ code: 'invalid_cache_tag' }),
    )
  })

  it('rejects more than 1000 cache tags', () => {
    expect(() =>
      cacheHeaders({ tags: Array.from({ length: 1001 }, (_, index) => `tag:${index}`) }),
    ).toThrow(expect.objectContaining({ code: 'too_many_cache_tags' }))
  })

  it('rejects cache tags above 16 KB joined length', () => {
    expect(() => cacheHeaders({ tags: ['x'.repeat(16 * 1024 + 1)] })).toThrow(
      expect.objectContaining({ code: 'cache_tags_too_long' }),
    )
  })

  it('leaves Set-Cookie and Cookie handling to the host', () => {
    expect(cacheHeaders({ browser: { private: true } })).toEqual({
      'Cache-Control': 'private',
    })
  })

  it('supports no-cache plus stale-while-revalidate for always-revalidate CDN shape', () => {
    expect(cacheHeaders({ cdn: { noCache: true, staleWhileRevalidate: 60 } })).toEqual({
      'Cache-Control': 'max-age=0, must-revalidate',
      'Cloudflare-CDN-Cache-Control': 'no-cache, stale-while-revalidate=60',
    })
  })

  it('returns a plain host-agnostic header record', () => {
    const headers = cacheHeaders({ cdn: { maxAge: 60 } })
    expect(Object.getPrototypeOf(headers)).toBe(Object.prototype)
    expect(headers).not.toBeInstanceOf(Headers)
  })

  it('emits no Workers Cache billing or runtime metadata', () => {
    expect(Object.keys(cacheHeaders({ cdn: { maxAge: 60 } })).sort()).toEqual([
      'Cache-Control',
      'Cloudflare-CDN-Cache-Control',
    ])
  })
})

describe('sharedMaxAge', () => {
  const read = (headers: Record<string, string>) => sharedMaxAge(new Headers(headers))

  it.each(['cloudflare', 'generic', 'fastly'] as const)('reads the CDN lifetime cacheHeaders writes for %s', (profile) => {
    expect(read(cacheHeaders({ profile, cdn: { maxAge: 600, staleWhileRevalidate: 60 } }))).toBe(600)
    expect(read(cacheHeaders({ profile, cdn: { sMaxage: 300 } }))).toBe(300)
    expect(read(cacheHeaders({ profile, browser: { maxAge: 30 }, cdn: { maxAge: 600 } }))).toBe(600)
    for (const cdn of [{ maxAge: 0 }, { noStore: true, maxAge: 600 }, { noCache: true, maxAge: 600 }, { private: true, maxAge: 600 }]) {
      expect(read(cacheHeaders({ profile, cdn })), JSON.stringify(cdn)).toBeNull()
    }
  })

  it('does not share what cacheHeaders writes for the browser alone', () => {
    expect(read(cacheHeaders({}))).toBeNull()
    expect(read(cacheHeaders({ browser: { maxAge: 600 } }))).toBeNull()
    expect(read(cacheHeaders({ browser: { private: true, maxAge: 600 } }))).toBeNull()
  })

  it.each([
    ['public, max-age=600', 600],
    ['max-age=600, public', 600],
    ['s-maxage=60', 60],
    ['public, max-age=600, s-maxage=60', 60],
    ['PUBLIC ,\tMax-Age=600', 600],
    ['public,, max-age=600,', 600],
    ['public, max-age="600"', 600],
    ['public, max-age=600, extension="a, b", other=1', 600],
    ['s-maxage=99999999999999999999', 2 ** 31],
  ])('Cache-Control: %s is shareable for %d seconds', (value, seconds) => {
    expect(read({ 'Cache-Control': value })).toBe(seconds)
  })

  it.each([
    '',
    'public',
    'max-age=600',
    'must-revalidate',
    'public, max-age=0',
    's-maxage=0, public, max-age=600',
    'private, s-maxage=600',
    'Private="Set-Cookie", s-maxage=600',
    'no-store, s-maxage=600',
    'NO-CACHE, s-maxage=600',
    'no-cache="Set-Cookie", s-maxage=600',
  ])('Cache-Control: %s is not shareable', (value) => {
    expect(read({ 'Cache-Control': value })).toBeNull()
  })

  it.each([
    'public, max-age',
    'public, max-age=',
    'public, max-age=""',
    'public, max-age=-1',
    'public, max-age=+60',
    'public, max-age=1.5',
    'public, max-age=1e3',
    'public, max-age=60s',
    'public, max-age=0x10',
    'public, max-age = 60',
    'public, max-age=60;x=1',
    'public max-age=60',
    'public, max-age=60, max-age=60',
    's-maxage=60, S-MaxAge=600',
    's-maxage=x, public, max-age=600',
    'extension="a, s-maxage=600"',
    'extension="a, s-maxage=600',
    'extension="a\\", s-maxage=600, other="b"',
  ])('a malformed or ambiguous value is not shareable: %s', (value) => {
    expect(read({ 'Cache-Control': value })).toBeNull()
  })

  it('joins the lines of a repeated header', () => {
    const headers = new Headers({ 'Cache-Control': 'public' })
    headers.append('Cache-Control', 'max-age=600')
    expect(sharedMaxAge(headers)).toBe(600)
    headers.append('Cache-Control', 'private')
    expect(sharedMaxAge(headers)).toBeNull()
  })

  it.each(['Cloudflare-CDN-Cache-Control', 'CDN-Cache-Control', 'Surrogate-Control'])(
    '%s decides over Cache-Control, except for a refusal there',
    (name) => {
      expect(read({ [name]: 'max-age=60', 'Cache-Control': 'public, max-age=600' })).toBe(60)
      for (const value of ['', 'max-age=0', 'max-age=x', 'must-revalidate', 'no-store']) {
        expect(read({ [name]: value, 'Cache-Control': 'public, max-age=600' }), value).toBeNull()
      }
      for (const value of ['private', 'no-store', 'no-cache', 'max-age="']) {
        expect(read({ [name]: 'max-age=60', 'Cache-Control': value }), value).toBeNull()
      }
    },
  )

  it('needs every CDN header present to agree, and takes the shortest lifetime', () => {
    expect(read({ 'Cloudflare-CDN-Cache-Control': 'max-age=600', 'CDN-Cache-Control': 's-maxage=60' })).toBe(60)
    expect(read({ 'Cloudflare-CDN-Cache-Control': 'max-age=60', 'CDN-Cache-Control': 's-maxage=600' })).toBe(60)
    expect(read({ 'Cloudflare-CDN-Cache-Control': 'max-age=600', 'CDN-Cache-Control': 'no-store' })).toBeNull()
    expect(read({ 'CDN-Cache-Control': 'max-age=600', 'Surrogate-Control': 'content="ESI/1.0"' })).toBeNull()
  })
})

describe('etagFrom', () => {
  it('wraps a strong ETag around a content hash', () => {
    expect(etagFrom('abc123')).toBe('"abc123"')
  })

  it('supports weak ETags by opt-in', () => {
    expect(etagFrom('abc123', { weak: true })).toBe('W/"abc123"')
  })
})

describe('notModified', () => {
  it('returns false when If-None-Match is absent', () => {
    expect(notModified(null, '"abc123"')).toBe(false)
  })

  it('matches a strong ETag in a list', () => {
    expect(notModified('"old", "abc123"', '"abc123"')).toBe(true)
  })

  it('keeps commas inside quoted ETags while matching a list', () => {
    expect(notModified('"old,value", "abc,123"', '"abc,123"')).toBe(true)
  })

  it('handles weak validators', () => {
    expect(notModified('W/"abc123"', '"abc123"')).toBe(true)
    expect(notModified('"abc123"', 'W/"abc123"')).toBe(true)
  })

  it('matches the wildcard validator', () => {
    expect(notModified('*', '"abc123"')).toBe(true)
  })

  it('returns false when no validator matches', () => {
    expect(notModified('"old", W/"other"', '"abc123"')).toBe(false)
  })
})
