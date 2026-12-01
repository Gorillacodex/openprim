/**
 * `@openprim/util/template` — zero-dep `{{key}}` interpolation for message templates.
 *
 * Templates are trusted host strings; substituted values are untrusted data. Use {@link render}
 * for plain-text output and {@link renderHtml} for HTML output.
 */

const TOKEN = /\{\{(\w+)\}\}/g

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function value(data: Record<string, string>, key: string): string {
  return Object.hasOwn(data, key) ? String(data[key]) : ''
}

/** Escapes `& < > " '` for HTML text and quoted attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]!)
}

/**
 * Substitutes `{{key}}` with the value as is; missing keys become empty strings.
 * For plain-text bodies and subjects only: the result is NOT safe to use as HTML (use {@link renderHtml}).
 */
export function render(tpl: string, data: Record<string, string>): string {
  return tpl.replace(TOKEN, (_match, key: string) => value(data, key))
}

/**
 * Substitutes `{{key}}` with the HTML-escaped value; missing keys become empty strings.
 * For HTML bodies: the template's own markup is kept, values cannot add markup.
 */
export function renderHtml(tpl: string, data: Record<string, string>): string {
  return tpl.replace(TOKEN, (_match, key: string) => escapeHtml(value(data, key)))
}
