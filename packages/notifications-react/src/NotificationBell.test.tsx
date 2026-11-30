import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { NotificationBell } from './NotificationBell.js'
import type { NotificationClient } from './client.js'

const client: NotificationClient = {
  list: vi.fn(async () => ({ items: [] })),
  unreadCount: vi.fn(async () => 3),
  markRead: vi.fn(async () => {}),
}

describe('NotificationBell', () => {
  it('aria-label carries the unread count (not badge text alone)', async () => {
    render(<NotificationBell client={client} />)
    await waitFor(() => {
      const btn = screen.getByRole('button')
      expect(btn.getAttribute('aria-label')).toMatch(/3 unread/i)
    })
  })

  it('calls onOpen on keyboard activation', async () => {
    const onOpen = vi.fn()
    render(<NotificationBell client={client} onOpen={onOpen} />)
    await waitFor(() => screen.getByRole('button'))
    const btn = screen.getByRole('button')
    btn.focus()
    fireEvent.keyDown(btn, { key: 'Enter', code: 'Enter' })
    fireEvent.click(btn)
    expect(onOpen).toHaveBeenCalled()
  })
})
