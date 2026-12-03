import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { DashboardShell } from './DashboardShell'

describe('DashboardShell', () => {
  it('exposes nav, banner, and main landmarks with a skip link target', () => {
    render(
      <DashboardShell sidebar={<span>Nav items</span>} topbar={<span>Top</span>}>
        Page body
      </DashboardShell>,
    )
    expect(screen.getByRole('navigation')).toBeDefined()
    expect(screen.getByRole('banner')).toBeDefined()
    const main = screen.getByRole('main')
    expect(main).toHaveTextContent('Page body')
    const skip = screen.getByRole('link', { name: 'Skip to main content' })
    expect(skip.getAttribute('href')).toBe(`#${main.id}`)
  })

  it('keeps sidebar toggle focusable in keyboard order (edge: collapsed)', () => {
    const onSidebarToggle = vi.fn()
    render(
      <DashboardShell sidebar="Side" sidebarCollapsed onSidebarToggle={onSidebarToggle}>
        Body
      </DashboardShell>,
    )
    const toggle = screen.getByRole('button', { name: 'Open navigation' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.getAttribute('aria-controls')).toBe('dashboard-sidebar-content')
    expect(screen.getByText('Side').className).toContain('hidden md:block')
    fireEvent.click(toggle)
    expect(onSidebarToggle).toHaveBeenCalledTimes(1)
  })

  it('places the header, mobile navigation, and main in document and keyboard order', async () => {
    const { container } = render(
      <DashboardShell
        layout="header-first"
        navigationLabel="Administration"
        sidebar={<a href="/content">Content</a>}
        topbar={<button type="button">Sign out</button>}
        onSidebarToggle={() => undefined}
      >
        <a href="/new">Create an entry</a>
      </DashboardShell>,
    )
    const header = screen.getByRole('banner')
    const nav = screen.getByRole('navigation', { name: 'Administration' })
    const main = screen.getByRole('main')
    const toggle = screen.getByRole('button', { name: 'Close navigation' })
    expect(header.nextElementSibling).toBe(nav)
    expect(nav.nextElementSibling).toBe(main)
    expect(header).toContainElement(toggle)
    expect(toggle).toHaveAttribute('aria-controls', nav.id)
    expect(main).toHaveAttribute('tabindex', '-1')

    expect([...container.querySelectorAll('a[href], button')].map(node => node.textContent)).toEqual([
      'Skip to main content', 'Close navigation', 'Sign out', 'Content', 'Create an entry',
    ])
    await expect(axe(container)).resolves.toHaveNoViolations()
  })

  it('returns focus to the mobile disclosure after Escape and leaves a hidden desktop control alone', () => {
    function ControlledShell() {
      const [collapsed, setCollapsed] = useState(true)
      return (
        <DashboardShell
          layout="header-first"
          sidebar={<a href="/content">Content</a>}
          sidebarCollapsed={collapsed}
          onSidebarToggle={() => setCollapsed(current => !current)}
        >
          Page body
        </DashboardShell>
      )
    }
    render(<ControlledShell />)
    const toggle = screen.getByRole('button', { name: 'Open navigation' })
    const nav = screen.getByRole('navigation', { name: 'Sidebar' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(nav).toHaveClass('hidden', 'md:block')
    toggle.focus()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const link = screen.getByRole('link', { name: 'Content' })
    link.focus()
    fireEvent.keyDown(link, { key: 'Escape' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()

    fireEvent.click(toggle)
    toggle.style.display = 'none'
    link.focus()
    fireEvent.keyDown(link, { key: 'Escape' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(link).toHaveFocus()
  })
})
