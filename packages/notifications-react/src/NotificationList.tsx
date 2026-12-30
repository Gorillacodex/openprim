import { useRef, type ComponentType, type ReactNode } from 'react'
import { DataList } from '@openprim/ui-primitives'
import { useNotifications } from './useNotifications.js'
import type { NotificationClient, NotificationRecord } from './client.js'

export interface ListProps {
  /** Those with a `readAt` are read. */
  items: NotificationRecord[]
  onMarkRead(id: string): void
}

/** The same as in `@openprim/forms-react`, so one button fits both. */
export interface ButtonProps {
  type: 'submit' | 'button'
  /** The name for a screen reader, where the text alone doesn't say enough. */
  'aria-label'?: string
  disabled?: boolean
  onClick?(): void
  children: ReactNode
}

/** Your own parts for `NotificationList`. What you leave out is ours. Make them once, outside your components. */
export interface NotificationListComponents {
  List?: ComponentType<ListProps>
  Button?: ComponentType<ButtonProps>
}

export interface NotificationListProps {
  client: NotificationClient
  emptyState?: ReactNode
  /** Your own list and buttons, such as those of another UI library. */
  components?: NotificationListComponents
}

const PlainButton = (props: ButtonProps) => <button {...props} />

export function NotificationList({ client, emptyState, components: { List, Button = PlainButton } = {} }: NotificationListProps) {
  const { items, loading, error, markRead, hasMore, loadMore, reload } = useNotifications(client)
  const box = useRef<HTMLDivElement>(null)
  const onMarkRead = (id: string) => void markRead([id])

  if (items.length === 0 && error) {
    return (
      <div ref={box} tabIndex={-1}>
        <p role="alert">Your notifications couldn't be loaded.</p>
        <Button
          type="button"
          onClick={() => {
            // This button goes away. The box stays, also around the list, so the keyboard goes on from here.
            box.current?.focus()
            reload()
          }}
        >
          Try again
        </Button>
      </div>
    )
  }

  if (items.length === 0 && !loading && !hasMore) {
    return <>{emptyState ?? null}</>
  }

  return (
    <div ref={box} tabIndex={-1}>
      {error ? <p role="alert">That didn't work. Please try again.</p> : null}
      <div aria-live="polite">
        {List ? <List items={items} onMarkRead={onMarkRead} /> : (
          <DataList
            items={items.map((item) => ({
              term: item.title,
              value: (
                <>
                  {item.body ? <span>{item.body}</span> : null}
                  <Button type="button" aria-label={`Mark read: ${item.title}`} onClick={() => onMarkRead(item.id)}>
                    Mark read
                  </Button>
                </>
              ),
            }))}
          />
        )}
        {hasMore ? (
          <Button type="button" onClick={() => void loadMore()}>
            Load more
          </Button>
        ) : null}
      </div>
    </div>
  )
}
