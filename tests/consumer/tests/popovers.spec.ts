import AxeBuilder from '@axe-core/playwright'
import { expect, test as base, type Locator, type Page } from '@playwright/test'

// DropdownMenu and Tooltip with real keys and a real pointer. playwright.config.ts runs this on React and on Preact, in three browsers.
const test = base.extend<{ open: (name?: string) => Promise<void> }>({
  open: async ({ page }, use, info) => {
    const trouble: string[] = []
    page.on('pageerror', (error) => trouble.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') trouble.push(message.text()) })
    await use(async (name = 'index') => {
      await page.goto(`/popovers/${info.project.metadata.library}/${name}.html`)
      await page.waitForFunction(() => 'said' in window)
    })
    expect(trouble).toEqual([])
  },
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const item = (page: Page, name: string) => page.getByRole('menu').getByText(name, { exact: true })
const menu = (page: Page) => page.getByRole('menu')
const tooltip = (page: Page) => page.getByRole('tooltip')
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said.splice(0))
const box = async (locator: Locator) => (await locator.boundingBox())!
const middle = async (locator: Locator) => {
  const { x, y, width, height } = await box(locator)
  return [x + width / 2, y + height / 2] as const
}
/** Whether somebody sees it: nothing lies above it, and nothing cuts it off. */
const isOnTop = (locator: Locator) => locator.evaluate((element) => {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return [[left + 5, top + 5], [right - 5, bottom - 5]].every(([x, y]) => element.contains(document.elementFromPoint(x!, y!)))
})

test('keys open a menu, and the focus comes back', async ({ page, open }) => {
  await open()
  const file = button(page, 'File')
  await file.focus()
  for (const [key, name] of [['Enter', 'Apple'], ['Space', 'Apple'], ['ArrowDown', 'Apple'], ['ArrowUp', 'Large']] as const) {
    await page.keyboard.press(key)
    await expect(item(page, name)).toBeFocused()
    await expect(file).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(file).toBeFocused()
  }
  expect(await said(page)).toEqual(Array(4).fill(['opened', 'closed']).flat())
})

test('arrows, Home, End and letters go through the items that are not disabled', async ({ page, open }) => {
  await open()
  await button(page, 'File').focus()
  await page.keyboard.press('Enter')
  for (const [key, name] of [
    ['ArrowDown', 'Banana'], ['ArrowUp', 'Apple'], ['ArrowUp', 'Apple'], ['End', 'Large'], ['ArrowDown', 'Large'], ['Home', 'Apple'],
    ['z', 'Lemon'], ['b', 'Lemon'],
  ] as const) {
    await page.keyboard.press(key)
    await expect(item(page, name)).toBeFocused()
  }
  await expect(menu(page).locator('[data-highlighted]')).toHaveText('Lemon')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.type('pe')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Peeled' })).toBeFocused()
})

test('Enter and Space choose, and Tab leaves', async ({ page, open }) => {
  await open()
  const file = button(page, 'File')
  await file.focus()
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press(key)
    await expect(menu(page)).toHaveCount(0)
    await expect(file).toBeFocused()
    expect(await said(page)).toEqual(['opened', 'Apple', 'closed'])
  }
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  await expect(menu(page)).toHaveCount(0)
  await expect(button(page, 'Edit')).toBeFocused()
})

test('a pointer opens, goes over the items, and chooses', async ({ page, open }) => {
  await open()
  await button(page, 'File').click()
  await expect(menu(page)).toBeFocused()
  await item(page, 'Banana').hover()
  await expect(menu(page).locator('[data-highlighted]')).toHaveText('Banana')
  await item(page, 'Avocado').hover()
  await expect(menu(page)).toBeFocused()
  await page.mouse.click(...(await middle(item(page, 'Avocado'))))
  await item(page, 'Banana').click()
  await expect(menu(page)).toHaveCount(0)
  expect(await said(page)).toEqual(['opened', 'Banana', 'closed'])

  // In one go: press at the button, let go at an item.
  await page.mouse.move(...(await middle(button(page, 'File'))))
  await page.mouse.down()
  await page.mouse.move(...(await middle(item(page, 'Apple'))), { steps: 3 })
  await page.mouse.up()
  await expect(menu(page)).toHaveCount(0)
  expect(await said(page)).toEqual(['opened', 'Apple', 'closed'])

  // A screen reader or a script clicks without a press.
  await button(page, 'File').dispatchEvent('click')
  await expect(item(page, 'Apple')).toBeFocused()
})

test('a box and a choice in a menu keep what they are', async ({ page, open }) => {
  await open()
  await button(page, 'File').click()
  const peeled = page.getByRole('menuitemcheckbox', { name: 'Peeled' })
  await expect(peeled).toHaveAttribute('data-state', 'unchecked')
  await peeled.click()
  await expect(peeled).toBeChecked()
  await page.getByRole('menuitemradio', { name: 'Large' }).click()
  await expect(menu(page)).toHaveCount(0)
  await button(page, 'File').click()
  await expect(page.getByRole('menuitemradio', { name: 'Large' })).toHaveAttribute('data-state', 'checked')
  await expect(page.getByRole('menuitemradio', { name: 'Small' })).not.toBeChecked()
  await expect(peeled).toBeChecked()
})

test('a press outside only closes a menu', async ({ page, open }) => {
  await open()
  const file = button(page, 'File')
  await file.click()
  const after = await middle(button(page, 'After'))
  await page.mouse.click(...after)
  await expect(menu(page)).toHaveCount(0)
  await expect(file).toBeFocused()
  expect(await said(page)).toEqual(['opened', 'closed'])
  await page.mouse.click(...after)
  expect(await said(page)).toEqual(['after'])

  await file.click()
  await page.mouse.click(...(await middle(file)))
  await expect(menu(page)).toHaveCount(0)
})

test('with modal={false} it also reaches what is there', async ({ page, open }) => {
  await open()
  await button(page, 'Edit').click()
  // Its CSS animation ends first.
  await button(page, 'After').click()
  await expect(menu(page)).toHaveAttribute('data-state', 'closed')
  await expect(menu(page)).toHaveCount(0)
  expect(await said(page)).toEqual(['after'])

  await button(page, 'Edit').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#there$/)
  await expect(menu(page)).toHaveCount(0)
})

test('a finger opens, chooses and closes', async ({ browser, open: _open }, info) => {
  const context = await browser.newContext({ hasTouch: true, baseURL: info.project.use.baseURL ?? 'http://127.0.0.1:4329' })
  const page = await context.newPage()
  await page.goto(`/popovers/${info.project.metadata.library}/index.html`)
  await page.waitForFunction(() => 'said' in window)
  await button(page, 'File').tap()
  await item(page, 'Banana').tap()
  await expect(menu(page)).toHaveCount(0)
  await button(page, 'File').tap()
  await expect(menu(page)).toBeVisible()
  await page.touchscreen.tap(...(await middle(button(page, 'After'))))
  await expect(menu(page)).toHaveCount(0)
  expect(await said(page)).toEqual(['opened', 'Banana', 'closed', 'opened', 'closed'])
  await button(page, 'After').tap()
  expect(await said(page)).toEqual(['after'])
  await context.close()
})

test('a menu goes away with the row that it deletes', async ({ page, open }) => {
  await open()
  await button(page, 'Row').click()
  await item(page, 'Delete').click()
  await expect(page.getByText('Deleted')).toBeVisible()
  await button(page, 'After').click()
  expect(await said(page)).toEqual(['after'])
})

test('Escape and a press close what is in a dialog, and then the dialog', async ({ page, open }) => {
  await open()
  await button(page, 'Settings').click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await button(page, 'Theme').click()
  expect(await isOnTop(menu(page))).toBe(true)
  await page.mouse.click(5, 5)
  await expect(menu(page)).toHaveCount(0)
  await expect(dialog).toBeVisible()

  await button(page, 'Theme').press('Enter')
  await expect(item(page, 'Light')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(button(page, 'Theme')).toBeFocused()

  await page.keyboard.press('Tab')
  await expect(tooltip(page)).toBeVisible()
  expect(await isOnTop(tooltip(page))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(tooltip(page)).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('a dialog can be opened out of a menu', async ({ page, open }) => {
  await open()
  const more = button(page, 'More')
  await more.click()
  await item(page, 'Rename').click()
  await page.getByLabel('Name').fill('New')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // This one is a child of its item, so the menu stays until the dialog is gone.
  await more.press('ArrowDown')
  await page.keyboard.type('sh')
  await page.keyboard.press('Enter')
  const field = page.getByLabel('With')
  await field.click()
  await page.keyboard.type('Rae')
  await expect(field).toHaveValue('Rae')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(item(page, 'Share')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
})

test('a menu stands at its button', async ({ page, open }) => {
  await open()
  await button(page, 'File').click()
  let [at, it] = [await box(button(page, 'File')), await box(menu(page))]
  expect(it.x).toBeCloseTo(at.x, 0)
  expect(it.y).toBeCloseTo(at.y + at.height + 4, 0)
  await expect(menu(page)).toHaveAttribute('data-side', 'bottom')
  await page.keyboard.press('Escape')

  // No room below, and none beside it.
  await button(page, 'Corner').click()
  ;[at, it] = [await box(button(page, 'Corner')), await box(menu(page))]
  await expect(menu(page)).toHaveAttribute('data-side', 'top')
  expect(it.y + it.height).toBeCloseTo(at.y - 4, 0)
  expect(it.x + it.width).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth))
  await page.keyboard.press('Escape')

  await button(page, 'From the right').click()
  ;[at, it] = [await box(button(page, 'From the right')), await box(menu(page))]
  expect(it.x + it.width).toBeCloseTo(at.x + at.width, 0)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)

  // In a box that scrolls, cuts off and has a transform. The menu does not take the text styles of the box, and goes along when it scrolls.
  await button(page, 'Boxed').click()
  expect(await isOnTop(menu(page))).toBe(true)
  await expect(item(page, 'One of them')).toHaveCSS('text-transform', 'none')
  await page.getByTestId('box').evaluate((element) => { element.scrollTop = 30 })
  await expect.poll(async () => (await box(menu(page))).y - (await box(button(page, 'Boxed'))).y).toBeCloseTo(0, 0)
  expect((await box(menu(page))).x).toBeCloseTo((await box(button(page, 'Boxed'))).x + (await box(button(page, 'Boxed'))).width + 4, 0)
})

test('a menu can be open in the first HTML', async ({ page, open }) => {
  await open('open')
  await expect(item(page, 'There at once')).toBeVisible()
  await expect(menu(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(button(page, 'Open')).toBeFocused()
})

test('a tooltip comes with the keyboard and with the pointer', async ({ page, open }) => {
  await open()
  const save = button(page, 'Save')
  await button(page, 'First').focus()
  await page.keyboard.press('Tab')
  await expect(tooltip(page)).toBeVisible()
  await expect(save).toHaveAccessibleDescription(/^Saved by itself/)
  await page.keyboard.press('Escape')
  await expect(tooltip(page)).toHaveCount(0)
  await expect(save).toBeFocused()
  await button(page, 'First').focus()

  await save.hover()
  await expect(tooltip(page)).toBeVisible()
  const [at, it] = [await box(save), await box(tooltip(page))]
  expect(it.x + it.width / 2).toBeCloseTo(at.x + at.width / 2, 0)
  expect(it.y + it.height).toBeCloseTo(at.y, 0)
  // The pointer may go onto it, and stay.
  await page.mouse.move(it.x + 8, it.y + 4, { steps: 4 })
  await page.waitForTimeout(300)
  await expect(tooltip(page)).toBeVisible()
  await page.mouse.move(it.x - 30, it.y - 60, { steps: 4 })
  await expect(tooltip(page)).toHaveCount(0)

  await save.hover()
  await expect(tooltip(page)).toBeVisible()
  await button(page, 'Send').hover()
  await expect(tooltip(page)).toHaveText('Sent to all')
  await expect(tooltip(page)).toHaveAttribute('data-side', 'bottom')
  await save.click()
  await expect(tooltip(page)).toHaveCount(0)
  expect(await said(page)).toEqual(['save'])

  // A pointer that only flies over it, faster than the page is drawn.
  await button(page, 'Send').evaluate((element) => {
    const fly = (type: string, bubbles: boolean) => element.dispatchEvent(new PointerEvent(type, { bubbles, pointerType: 'mouse', relatedTarget: document.body }))
    fly('pointermove', true)
    fly('pointerout', true)
    fly('pointerleave', false)
  })
  await page.waitForTimeout(300)
  await expect(tooltip(page)).toHaveCount(0, { timeout: 100 })

  // No room above it.
  await save.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 4))
  await button(page, 'First').focus()
  await page.keyboard.press('Tab')
  await expect(tooltip(page)).toHaveAttribute('data-side', 'bottom')
})

test('nothing listens and nothing waits while they are closed', async ({ page, open }) => {
  await page.addInitScript(() => {
    const listening = new Set<string>()
    Object.assign(window, { listening })
    let count = 0
    for (const target of [Window.prototype, Document.prototype]) {
      const add = EventTarget.prototype.addEventListener
      target.addEventListener = function (this: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions) {
        const name = `${type} ${count++}`
        listening.add(name)
        options?.signal?.addEventListener('abort', () => listening.delete(name))
        add.call(this, type, listener, options)
      } as typeof target.addEventListener
    }
    const Observer = window.ResizeObserver
    window.ResizeObserver = class extends Observer {
      observe(element: Element) { listening.add('sizes'); super.observe(element) }
      disconnect() { listening.delete('sizes'); super.disconnect() }
    }
  })
  await open()
  const listening = () => page.evaluate(() => [...(window as unknown as { listening: Set<string> }).listening])
  const before = await listening()
  await button(page, 'File').click()
  expect((await listening()).length).toBeGreaterThan(before.length)
  await page.mouse.click(...(await middle(button(page, 'After'))))
  await expect(menu(page)).toHaveCount(0)
  await button(page, 'Save').hover()
  await expect(tooltip(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tooltip(page)).toHaveCount(0)
  expect(await listening()).toEqual(before)
})

test('axe finds nothing in an open menu', async ({ page, open }) => {
  await open()
  await button(page, 'File').click()
  expect((await new AxeBuilder({ page }).include('[role="menu"]').analyze()).violations).toEqual([])
})

test('the parts with a state of their own work, too', async ({ page, open }) => {
  await open()
  await page.getByRole('combobox', { name: 'Fruit' }).press('Enter')
  await expect(page.getByRole('option', { name: 'Apple' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('option', { name: 'Banana' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Fruit' })).toHaveText('Banana')
  await page.getByRole('checkbox', { name: 'News' }).click()
  await expect(page.getByRole('checkbox', { name: 'News' })).toBeChecked()
  await page.getByRole('switch', { name: 'Loud' }).press('Space')
  await expect(page.getByRole('switch', { name: 'Loud' })).toBeChecked()
  await page.getByRole('radio', { name: 'Free' }).press('ArrowDown', { delay: 50 })
  await expect(page.getByRole('radio', { name: 'Pro' })).toBeChecked()
  await page.getByRole('tab', { name: 'First' }).press('ArrowRight')
  await expect(page.getByRole('tabpanel')).toHaveText('Text two')
  await page.getByRole('button', { name: /December 20/ }).click()
  await expect(page.locator('output')).toHaveText('20')
  await button(page, 'Submit').click()
  const message = page.getByRole('region').getByRole('listitem')
  await expect(message).toHaveText(/^Sent/)
  await message.getByRole('button').click()
  await expect(message).toHaveCount(0)

  const city = page.getByRole('combobox', { name: 'City' })
  await city.fill('ro')
  await page.getByRole('option', { name: 'Rome' }).click()
  await expect(city).toHaveValue('Rome')
  await page.getByRole('searchbox', { name: 'Search rivers' }).fill('rh')
  await expect(page.getByRole('cell')).toHaveText(['Rhine'])
  await page.getByRole('textbox', { name: 'Email' }).fill('a@b.example')
  await page.keyboard.press('Enter')
  await expect.poll(() => said(page)).toEqual(['a@b.example'])

  // A list over a dialog.
  await button(page, 'Settings').click()
  await page.getByRole('combobox', { name: 'Size' }).click()
  await page.getByRole('option', { name: 'Large' }).click()
  await expect(page.getByRole('combobox', { name: 'Size' })).toHaveText('Large')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
})
