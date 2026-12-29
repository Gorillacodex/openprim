import * as React from 'react'
import { createPortal } from 'react-dom'
import { Slot } from '@radix-ui/react-slot'
import { cn } from './cva'
import { afterClosing, closeOnEscape, focusedBeside, follow, isFocusAfterPress, place, show, useHome, useLayoutEffect, useShown, windowOf } from './popover'

export interface TooltipProps {
  content: React.ReactNode
  children: React.ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
  className?: string
}

/** Somebody who moves from the button to the tooltip may cross the page between them. */
const TIME_TO_REACH_IT_MS = 150

/** Closes the tooltip that is open. There is never a second one. */
let closeOpen: (() => void) | undefined

export function Tooltip({ content, children, side = 'top', className }: TooltipProps) {
  const id = React.useId()
  const trigger = React.useRef<HTMLElement>(null)
  // The names are for your CSS: opened by the pointer, or by the keyboard.
  const [state, setState] = React.useState<'closed' | 'delayed-open' | 'instant-open'>('closed')
  const open = state !== 'closed'
  const [shown, gone] = useShown(open)
  const pointer = React.useRef({ inside: false, down: false, leaving: 0, windowLeft: false }).current

  function opening(next: 'delayed-open' | 'instant-open') {
    stay()
    setState((now) => (now === 'closed' ? next : now))
  }
  function close() {
    stay()
    setState('closed')
  }
  function stay() {
    window.clearTimeout(pointer.leaving)
  }
  function leave() {
    stay()
    // Also when `open` still says no: a quick pointer is gone before the tooltip is drawn.
    pointer.leaving = window.setTimeout(close, TIME_TO_REACH_IT_MS)
  }
  React.useEffect(() => stay, [])

  const describedBy = (children.props as { 'aria-describedby'?: string })['aria-describedby']
  return (
    <>
      <Slot
        ref={trigger}
        aria-describedby={open ? id : undefined}
        data-state={state}
        // A move, because an element that scrolls under a resting pointer is entered, too.
        onPointerMove={(event) => {
          if (event.defaultPrevented || event.pointerType === 'touch' || pointer.inside) return
          pointer.inside = true
          opening('delayed-open')
        }}
        onPointerLeave={() => {
          pointer.inside = pointer.down = false
          leave()
        }}
        onPointerDown={(event) => {
          pointer.down = true
          if (!event.defaultPrevented) close()
        }}
        onFocus={(event) => {
          const { target } = event
          const isBack = pointer.windowLeft && !event.relatedTarget
          pointer.windowLeft = false
          // Not by a press, and not when somebody only comes back to this window.
          if (event.defaultPrevented || pointer.down || isBack || isFocusAfterPress()) return
          // Nor when a script moves the focus after a press, for example into a dialog that opens.
          if (focusedBeside(target) === target && !target.matches(':focus-visible')) return
          opening('instant-open')
        }}
        onBlur={({ target }) => {
          // It keeps the focus of the page, so it is the window that has lost it.
          pointer.windowLeft = focusedBeside(target) === target
          close()
        }}
        onClick={(event) => {
          pointer.down = false
          if (!event.defaultPrevented) close()
        }}
      >
        {open && describedBy ? React.cloneElement(children, { 'aria-describedby': `${describedBy} ${id}` } as object) : children}
      </Slot>
      {shown && (
        <Bubble
          id={id}
          state={state}
          side={side}
          className={className}
          trigger={trigger}
          close={close}
          gone={gone}
          onWindowLeft={() => {
            pointer.inside = false
            close()
          }}
          onPointerEnter={stay}
          onPointerLeave={leave}
        >
          {content}
        </Bubble>
      )}
    </>
  )
}

interface BubbleProps extends React.HTMLAttributes<HTMLDivElement> {
  state: string
  side: NonNullable<TooltipProps['side']>
  trigger: React.RefObject<HTMLElement | null>
  close(): void
  gone(): void
  onWindowLeft(): void
}

function Bubble({ state, side, trigger, close, gone, onWindowLeft, className, ...props }: BubbleProps) {
  const own = React.useRef<HTMLDivElement>(null)
  const home = useHome(trigger)
  const open = state !== 'closed'
  const again = React.useRef(() => {})
  again.current = () => {
    if (own.current && trigger.current) place(own.current, trigger.current, '--radix-tooltip', { side, align: 'center', hideWhenDetached: true })
  }

  useLayoutEffect(() => {
    const bubble = own.current
    if (!bubble || !trigger.current) return
    if (!open) return afterClosing(bubble, gone)
    show(bubble)
    closeOpen?.()
    closeOpen = close
    const over = new AbortController()
    follow(bubble, trigger.current, () => again.current(), false, over.signal)
    closeOnEscape(bubble, (event) => {
      event.preventDefault()
      close()
    }, over.signal)
    // Another window can come over the pointer, and nothing says that it has left.
    windowOf(bubble).addEventListener('blur', onWindowLeft, { signal: over.signal })
    return () => {
      over.abort()
      if (closeOpen === close) closeOpen = undefined
    }
  }, [open, home])
  useLayoutEffect(() => { if (open) again.current() })

  if (!home) return null
  return createPortal(
    <div
      {...props}
      ref={own}
      popover="manual"
      role="tooltip"
      data-state={state}
      className={cn(
        'z-50 rounded-md border border-border bg-[var(--openprim-neutral-3)] px-2 py-1 text-xs text-[var(--openprim-neutral-11)] shadow-[var(--openprim-shadow-sm)]',
        'ui:w-max ui:max-w-[var(--radix-tooltip-content-available-width)] ui:overflow-visible',
        className,
      )}
    />,
    home,
  )
}
