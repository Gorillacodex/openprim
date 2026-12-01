import { describe, expect, it } from 'vitest'
import { buildRobotsTxt } from './robots.js'

describe('@openprim/seo/robots', () => {
  it('buildRobotsTxt includes sitemap and disallow lines', () => {
    const txt = buildRobotsTxt({
      sitemapUrl: 'https://example.com/sitemap.xml',
      disallowPaths: ['/admin', '/api/'],
    })
    expect(txt).toContain('Sitemap: https://example.com/sitemap.xml')
    expect(txt).toContain('Disallow: /admin')
    expect(txt).toContain('Disallow: /api/')
    expect(txt).toContain('Allow: /')
  })

  it('allowAll false blocks the whole site with Disallow: /', () => {
    const txt = buildRobotsTxt({ sitemapUrl: 'https://example.com/sitemap.xml', allowAll: false })
    expect(txt).toContain('Disallow: /')
    expect(txt).not.toContain('Allow: /')
    expect(txt).toContain('Sitemap: https://example.com/sitemap.xml')
  })

  it('allowAll true with no disallow paths emits only Allow and Sitemap', () => {
    const txt = buildRobotsTxt({ sitemapUrl: 'https://example.com/sitemap.xml', allowAll: true })
    expect(txt).toContain('Allow: /')
    expect(txt).not.toContain('Disallow:')
    expect(txt).toBe('User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n')
  })
})

describe('@openprim/seo/robots per-agent groups and comments', () => {
  it('writes comment lines first, then the * group, then each agent group, then the sitemap', () => {
    const txt = buildRobotsTxt({
      sitemapUrl: 'https://example.com/sitemap.xml',
      disallowPaths: ['/admin', '/api'],
      comments: ['LLM-readable summary: https://example.com/llms.txt'],
      groups: [
        { userAgents: ['GPTBot', 'ClaudeBot'], allow: ['/'], disallow: ['/admin', '/api'] },
        { userAgents: ['Bytespider'], disallow: ['/'] },
      ],
    })
    expect(txt).toBe(
      [
        '# LLM-readable summary: https://example.com/llms.txt',
        'User-agent: *',
        'Allow: /',
        'Disallow: /admin',
        'Disallow: /api',
        '',
        'User-agent: GPTBot',
        'User-agent: ClaudeBot',
        'Allow: /',
        'Disallow: /admin',
        'Disallow: /api',
        '',
        'User-agent: Bytespider',
        'Disallow: /',
        '',
        'Sitemap: https://example.com/sitemap.xml',
        '',
      ].join('\n'),
    )
  })

  it('keeps the output unchanged when no groups or comments are given', () => {
    const input = { sitemapUrl: 'https://example.com/sitemap.xml', disallowPaths: ['/admin'] }
    expect(buildRobotsTxt({ ...input, groups: [], comments: [] })).toBe(buildRobotsTxt(input))
    expect(buildRobotsTxt(input)).toBe('User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: https://example.com/sitemap.xml\n')
  })

  it('allowAll false still blocks every agent in the * group while agent groups keep their own rules', () => {
    const txt = buildRobotsTxt({
      sitemapUrl: 'https://example.com/sitemap.xml',
      allowAll: false,
      groups: [{ userAgents: ['OAI-SearchBot'], disallow: ['/'] }],
    })
    expect(txt.startsWith('User-agent: *\nDisallow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /\n')).toBe(true)
  })

  it('rejects a value with a line break, so input cannot add directives', () => {
    const base = { sitemapUrl: 'https://example.com/sitemap.xml' }
    expect(() => buildRobotsTxt({ ...base, comments: ['ok\nUser-agent: *\nDisallow: /'] })).toThrow(RangeError)
    expect(() => buildRobotsTxt({ ...base, groups: [{ userAgents: ['GPTBot\rDisallow: /'], allow: ['/'] }] })).toThrow(
      RangeError,
    )
    expect(() => buildRobotsTxt({ ...base, groups: [{ userAgents: ['GPTBot'], disallow: ['/a\n/b'] }] })).toThrow(RangeError)
    expect(() => buildRobotsTxt({ ...base, disallowPaths: ['/admin\nAllow: /admin'] })).toThrow(RangeError)
    expect(() => buildRobotsTxt({ sitemapUrl: 'https://example.com/a.xml\nDisallow: /' })).toThrow(RangeError)
  })

  it('rejects a group without user agents, without rules, or naming *', () => {
    const base = { sitemapUrl: 'https://example.com/sitemap.xml' }
    expect(() => buildRobotsTxt({ ...base, groups: [{ userAgents: [], allow: ['/'] }] })).toThrow(RangeError)
    expect(() => buildRobotsTxt({ ...base, groups: [{ userAgents: ['GPTBot'] }] })).toThrow(RangeError)
    expect(() => buildRobotsTxt({ ...base, groups: [{ userAgents: ['*'], disallow: ['/'] }] })).toThrow(RangeError)
  })

  it('keeps inline comments and invalid identifiers out of crawler groups', () => {
    const base = { sitemapUrl: 'https://example.com/sitemap.xml' }
    for (const agent of ['* # wildcard', 'GPTBot # comment', ' ', 'GPTBot/1.0']) {
      expect(() => buildRobotsTxt({ ...base, groups: [{ userAgents: [agent], allow: ['/'] }] })).toThrow(RangeError)
    }
    for (const path of ['private', '/private#comment']) {
      expect(() => buildRobotsTxt({ ...base, groups: [{ userAgents: ['GPTBot'], disallow: [path] }] })).toThrow(RangeError)
    }
    expect(buildRobotsTxt({ ...base, groups: [{ userAgents: [' GPTBot '], disallow: [''] }] }))
      .toContain('\nUser-agent: GPTBot\nDisallow: \n')
  })
})
