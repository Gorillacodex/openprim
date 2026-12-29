// What DropdownMenu and Tooltip share. Mostly plain DOM: the browser's popover shows an element above everything, and this keeps it at its button.
//
// The place is measured and not written as CSS anchor positioning. Safari has that since version 26 (September 2025) and Firefox since 147
// (January 2026), and somebody with an older one would see a menu in the middle of the window. A `popover` works since Safari 17 and Firefox 125.
import * as React from 'react'

export type Side = 'top' | 'right' | 'bottom' | 'left'
export type Align = 'start' | 'center' | 'end'

export interface Placement {
  side: Side
  align: Align
  sideOffset?: number
  alignOffset?: number
  avoidCollisions?: boolean
  /** Stays inside these elements, too, and not only inside the window. */
  collisionBoundary?: Element | null | (Element | null)[]
  collisionPadding?: number | Partial<Record<Side, number>>
  /** At the edge of the window, 'partial' stays at its button, and 'always' leaves the button to stay in sight. */
  sticky?: 'partial' | 'always'
  /** Hides it while its button is scrolled away. */
  hideWhenDetached?: boolean
}

// React 18 says on the server that a layout effect does nothing there.
export const useLayoutEffect = typeof document === 'undefined' ? React.useEffect : React.useLayoutEffect

/** A ref for this file's use and for the caller at once. It stays the same, so that nobody hears of the element at every drawing. */
export function useBothRefs<T>(own: React.MutableRefObject<T | null>, outer: React.ForwardedRef<T>) {
  return React.useCallback((node: T | null) => {
    own.current = node
    if (typeof outer !== 'function') {
      if (outer) outer.current = node
      return
    }
    // In React 19, a ref can give back what ends it.
    const end: unknown = outer(node)
    if (typeof end === 'function') return () => { own.current = null; end() }
  }, [own, outer])
}

/** Whether it still has to be in the page: also after the closing, while a CSS animation runs. */
export function useShown(open: boolean) {
  const [shown, setShown] = React.useState(open)
  if (open && !shown) setShown(true)
  return [open || shown, () => setShown(false)] as const
}

/**
 * Where it stands in the page. Not beside its button: a form, a link or a label there would take its presses, and a rule such as
 * `:last-child` would move the neighbours. A dialog keeps the focus inside, so there it stands in the dialog.
 */
export function useHome(trigger: React.RefObject<Element | null>) {
  const find = (button: Element) => button.closest('dialog, [role="dialog"], [role="alertdialog"], [popover]:not([role="menu"])') ?? button.ownerDocument.body
  const [home, setHome] = React.useState(() => trigger.current && find(trigger.current))
  // The button of something that is open from the start comes in the same drawing. The server cannot draw it, either.
  useLayoutEffect(() => { if (!home) setHome(trigger.current ? find(trigger.current) : document.body) }, [])
  return home
}

/** What has the focus, also in a shadow tree. */
export const focusedBeside = (element: Element) => (element.getRootNode() as Document | ShadowRoot).activeElement
export const windowOf = (element: Element) => element.ownerDocument.defaultView ?? window

/** Shows it above everything. A browser without popovers, and jsdom, get an ordinary element: the attribute alone would hide it. */
export function show(content: HTMLElement) {
  if (!content.togglePopover) return content.removeAttribute('popover')
  content.setAttribute('popover', 'manual')
  content.togglePopover(true)
}

let isGoingBack = false
/** Gives the focus back to the button after a press. No tooltip opens for that, as it would for a key. */
export function focusAfterPress(button: HTMLElement) {
  isGoingBack = true
  button.focus()
  isGoingBack = false
}
export const isFocusAfterPress = () => isGoingBack

/** Everything that is open, the last one on top. */
const layers: HTMLElement[] = []
/** Whether no other menu was opened out of this one. */
export const isTopMenu = (content: HTMLElement) => layers.filter((layer) => layer.getAttribute('role') === 'menu').at(-1) === content

/** Escape closes what is on top, and only that. It comes before a dialog around it hears of the key. */
export function closeOnEscape(content: HTMLElement, close: (event: KeyboardEvent) => void, signal: AbortSignal) {
  layers.push(content)
  signal.addEventListener('abort', () => layers.splice(layers.indexOf(content), 1))
  windowOf(content).addEventListener('keydown', (event) => {
    // While somebody writes a sign that takes several keys, Escape belongs to that. Safari says so with 229 alone.
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    if (layers.at(-1) === content) close(event)
  }, { capture: true, signal })
}

/** Leaves the page behind an open menu alone: no wheel and no finger scrolls it, and a screen reader stays in the menu. `behind` lies between the two. */
export function holdPage(content: HTMLElement, behind: HTMLElement, signal: AbortSignal) {
  const options = { passive: false, signal }
  const stop = (event: WheelEvent | TouchEvent) => {
    // Zooming stays.
    if (event.ctrlKey || ('touches' in event && event.touches.length > 1)) return
    const path = event.composedPath() as Element[]
    const scrolls = (box: Element) => {
      if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) return false
      if (!('deltaY' in event) || event.deltaY === 0) return true
      return event.deltaY < 0 ? box.scrollTop > 0 : box.scrollTop + box.clientHeight < box.scrollHeight - 1
    }
    // A finger that moves the knob of a field.
    const isInField = 'touches' in event && path[0]?.matches('input')
    if (!isInField && !path.slice(0, path.indexOf(content) + 1).some(scrolls)) event.preventDefault()
  }
  for (const element of [content, behind]) {
    element.addEventListener('wheel', stop, options)
    element.addEventListener('touchmove', stop, options)
  }

  const hidden: Element[] = []
  // What speaks by itself goes on.
  const hide = (parent: Element) => {
    for (const child of parent.children) {
      if (child === content || child.matches('script, style, [aria-live], [aria-hidden="true"]')) continue
      if (child.contains(content) || child.querySelector('[aria-live]')) hide(child)
      else {
        child.setAttribute('aria-hidden', 'true')
        hidden.push(child)
      }
    }
  }
  hide(content.ownerDocument.body)
  signal.addEventListener('abort', () => { for (const element of hidden) element.removeAttribute('aria-hidden') })
}

const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const

/** Whether a box that scrolls has nothing of the button in sight any more. */
function isAway(trigger: Element) {
  const at = trigger.getBoundingClientRect()
  for (let box = trigger.parentElement; box && box !== trigger.ownerDocument.body; box = box.parentElement) {
    if (getComputedStyle(box).overflow === 'visible') continue
    const { left, right, top, bottom } = box.getBoundingClientRect()
    if (at.right < left || at.left > right || at.bottom < top || at.top > bottom) return true
  }
  return false
}

/** Puts `content` at `trigger`: on the other side when there is more room, and never over the edge of the window. `name` begins its CSS variables. */
export function place(content: HTMLElement, trigger: Element, name: string, placement: Placement) {
  const { side: wanted, align, sideOffset = 0, alignOffset = 0, avoidCollisions = true, collisionPadding = 0, sticky = 'partial' } = placement
  const { style, dataset } = content
  // With CSS `zoom`, a pixel of a style is not a pixel of the window.
  const zoom = content.currentCSSZoom ?? 1
  const { left: atLeft, right: atRight, top: atTop, bottom: atBottom } = trigger.getBoundingClientRect()
  const at = { left: atLeft / zoom, right: atRight / zoom, top: atTop / zoom, bottom: atBottom / zoom }

  // The part of the window that is seen: less than all when a finger has zoomed in, or when a keyboard is on the screen.
  const { clientWidth, clientHeight } = content.ownerDocument.documentElement
  const seen = windowOf(content).visualViewport ?? { offsetLeft: 0, offsetTop: 0, width: clientWidth, height: clientHeight }
  const pad = typeof collisionPadding === 'number' ? { top: collisionPadding, right: collisionPadding, bottom: collisionPadding, left: collisionPadding } : collisionPadding
  const edges = { left: seen.offsetLeft, right: seen.offsetLeft + seen.width, top: seen.offsetTop, bottom: seen.offsetTop + seen.height }
  for (const box of [placement.collisionBoundary].flat()) {
    if (!box) continue
    const { left, right, top, bottom } = box.getBoundingClientRect()
    Object.assign(edges, { left: Math.max(edges.left, left), right: Math.min(edges.right, right), top: Math.max(edges.top, top), bottom: Math.min(edges.bottom, bottom) })
  }
  const min = { x: edges.left / zoom + (pad.left ?? 0), y: edges.top / zoom + (pad.top ?? 0) }
  const max = { x: edges.right / zoom - (pad.right ?? 0), y: edges.bottom / zoom - (pad.bottom ?? 0) }
  const room = { top: at.top - sideOffset - min.y, bottom: max.y - at.bottom - sideOffset, left: at.left - sideOffset - min.x, right: max.x - at.right - sideOffset }
  const upright = wanted === 'top' || wanted === 'bottom'

  const set = (variable: string, pixels: number) => style.setProperty(`${name}-${variable}`, `${pixels}px`)

  style.position = 'fixed'
  set('trigger-width', at.right - at.left)
  set('trigger-height', at.bottom - at.top)
  if (upright) set('content-available-width', max.x - min.x)
  else set('content-available-height', max.y - min.y)
  // The layout sizes, which an animation with `transform` does not change.
  const needed = upright ? content.offsetHeight : content.offsetWidth
  const side = avoidCollisions && room[wanted] < needed && room[OPPOSITE[wanted]] > room[wanted] ? OPPOSITE[wanted] : wanted
  set(upright ? 'content-available-height' : 'content-available-width', room[side])

  const width = content.offsetWidth
  const height = content.offsetHeight
  // Right to left, a menu starts at the right edge of its button.
  const edge = align === 'center' ? 0.5 : (align === 'end') !== (upright && content.dir === 'rtl') ? 1 : 0
  const offset = align === 'center' ? 0 : edge ? -alignOffset : alignOffset
  /** Along the button: at its edge, and moved into the window. */
  const along = (from: number, to: number, size: number, least: number, most: number) => {
    const start = from + (to - from - size) * edge + offset
    if (!avoidCollisions) return start
    const inside = Math.max(least, Math.min(start, most - size))
    return sticky === 'always' ? inside : Math.max(from - size, Math.min(to, inside))
  }
  const left = upright ? along(at.left, at.right, width, min.x, max.x) : side === 'left' ? at.left - sideOffset - width : at.right + sideOffset
  const top = !upright ? along(at.top, at.bottom, height, min.y, max.y) : side === 'top' ? at.top - sideOffset - height : at.bottom + sideOffset

  style.inset = `${top}px auto auto ${left}px`
  // A menu that is taller than its room scrolls. Any other one does not cut off what your CSS puts at its edge.
  style.setProperty(`${name}-content-overflow`, height >= Math.floor(upright ? room[side] : max.y - min.y) ? 'auto' : 'visible')
  if (placement.hideWhenDetached) style.visibility = isAway(trigger) ? 'hidden' : ''
  const near = side === 'top' ? `${height}px` : side === 'left' ? `${width}px` : '0px'
  style.setProperty(`${name}-content-transform-origin`, upright ? `${edge * 100}% ${near}` : `${near} ${edge * 100}%`)
  dataset.side = side
  dataset.align = align
}

/** Calls `again` when the button or the content may have moved, and before every picture with `always`. */
export function follow(content: HTMLElement, trigger: Element, again: () => void, always: boolean, signal: AbortSignal) {
  const view = windowOf(content)
  view.addEventListener('scroll', (event) => { if (!content.contains(event.target as Node)) again() }, { capture: true, passive: true, signal })
  view.addEventListener('resize', again, { signal })
  // A finger zooms, or a keyboard comes.
  view.visualViewport?.addEventListener('resize', again, { signal })
  view.visualViewport?.addEventListener('scroll', again, { signal })
  if (always) {
    const step = () => {
      if (signal.aborted) return
      again()
      view.requestAnimationFrame(step)
    }
    view.requestAnimationFrame(step)
  }
  // jsdom has no observers.
  if (typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined') return
  const sizes = new ResizeObserver(again)
  sizes.observe(content)
  sizes.observe(trigger)

  // Something that loads above the button can push it along, and nothing here changes its size. So a window of the size of the button watches
  // whether the button is still in it.
  let watching: IntersectionObserver | undefined
  const watch = () => {
    watching?.disconnect()
    const { left, right, top, bottom } = trigger.getBoundingClientRect()
    const { clientWidth, clientHeight } = content.ownerDocument.documentElement
    let isFirst = true
    watching = new IntersectionObserver(() => {
      // The first call only tells how it is.
      if (isFirst) return void (isFirst = false)
      again()
      watch()
    }, {
      root: content.ownerDocument,
      rootMargin: [top, clientWidth - right, clientHeight - bottom, left].map((space) => `${-Math.floor(space)}px`).join(' '),
      threshold: STEPS,
    })
    watching.observe(trigger)
  }
  watch()
  signal.addEventListener('abort', () => {
    sizes.disconnect()
    watching?.disconnect()
  })
}
const STEPS = Array.from({ length: 101 }, (_, step) => step / 100)

/** Calls `done` when the CSS animations of `data-state="closed"` are over, and at once when there are none. */
export function afterClosing(content: HTMLElement, done: () => void) {
  // Not one that never ends. jsdom has no animations.
  const running = (content.getAnimations?.() ?? []).filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
  if (running.length === 0) return done()
  let stopped = false
  void Promise.allSettled(running.map((animation) => animation.finished)).then(() => { if (!stopped) done() })
  return () => { stopped = true }
}
