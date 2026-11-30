import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { Grid } from './Grid'

HTMLCanvasElement.prototype.getContext = (() => ({ measureText: () => ({ width: 0 }) })) as unknown as typeof HTMLCanvasElement.prototype.getContext

describe('Grid', () => {
  it('renders children', () => {
    render(
      <Grid data-testid="grid">
        <span>One</span>
        <span>Two</span>
      </Grid>,
    )
    expect(screen.getByText('One')).toBeTruthy()
    expect(screen.getByText('Two')).toBeTruthy()
  })

  it('applies the gap token var and min-width overflow guard', () => {
    render(<Grid data-testid="grid" gap="4">Body</Grid>)
    const grid = screen.getByTestId('grid')
    expect(grid.style.getPropertyValue('--grid-gap')).toBe('var(--openprim-space-4)')
    expect(grid.style.gap).toBe('var(--grid-gap)')
    expect(grid.style.minWidth).toBe('0px')
  })

  it('stays axe-clean', async () => {
    const { container } = render(<Grid><span>Item</span></Grid>)
    await expect(axe(container)).resolves.toHaveNoViolations()
  })
})
