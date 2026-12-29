// What DropdownMenu and Tooltip share. Plain DOM: the browser's popover shows an element above everything, and this keeps it at its button.
//
// The place is measured and not written as CSS anchor positioning. Safari has that since version 26 (September 2025) and Firefox since 147
// (January 2026), and somebody with an older one would see a menu in the middle of the window. A `popover` works since Safari 17 and Firefox 125.

export type Side = 'top' | 'right' | 'bottom' | 'left'
export type Align = 'start' | 'center' | 'end'

export interface Placement {
  side: Side
  align: Align
  sideOffset?: number
  alignOffset?: number
  avoidCollisions?: boolean
  collisionPadding?: number | Partial<Record<Side, number>>
}

/** Shows `content` above everything. A browser without popovers, and jsdom, get an ordinary element: the attribute alone would hide it. */
export function show(content: HTMLElement) {
  if (content.togglePopover) content.togglePopover(true)
  else content.removeAttribute('popover')
}

const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const

/** Puts `content` at `trigger`: on the other side when there is more room, and never over the edge of the window. `name` begins its CSS variables. */
export function place(content: HTMLElement, trigger: Element, name: string, placement: Placement) {
  const { side: wanted, align, sideOffset = 0, alignOffset = 0, avoidCollisions = true, collisionPadding = 0 } = placement
  const { style, dataset } = content
  const { clientWidth, clientHeight } = document.documentElement
  const at = trigger.getBoundingClientRect()
  const all = typeof collisionPadding === 'number' ? collisionPadding : 0
  const padding = { top: all, right: all, bottom: all, left: all, ...(typeof collisionPadding === 'number' ? {} : collisionPadding) }
  const room = {
    top: at.top - sideOffset - padding.top,
    bottom: clientHeight - at.bottom - sideOffset - padding.bottom,
    left: at.left - sideOffset - padding.left,
    right: clientWidth - at.right - sideOffset - padding.right,
  }
  const upright = wanted === 'top' || wanted === 'bottom'

  const set = (variable: string, pixels: number) => style.setProperty(`${name}-${variable}`, `${pixels}px`)

  style.position = 'fixed'
  set('trigger-width', at.width)
  set('trigger-height', at.height)
  if (upright) set('content-available-width', clientWidth - padding.left - padding.right)
  else set('content-available-height', clientHeight - padding.top - padding.bottom)
  // The layout sizes, which an animation with `transform` does not change.
  const needed = upright ? content.offsetHeight : content.offsetWidth
  const side = avoidCollisions && room[wanted] < needed && room[OPPOSITE[wanted]] > room[wanted] ? OPPOSITE[wanted] : wanted
  set(upright ? 'content-available-height' : 'content-available-width', room[side])

  const width = content.offsetWidth
  const height = content.offsetHeight
  // Right to left, a menu starts at the right edge of its button.
  const edge = align === 'center' ? 0.5 : (align === 'end') !== (upright && content.dir === 'rtl') ? 1 : 0
  const offset = align === 'center' ? 0 : edge ? -alignOffset : alignOffset
  /** Along the button: at its edge, moved into the window, but not away from the button. */
  const along = (from: number, to: number, size: number, min: number, max: number) => {
    const start = from + (to - from - size) * edge + offset
    return avoidCollisions ? Math.max(from - size, Math.min(to, Math.max(min, Math.min(start, max - size)))) : start
  }
  const left = upright
    ? along(at.left, at.right, width, padding.left, clientWidth - padding.right)
    : side === 'left' ? at.left - sideOffset - width : at.right + sideOffset
  const top = !upright
    ? along(at.top, at.bottom, height, padding.top, clientHeight - padding.bottom)
    : side === 'top' ? at.top - sideOffset - height : at.bottom + sideOffset

  style.inset = `${top}px auto auto ${left}px`
  const near = side === 'top' ? `${height}px` : side === 'left' ? `${width}px` : '0px'
  style.setProperty(`${name}-content-transform-origin`, upright ? `${edge * 100}% ${near}` : `${near} ${edge * 100}%`)
  dataset.side = side
  dataset.align = align
}

/** Calls `again` when the button or the content may have moved: something scrolls, or the window, the page or one of the two has a new size. */
export function follow(content: HTMLElement, trigger: Element, again: () => void, signal: AbortSignal) {
  window.addEventListener('scroll', (event) => { if (event.target !== content) again() }, { capture: true, passive: true, signal })
  window.addEventListener('resize', again, { signal })
  // jsdom has none.
  if (typeof ResizeObserver === 'undefined') return
  const sizes = new ResizeObserver(again)
  for (const element of [content, trigger, document.body]) sizes.observe(element)
  signal.addEventListener('abort', () => sizes.disconnect())
}

/** Calls `done` when the CSS animations of `data-state="closed"` are over, and at once when there are none. */
export function afterClosing(content: HTMLElement, done: () => void) {
  // Not one that never ends. jsdom has no animations.
  const running = (content.getAnimations?.() ?? []).filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
  if (running.length === 0) return done()
  let stopped = false
  void Promise.allSettled(running.map((animation) => animation.finished)).then(() => { if (!stopped) done() })
  return () => { stopped = true }
}
