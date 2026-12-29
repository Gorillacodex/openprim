import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cn } from './cva'
import { afterClosing, follow, place, show } from './popover'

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
  const [shown, setShown] = React.useState(false)
  const pointer = React.useRef({ inside: false, down: false, leaving: 0 }).current
  const open = state !== 'closed'

  function opening(next: 'delayed-open' | 'instant-open') {
    stay()
    setShown(true)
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

  return (
    <>
      <Slot
        ref={trigger}
        aria-describedby={open ? id : undefined}
        data-state={state}
        // A move, because an element that scrolls under a resting pointer is entered, too.
        onPointerMove={(event) => {
          if (event.pointerType === 'touch' || pointer.inside) return
          pointer.inside = true
          opening('delayed-open')
        }}
        onPointerLeave={() => {
          pointer.inside = pointer.down = false
          leave()
        }}
        onPointerDown={() => {
          pointer.down = true
          close()
        }}
        onFocus={() => { if (!pointer.down) opening('instant-open') }}
        onBlur={close}
        onClick={() => {
          pointer.down = false
          close()
        }}
      >
        {children}
      </Slot>
      {shown && (
        <Bubble id={id} state={state} side={side} className={className} trigger={trigger} close={close} gone={() => setShown(false)} onPointerEnter={stay} onPointerLeave={leave}>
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
}

function Bubble({ state, side, trigger, close, gone, className, ...props }: BubbleProps) {
  const own = React.useRef<HTMLDivElement>(null)
  const open = state !== 'closed'
  const again = React.useRef(() => {})
  again.current = () => { if (own.current && trigger.current) place(own.current, trigger.current, '--radix-tooltip', { side, align: 'center' }) }

  React.useLayoutEffect(() => {
    const bubble = own.current
    if (!bubble || !trigger.current) return
    if (!open) return afterClosing(bubble, gone)
    show(bubble)
    closeOpen?.()
    closeOpen = close
    const over = new AbortController()
    follow(bubble, trigger.current, () => again.current(), over.signal)
    // Before a dialog around it hears of the key, and closes too.
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      close()
    }, { capture: true, signal: over.signal })
    return () => {
      over.abort()
      if (closeOpen === close) closeOpen = undefined
    }
  }, [open])
  React.useLayoutEffect(() => { if (open) again.current() })

  return (
    <div
      {...props}
      ref={own}
      popover="manual"
      role="tooltip"
      data-state={state}
      className={cn(
        'z-50 rounded-md border border-border bg-[var(--openprim-neutral-3)] px-2 py-1 text-xs text-[var(--openprim-neutral-11)] shadow-[var(--openprim-shadow-sm)]',
        'ui:w-max ui:max-w-[var(--radix-tooltip-content-available-width)] ui:overflow-visible ui:text-start ui:font-normal ui:tracking-normal ui:whitespace-normal ui:normal-case',
        className,
      )}
    />
  )
}
