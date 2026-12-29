import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from './DropdownMenu'

describe('DropdownMenu', () => {
  it('shows menu items only after the trigger is activated', async () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Edit</DropdownMenuItem>
          <DropdownMenuItem>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull()
    const trigger = screen.getByText('Open menu')
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeTruthy()
      expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeTruthy()
    })
  })

  it('exposes a checkbox item with role=menuitemcheckbox and its checked state after activation', async () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked>Show grid</DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull()
    const trigger = screen.getByText('Open menu')
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    await waitFor(() => {
      const item = screen.getByRole('menuitemcheckbox', { name: 'Show grid' })
      expect(item.getAttribute('aria-checked')).toBe('true')
      expect(item).toHaveClass('ps-8', 'pe-2')
      expect(item.querySelector('span')).toHaveClass('start-2')
      expect(screen.getByRole('menu')).toHaveAttribute('dir', document.documentElement.dir || 'ltr')
    })
  })

  it('exposes radio items with role=menuitemradio inside a radio group after activation', async () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup value="b">
            <DropdownMenuRadioItem value="a">Option A</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="b">Option B</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    expect(screen.queryByRole('menuitemradio')).toBeNull()
    const trigger = screen.getByText('Open menu')
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    await waitFor(() => {
      expect(screen.getByRole('menuitemradio', { name: 'Option A' }).getAttribute('aria-checked')).toBe('false')
      const checked = screen.getByRole('menuitemradio', { name: 'Option B' })
      expect(checked).toHaveAttribute('aria-checked', 'true')
      expect(checked).toHaveClass('ps-8', 'pe-2')
      expect(checked.querySelector('span')).toHaveClass('start-2')
    })
  })

  it('migrates content shadow to token vars and stays axe-clean', async () => {
    const { container } = render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Edit</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    expect(screen.getByRole('menu').className).toContain('shadow-[var(--openprim-shadow-md)]')
    await expect(axe(container)).resolves.toHaveNoViolations()
  })

  it('stays open when a handler prevents the closing', () => {
    const prevent = vi.fn((event: Event) => event.preventDefault())
    const inside = vi.fn()
    render(
      <>
        <DropdownMenu defaultOpen modal={false}>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent onEscapeKeyDown={prevent} onInteractOutside={prevent}>
            <DropdownMenuItem onSelect={prevent} onClick={inside}>Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button type="button">Outside</button>
      </>,
    )
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }))
    fireEvent.click(screen.getByRole('menuitem'))
    expect(prevent).toHaveBeenCalledTimes(3)
    expect(inside).toHaveBeenCalledOnce()
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('leaves `open` and the focus afterwards to you', () => {
    const onOpenChange = vi.fn()
    const menu = (open: boolean) => (
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent onCloseAutoFocus={(event) => event.preventDefault()}><DropdownMenuItem>Edit</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
    )
    const { rerender } = render(menu(true))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(onOpenChange.mock.calls).toEqual([[false]])
    expect(screen.getByRole('menu')).toBeTruthy()
    rerender(menu(false))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByText('Open menu')).not.toHaveFocus()
  })

  it('gives refs, ids and looks to a child', () => {
    const trigger = createRef<HTMLButtonElement>()
    const content = createRef<HTMLDivElement>()
    const item = createRef<HTMLDivElement>()
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger ref={trigger} id="mine">Open menu</DropdownMenuTrigger>
        <DropdownMenuContent ref={content}><DropdownMenuItem ref={item} asChild className="own"><a href="#there">Go</a></DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>,
    )
    expect(trigger.current).toBe(screen.getByText('Open menu'))
    expect(content.current).toBe(screen.getByRole('menu', { name: 'Open menu' }))
    expect(item.current).toBe(screen.getByText('Go'))
    expect(item.current).toHaveAttribute('role', 'menuitem')
    expect(item.current).toHaveClass('own', 'rounded-sm')
  })

  it('opens with a press and a click of a test, and with a click alone', () => {
    render(<DropdownMenu><DropdownMenuTrigger>Open menu</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>Edit</DropdownMenuItem></DropdownMenuContent></DropdownMenu>)
    const trigger = screen.getByText('Open menu')
    fireEvent.pointerDown(trigger, { button: 0 })
    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem'))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(trigger)
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('hides the rest of the page while it is open, and only then', () => {
    const page = (there: boolean) => <><p>Beside</p>{there && <DropdownMenu defaultOpen><DropdownMenuTrigger>Open menu</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>Edit</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}</>
    const { rerender, container } = render(page(true))
    expect(container).toHaveAttribute('aria-hidden', 'true')
    rerender(page(false))
    expect(container).not.toHaveAttribute('aria-hidden')
  })

  it('says where a part belongs', () => {
    expect(() => render(<DropdownMenuTrigger>Open menu</DropdownMenuTrigger>)).toThrow('`DropdownMenuTrigger` must be used within `DropdownMenu`')
  })
})
