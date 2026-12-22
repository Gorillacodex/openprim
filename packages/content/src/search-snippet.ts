const START = '\u0001'
const STOP = '\u0002'

/** SQL literals for the match markers: characters that no HTML can turn into markup. */
export const SNIPPET_MARKERS = { start: 'char(1)', stop: 'char(2)' } as const

/** Turns an excerpt of a stored body, which may cut a tag in half, into text that is safe to insert as HTML. */
export function safeSnippet(raw: string, mark: { start: string; stop: string }): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?!(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replaceAll(START, mark.start)
    .replaceAll(STOP, mark.stop)
}
