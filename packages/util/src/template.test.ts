import { describe, expect, it, vi } from 'vitest'
import { escapeHtml, HtmlTemplateContextError, isHtmlTemplateContextError, render, renderHtml } from './template.js'

describe('render (plain text)', () => {
  it('substitutes {{key}} verbatim and leaves missing keys blank', () => {
    expect(render('Hi {{name}} / {{missing}}', { name: '<b>Dana</b> & co' })).toBe('Hi <b>Dana</b> & co / ')
  })

  it('does not substitute inherited properties', () => {
    expect(render('{{constructor}}{{toString}}', {})).toBe('')
  })

  it('keeps nullish values blank for JavaScript callers', () => {
    expect(render('a{{value}}b', { value: undefined as unknown as string })).toBe('ab')
  })
})

describe('renderHtml', () => {
  it('escapes substituted values', () => {
    expect(renderHtml('<p>{{n}}</p>', { n: '<b>x</b>' })).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>')
  })

  it('preserves static link attributes and escapes all five characters in text slots', () => {
    expect(renderHtml('<a href="/account">{{t}}</a>', { t: `a&b<c>"d'e` })).toBe(
      '<a href="/account">a&amp;b&lt;c&gt;&quot;d&#39;e</a>',
    )
  })

  it('keeps the template markup and leaves missing keys blank', () => {
    expect(renderHtml('<p class="x">{{missing}}</p>', {})).toBe('<p class="x"></p>')
  })

  it('escapes & first, so existing entities are escaped once, not decoded', () => {
    expect(renderHtml('{{v}}', { v: '&lt;' })).toBe('&amp;lt;')
  })

  it('preserves a full document and substitutes adjacent slots in its body', () => {
    const template = '<!doctype html><html><head><style>p { color: red }</style></head><body><p>&lt; {{a}}{{b}}</p></body></html>'
    expect(renderHtml(template, { a: 'A', b: 'B' })).toBe(
      '<!doctype html><html><head><style>p { color: red }</style></head><body><p>&lt; AB</p></body></html>',
    )
  })

  it('passes through already-rendered markup', () => {
    const markup = '<a href="/account">Account</a><!-- Generated -->'
    expect(renderHtml(markup, {})).toBe(markup)
  })

  it.each([
    '<a href="{{value}}">Link</a>',
    '<span title="{{value}}">Caption</span>',
    '<input value={{value}}>',
    '<div {{value}}="label"></div>',
    '<{{value}}>Caption',
    '<!-- {{value}} -->',
    '<style>p { color: {{value}} }</style>',
    '<script><!--<script></script>{{value}}</script>',
    '<plaintext>{{value}}',
    '<textarea>{{value}}</textarea>',
    '<noscript>{{value}}</noscript>',
    '<noscript><style></noscript>{{value}}</style>',
    '<template><p>{{value}}</p></template>',
    '<svg><foreignObject><p>{{value}}</p></foreignObject></svg>',
    '<math><mtext>{{value}}</mtext></math>',
    '<table>before<tr><td title="{{value}}">Cell</td></tr>after</table>',
  ])('rejects slots outside ordinary HTML text in %s', (template) => {
    expect(() => renderHtml(template, {})).toThrow(HtmlTemplateContextError)
  })

  it('reports the invalid slot offset before reading any values', () => {
    const template = '<p>{{name}}</p><a href="{{url}}">Link</a>'
    const read = vi.fn(() => 'Dana')
    const data = { get name() { return read() } }
    expect(() => renderHtml(template, data)).toThrow(expect.objectContaining({
      code: 'UNSAFE_HTML_TEMPLATE_CONTEXT',
      offset: template.indexOf('{{url}}'),
    }))
    expect(read).not.toHaveBeenCalled()
  })
})

describe('isHtmlTemplateContextError', () => {
  it('recognizes structural errors across package copies', () => {
    const error = new HtmlTemplateContextError(0)
    const structural = { name: error.name, message: error.message, code: error.code, offset: 0 }
    expect(isHtmlTemplateContextError(error)).toBe(true)
    expect(isHtmlTemplateContextError(structural)).toBe(true)
    expect(isHtmlTemplateContextError({ code: error.code })).toBe(false)
    expect(isHtmlTemplateContextError({ ...structural, offset: -1 })).toBe(false)
    expect(isHtmlTemplateContextError(null)).toBe(false)
  })
})

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })
})
