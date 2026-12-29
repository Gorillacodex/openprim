import { createRef } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { Tooltip } from './Tooltip'

describe('Tooltip', () => {
  it('reveals content on focus (never hover-only) so it is keyboard-reachable', async () => {
    render(
      <Tooltip content="Saved automatically">
        <button type="button">Save</button>
      </Tooltip>,
    )
    fireEvent.focus(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findAllByText('Saved automatically')).not.toHaveLength(0)
  })

  it('uses token-backed tooltip chrome and stays axe-clean', async () => {
    const { container } = render(
      <Tooltip content="Saved automatically">
        <button type="button">Save</button>
      </Tooltip>,
    )
    fireEvent.focus(screen.getByRole('button', { name: 'Save' }))
    const visibleTooltipText = (await screen.findAllByText('Saved automatically')).find(
      (element) => element.closest('[data-state]') !== null,
    )
    expect(visibleTooltipText?.closest('[data-state]')?.className).toContain('shadow-[var(--openprim-shadow-sm)]')
    await expect(axe(container)).resolves.toHaveNoViolations()
  })

  it('leaves the handlers and the ref of the button alone, and shows one at a time', () => {
    const calls: string[] = []
    const ref = createRef<HTMLButtonElement>()
    render(
      <>
        <Tooltip content="First text"><button ref={ref} type="button" onFocus={() => calls.push('focus')} onClick={() => calls.push('click')}>First</button></Tooltip>
        <Tooltip content="Second text"><button type="button">Second</button></Tooltip>
      </>,
    )
    const first = screen.getByRole('button', { name: 'First' })
    expect(ref.current).toBe(first)
    fireEvent.focus(first)
    expect(first).toHaveAttribute('data-state', 'instant-open')
    expect(first).toHaveAccessibleDescription('First text')
    fireEvent.pointerMove(screen.getByRole('button', { name: 'Second' }), { pointerType: 'mouse' })
    expect(screen.getByRole('tooltip')).toHaveTextContent('Second text')
    expect(first).not.toHaveAttribute('aria-describedby')
    fireEvent.click(first)
    expect(calls).toEqual(['focus', 'click'])
  })

  it('does not come for a finger', () => {
    render(<Tooltip content="Saved"><button type="button">Save</button></Tooltip>)
    fireEvent.pointerMove(screen.getByRole('button'), { pointerType: 'touch' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
