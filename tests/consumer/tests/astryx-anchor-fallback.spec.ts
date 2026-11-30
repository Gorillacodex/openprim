import { expect, test, type Page } from '@playwright/test'
import { launchFirefoxEsr } from './browsers/firefox-esr'

// Astryx uses CSS anchor positioning. Chromium should use the native behavior. Firefox ESR 140
// needs `installAnchorPositioningFallback` to place dropdowns at their triggers.

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number }
type Geometry = { trigger: Box; layer: Box | null; selected: Box | null; layerInlineTop: string; viewportHeight: number }
// The Firefox 140 page comes from playwright-core 1.54 (a different Page type); these checks use
// only evaluate/click/keyboard/goto/waitForFunction, which both versions share.
type AnyPage = Pick<Page, 'goto' | 'evaluate' | 'waitForFunction' | 'click'> & { keyboard: Pick<Page['keyboard'], 'press'> }

const VIEWPORT = { width: 1280, height: 800 }

async function frames(page: AnyPage) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

// The trigger box is the layer's anchor as Astryx declares it: the element whose inline
// `anchor-name` holds the layer's `position-anchor` (a real property in Chromium, a script expando
// in Firefox 140, readable through `style` in both).
async function geometry(page: AnyPage, id: string): Promise<Geometry> {
  return page.evaluate(testId => {
    const box = (element: Element | null | undefined) => {
      if (!element) return null
      const r = element.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    type Styled = HTMLElement & { style: CSSStyleDeclaration & { anchorName?: string; positionAnchor?: string } }
    const scope = document.querySelector(`[data-testid="${testId}"]`)!
    const layer = Array.from(document.querySelectorAll<Styled>('[popover]')).find(el => el.matches(':popover-open') && el.querySelector('[role="listbox"]')) ?? null
    const name = layer?.style.positionAnchor ?? ''
    const anchor = Array.from(scope.querySelectorAll<Styled>('*')).find(el => name !== '' && (el.style.anchorName ?? '').split(',').map(part => part.trim()).includes(name))
    const selected = layer?.querySelector('[role="option"][aria-selected="true"]')
    return { trigger: box(anchor ?? scope.querySelector('[aria-haspopup]'))!, layer: box(layer), selected: box(selected), layerInlineTop: layer?.style.top ?? '', viewportHeight: document.documentElement.clientHeight }
  }, id)
}

async function settle(page: AnyPage) {
  // Let the layer's entry transition finish (it scales in), then two frames for observers.
  await page.evaluate(() => {
    const layer = Array.from(document.querySelectorAll('[popover]')).find(el => el.matches(':popover-open'))
    return Promise.all((layer?.getAnimations({ subtree: true }) ?? []).map(animation => animation.finished.catch(() => null)))
  })
  await frames(page)
}

async function open(page: AnyPage, id: string): Promise<Geometry> {
  await page.click(`[data-testid="${id}"] [aria-haspopup]`)
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[popover]')).some(el => el.matches(':popover-open') && el.querySelector('[role="option"]')))
  await settle(page)
  return geometry(page, id)
}

async function close(page: AnyPage) {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('[popover]')).some(el => el.matches(':popover-open')))
}

async function load(page: AnyPage, baseURL: string, fallback: boolean) {
  await page.goto(new URL(`/ui-astryx-anchor-fallback${fallback ? '' : '?fallback=off'}`, baseURL).toString())
  await page.waitForFunction(() => document.querySelector('[data-testid="anchor-fallback"]')?.getAttribute('data-ready') === 'true')
}

function near(actual: number, expected: number, what: string, tolerance = 2) {
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance)
}

type PlacementCheck = (page: AnyPage, engine: string, fallbackActive: boolean) => Promise<void>
const placementChecks: Record<string, PlacementCheck> = {
  'overlay centers the selected option and keeps the native fallback idle': async (page, engine, fallbackActive) => {
    // Default Selector: the list opens over the trigger with the selected option on it.
    const overlay = await open(page, 'overlay')
    expect(overlay.layer, `${engine} overlay: open layer`).not.toBeNull()
    near(overlay.layer!.left, overlay.trigger.left, `${engine} overlay: layer left`)
    expect(overlay.layer!.width, `${engine} overlay: at least trigger-wide (anchor-size)`).toBeGreaterThanOrEqual(overlay.trigger.width - 1)
    near(overlay.selected!.top + overlay.selected!.height / 2, overlay.trigger.top + overlay.trigger.height / 2, `${engine} overlay: selected option over the trigger`, 8)
    if (fallbackActive) expect(overlay.layerInlineTop, `${engine}: fallback wrote the offset`).toMatch(/px$/)
    else expect(overlay.layerInlineTop, `${engine}: native anchor positioning, fallback idle`).toBe('')
    await close(page)
  },
  'wide lists align with both trigger edges': async (page, engine) => {
    // A wide list sits exactly on its trigger too (placement uses the layout box, not the
    // scale-in transform).
    const wide = await open(page, 'wide')
    near(wide.layer!.left, wide.trigger.left, `${engine} wide: layer left`)
    near(wide.layer!.right, wide.trigger.right, `${engine} wide: layer right`)
    await close(page)
  },
  'below placement follows scrolling': async (page, engine) => {
    // placement="below": under the trigger, start edges aligned, offset gap.
    const below = await open(page, 'below')
    near(below.layer!.left, below.trigger.left, `${engine} below: layer left`)
    expect(below.layer!.top - below.trigger.bottom, `${engine} below: gap under the trigger`).toBeGreaterThanOrEqual(0)
    expect(below.layer!.top - below.trigger.bottom, `${engine} below: gap under the trigger`).toBeLessThanOrEqual(16)
    expect(below.layer!.width).toBeGreaterThanOrEqual(below.trigger.width - 1)
    // It follows the trigger when the page scrolls.
    await page.evaluate(() => window.scrollBy(0, 60))
    await settle(page)
    const scrolled = await geometry(page, 'below')
    if (scrolled.layer) {
      expect(scrolled.layer.top - scrolled.trigger.bottom, `${engine} below after scroll: gap`).toBeGreaterThanOrEqual(0)
      expect(scrolled.layer.top - scrolled.trigger.bottom, `${engine} below after scroll: gap`).toBeLessThanOrEqual(16)
    }
    await close(page)
    await page.evaluate(() => window.scrollTo(0, 0))
    await frames(page)
  },
  'layers follow eventless layout shifts': async (page, engine) => {
    // The anchor moves with no scroll or resize event (a layout shift): the layer follows it.
    await open(page, 'below')
    await page.evaluate(() => { (document.querySelector('[data-testid="below"]') as HTMLElement).style.marginLeft = '40px' })
    await frames(page)
    const shifted = await geometry(page, 'below')
    near(shifted.layer!.left, shifted.trigger.left, `${engine} below after a layout shift: layer left`)
    await close(page)
    await page.evaluate(() => { (document.querySelector('[data-testid="below"]') as HTMLElement).style.marginLeft = '' })
    await frames(page)
  },
  'RTL aligns the logical start edge': async (page, engine) => {
    // Right-to-left: the start edge is the right edge.
    const rtl = await open(page, 'rtl')
    near(rtl.layer!.right, rtl.trigger.right, `${engine} rtl: layer right`)
    expect(rtl.layer!.top).toBeGreaterThanOrEqual(rtl.trigger.bottom - 0.5)
    await close(page)
  },
  'bottom-edge layers flip above their trigger': async (page, engine) => {
    // A trigger at the bottom of the window: the list flips above it (position-try-fallbacks).
    const bottom = await open(page, 'bottom')
    near(bottom.layer!.left, bottom.trigger.left, `${engine} flip: layer left`)
    expect(bottom.layer!.bottom, `${engine} flip: above the trigger`).toBeLessThanOrEqual(bottom.trigger.top + 0.5)
    expect(bottom.layer!.top, `${engine} flip: inside the window`).toBeGreaterThanOrEqual(-0.5)
    await close(page)
  },
}

async function expectPlaced(page: AnyPage, engine: string, fallbackActive: boolean) {
  for (const check of Object.values(placementChecks)) await check(page, engine, fallbackActive)
}

test.describe('Astryx native anchor positioning', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await page.setViewportSize(VIEWPORT)
    await load(page, baseURL!, true)
    const native = await page.evaluate(() => CSS.supports('anchor-name: --a') && CSS.supports('position-area: self-block-end span-self-inline-end'))
    expect(native, 'runner Chromium implements anchor positioning').toBe(true)
  })

  // Each real geometry scenario has isolated page state and its existing test deadline.
  // The pinned Firefox positive path executes these same checks after its negative control.
  for (const [scenario, check] of Object.entries(placementChecks)) {
    test(scenario, async ({ page }) => { await check(page, 'Chromium', false) })
  }
})

test('Astryx layers sit at their trigger in the Firefox ESR 140 engine', async ({ baseURL }) => {
  test.setTimeout(240_000)
  const browser = await launchFirefoxEsr()
  try {
    const context = await browser.newContext({ viewport: VIEWPORT })
    const page = (await context.newPage()) as unknown as AnyPage & { on(event: 'pageerror', listener: (error: Error) => void): void }
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))

    // Without the fallback the engine misplaces the layer: the check below is meaningful.
    await load(page, baseURL!, false)
    const native = await page.evaluate(() => CSS.supports('anchor-name: --a'))
    expect(native, 'Firefox 140 lacks anchor positioning').toBe(false)
    const broken = await open(page, 'below')
    expect(Math.abs(broken.layer!.top - broken.trigger.bottom) > 16 || Math.abs(broken.layer!.left - broken.trigger.left) > 2, `without the fallback the layer is misplaced (layer ${broken.layer!.left},${broken.layer!.top}; trigger ${broken.trigger.left},${broken.trigger.bottom})`).toBe(true)
    await close(page)

    await load(page, baseURL!, true)
    await expectPlaced(page, 'Firefox 140', true)
    expect(errors, 'page errors in Firefox 140').toEqual([])
  } finally {
    await browser.close()
  }
})
