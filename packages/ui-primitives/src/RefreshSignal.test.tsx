import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RefreshSignal } from './RefreshSignal'

describe('RefreshSignal', () => {
  it('is decorative (aria-hidden) — the room-announcing status lives in QueryBoundary, not here', () => {
    render(<RefreshSignal />)
    const signal = screen.getByTestId('refresh-signal')
    expect(signal).toHaveAttribute('aria-hidden', 'true')
    expect(signal).toHaveAttribute('data-variant', 'refreshing')
  })

  it('renders the error variant for the stale-data-with-failing-refetch affordance', () => {
    render(<RefreshSignal variant="error" />)
    expect(screen.getByTestId('refresh-signal')).toHaveAttribute('data-variant', 'error')
    expect(screen.getByTestId('refresh-signal-bar').className).toContain('bg-danger')
  })

  it.each([
    { direction: 'rtl', sweep: 'rtl' },
    { direction: '', sweep: 'ltr' },
  ])('uses the $sweep sweep for direction "$direction" and respects reduced motion', ({ direction, sweep }) => {
    const priorDir = document.documentElement.dir
    document.documentElement.dir = direction

    try {
      render(<RefreshSignal />)
      const className = screen.getByTestId('refresh-signal-bar').className
      expect(className).toContain('motion-reduce:animate-none')
      expect(className).toContain(`refresh-signal-sweep-${sweep}`)
    } finally {
      document.documentElement.dir = priorDir
    }
  })
})
