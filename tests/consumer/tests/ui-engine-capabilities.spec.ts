import { expect, test } from '@playwright/test'

test('radix capability resolves through ui-primitives', async ({ page }) => {
  await page.goto('/ui-radix-capability')
  await expect(page.getByTestId('radix-capability')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Radix action' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Radix project name' })).toHaveValue('Platform')
})

test('astryx capability resolves through ui-primitives', async ({ page }) => {
  await page.goto('/ui-astryx-capability')
  await expect(page.getByTestId('astryx-capability')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Astryx action' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Astryx project name' })).toHaveValue('Platform')
})
