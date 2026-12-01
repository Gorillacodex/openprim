import { describe, expect, it } from 'vitest'
import { escapeHtml, render, renderHtml } from './template.js'

describe('render (plain text)', () => {
  it('substitutes {{key}} verbatim and leaves missing keys blank', () => {
    expect(render('Hi {{name}} / {{missing}}', { name: '<b>Dana</b> & co' })).toBe('Hi <b>Dana</b> & co / ')
  })

  it('does not substitute inherited properties', () => {
    expect(render('{{constructor}}{{toString}}', {})).toBe('')
  })
})

describe('renderHtml', () => {
  it('escapes substituted values', () => {
    expect(renderHtml('<p>{{n}}</p>', { n: '<b>x</b>' })).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>')
  })

  it('escapes & < > " and \' so a value cannot open a tag or leave an attribute', () => {
    expect(renderHtml('<a title="{{t}}">{{t}}</a>', { t: `a&b<c>"d'e` })).toBe(
      '<a title="a&amp;b&lt;c&gt;&quot;d&#39;e">a&amp;b&lt;c&gt;&quot;d&#39;e</a>',
    )
  })

  it('keeps the template markup and leaves missing keys blank', () => {
    expect(renderHtml('<p class="x">{{missing}}</p>', {})).toBe('<p class="x"></p>')
  })

  it('escapes & first, so existing entities are escaped once, not decoded', () => {
    expect(renderHtml('{{v}}', { v: '&lt;' })).toBe('&amp;lt;')
  })
})

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })
})
