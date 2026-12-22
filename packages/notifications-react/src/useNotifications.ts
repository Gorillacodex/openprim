import { useCallback, useEffect, useRef, useState } from 'react'
import type { NotificationRecord } from '@openprim/notifications/inbox'
import type { NotificationClient } from './client.js'

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e))
}

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

/**
 * Loads the first page and the unread count, and with `pollMs` asks for the count again every `pollMs`. A hidden tab
 * is not polled: a poll that came due while hidden is sent once when the tab is visible again. A poll that comes due
 * while the last one is unanswered is skipped.
 */
export function useNotifications(client: NotificationClient, opts?: { pollMs?: number }) {
  const [items, setItems] = useState<NotificationRecord[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  const clientRef = useRef(client)
  clientRef.current = client
  const nextCursorRef = useRef<string | undefined>(undefined)
  // Outlives one polling effect, so a changed pollMs cannot start a second request beside the old one.
  const pollInFlightRef = useRef(false)

  const reload = useCallback(() => {
    setReloadToken((t) => t + 1)
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    nextCursorRef.current = undefined

    void Promise.all([clientRef.current.list(), clientRef.current.unreadCount()])
      .then(([page, count]) => {
        if (!cancelled) {
          setItems(page.items)
          nextCursorRef.current = page.nextCursor
          setHasMore(Boolean(page.nextCursor))
          setUnread(count)
          setLoading(false)
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(toError(e))
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [reloadToken])

  const loadMore = useCallback(async () => {
    const cursor = nextCursorRef.current
    if (!cursor) return

    try {
      const page = await clientRef.current.list({ cursor })
      nextCursorRef.current = page.nextCursor
      setHasMore(Boolean(page.nextCursor))
      setItems((prev) => [...prev, ...page.items])
    } catch (e: unknown) {
      setError(toError(e))
    }
  }, [])

  const markRead = useCallback(
    async (ids: string[] | 'all') => {
      const snapshot = { items, unread }

      if (ids === 'all') {
        const now = new Date().toISOString()
        setItems((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? now })))
        setUnread(0)
      } else {
        const now = new Date().toISOString()
        let newlyRead = 0
        setItems((prev) =>
          prev.map((item) => {
            if (ids.includes(item.id) && !item.readAt) {
              newlyRead++
              return { ...item, readAt: now }
            }
            return item
          }),
        )
        setUnread((u) => Math.max(0, u - newlyRead))
      }

      try {
        await clientRef.current.markRead(ids)
      } catch (e: unknown) {
        // Mutation error-split (same as content-react): BOTH capture AND reject.
        setItems(snapshot.items)
        setUnread(snapshot.unread)
        const err = toError(e)
        setError(err)
        throw err
      }
    },
    [items, unread],
  )

  useEffect(() => {
    const pollMs = opts?.pollMs
    if (!pollMs) return

    let cancelled = false
    let dueWhileHidden = false
    let timer = setTimeout(poll, pollMs)

    function poll() {
      dueWhileHidden = isHidden()
      if (dueWhileHidden) return // no timer until the tab is visible again
      timer = setTimeout(poll, pollMs)
      if (!pollInFlightRef.current) void refreshUnread()
    }

    async function refreshUnread() {
      pollInFlightRef.current = true
      try {
        const count = await clientRef.current.unreadCount()
        if (!cancelled) setUnread(count)
      } catch (e: unknown) {
        if (!cancelled) setError(toError(e))
      } finally {
        pollInFlightRef.current = false
      }
    }

    function onVisibilityChange() {
      if (dueWhileHidden) poll()
    }

    const page = typeof document === 'undefined' ? undefined : document
    page?.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      cancelled = true
      clearTimeout(timer)
      page?.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [opts?.pollMs])

  return { items, unread, loading, error, hasMore, loadMore, markRead, reload }
}
