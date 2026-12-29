import * as React from 'react'
import { createPortal } from 'react-dom'
import { Slot } from '@radix-ui/react-slot'
import { cn } from './cva'
import { useDirection } from './direction'
import {
  afterClosing, closeOnEscape, focusAfterPress, focusedBeside, follow, holdPage, isTopMenu, place, show, useBothRefs, useHome, useLayoutEffect, useShown, windowOf, type Placement,
} from './popover'

interface Menu {
  open: boolean
  setOpen(open: boolean): void
  modal: boolean
  dir: 'ltr' | 'rtl'
  id: string
  trigger: React.RefObject<HTMLButtonElement | null>
  /** What gets the focus when the menu opens. The button knows it: a key opens it at an item, the pointer at none. */
  start: React.RefObject<'first' | 'last' | 'menu' | undefined>
}

const MenuContext = React.createContext<Menu | null>(null)

function useMenu(part: string): Menu {
  const menu = React.useContext(MenuContext)
  if (!menu) throw new Error(`\`${part}\` must be used within \`DropdownMenu\``)
  return menu
}

export interface DropdownMenuProps {
  children?: React.ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?(open: boolean): void
  /** While it is open, nothing else in the page can be pressed or scrolled: a press outside only closes the menu. */
  modal?: boolean
  dir?: 'ltr' | 'rtl'
}

export function DropdownMenu({ children, open: given, defaultOpen = false, onOpenChange, modal = true, dir }: DropdownMenuProps) {
  const [own, setOwn] = React.useState(defaultOpen)
  const direction = useDirection(dir)
  const id = React.useId()
  const trigger = React.useRef<HTMLButtonElement>(null)
  const start = React.useRef<Menu['start']['current']>(undefined)
  const open = given ?? own

  function setOpen(next: boolean) {
    if (next === open) return
    if (given === undefined) setOwn(next)
    onOpenChange?.(next)
  }
  return <MenuContext.Provider value={{ open, setOpen, modal, dir: direction, id, trigger, start }}>{children}</MenuContext.Provider>
}

/** Every part can give its looks and its behavior to its child, for example to a link. */
type PartProps<Tag extends 'button' | 'div'> = React.ComponentPropsWithoutRef<Tag> & { asChild?: boolean }

const START_KEYS: Partial<Record<string, 'first' | 'last'>> = { Enter: 'first', ' ': 'first', ArrowDown: 'first', ArrowUp: 'last' }

export const DropdownMenuTrigger = React.forwardRef<HTMLButtonElement, PartProps<'button'>>(
  ({ asChild, disabled = false, onPointerDown, onKeyDown, onClick, ...props }, ref) => {
    const menu = useMenu('DropdownMenuTrigger')
    const pressed = React.useRef(false)
    const Comp = asChild ? Slot : 'button'
    const refs = useBothRefs(menu.trigger, ref)

    function toggle(start: Menu['start']['current']) {
      menu.start.current = start
      menu.setOpen(!menu.open)
    }

    return (
      <Comp
        type="button"
        id={`${menu.id}trigger`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? `${menu.id}content` : undefined}
        data-state={menu.open ? 'open' : 'closed'}
        data-disabled={disabled ? '' : undefined}
        disabled={disabled}
        {...props}
        ref={refs}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          // A mouse opens it at the press, and can go on to an item without letting go. A finger opens it at the click, because it may want to scroll.
          pressed.current = event.button === 0 && (event.defaultPrevented || event.pointerType !== 'touch')
          if (event.defaultPrevented || disabled || !pressed.current || event.ctrlKey) return
          // The focus goes into the menu, and the press would take it back to the button.
          if (!menu.open) event.preventDefault()
          toggle('menu')
        }}
        onClick={(event) => {
          onClick?.(event)
          // A script or a screen reader clicks with 0, and mostly without a press before.
          const byPointer = event.detail !== 0
          const isDone = pressed.current && (byPointer || menu.open)
          if (!event.defaultPrevented && !disabled && !isDone) toggle(byPointer ? 'menu' : 'first')
          pressed.current = false
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          const start = START_KEYS[event.key]
          if (event.defaultPrevented || disabled || !start) return
          event.preventDefault()
          if (!menu.open || start === 'first') toggle(start)
        }}
      />
    )
  },
)
DropdownMenuTrigger.displayName = 'DropdownMenuTrigger'

type PointerDownOutsideEvent = CustomEvent<{ originalEvent: PointerEvent }>
type FocusOutsideEvent = CustomEvent<{ originalEvent: FocusEvent }>

export interface DropdownMenuContentProps extends PartProps<'div'>, Partial<Placement> {
  /** The arrow keys go from the last item to the first, and back. */
  loop?: boolean
  /** With 'always', the menu follows a button that a CSS animation moves. */
  updatePositionStrategy?: 'optimized' | 'always'
  /** @deprecated Does nothing: there is no arrow. */
  arrowPadding?: number
  /** @deprecated Does nothing: a closed menu is not in the page. */
  forceMount?: true
  /** The focus is about to go back to the button. `preventDefault()` leaves it to you. */
  onCloseAutoFocus?(event: Event): void
  /** With `preventDefault()`, the menu stays open. The same goes for the next three. */
  onEscapeKeyDown?(event: KeyboardEvent): void
  onPointerDownOutside?(event: PointerDownOutsideEvent): void
  onFocusOutside?(event: FocusOutsideEvent): void
  onInteractOutside?(event: PointerDownOutsideEvent | FocusOutsideEvent): void
}

export const DropdownMenuContent = React.forwardRef<HTMLDivElement, DropdownMenuContentProps>((props, ref) => {
  const menu = useMenu('DropdownMenuContent')
  const [shown, gone] = useShown(menu.open)
  return shown ? <Content {...props} menu={menu} outerRef={ref} gone={gone} /> : null
})
DropdownMenuContent.displayName = 'DropdownMenuContent'

const ITEM = '[role^="menuitem"]'
const itemsOf = (content: HTMLElement) => Array.from(content.querySelectorAll<HTMLElement>(`${ITEM}:not([data-disabled])`))
/** Gives the focus to the first one that takes it. One that your CSS hides does not. */
const focusFirst = (items: HTMLElement[], options?: FocusOptions) => items.some((item) => {
  item.focus(options)
  return focusedBeside(item) === item
})

/** After this long, a letter begins a new word. */
const TIME_TO_TYPE_ON_MS = 1000

/** Tells `target` something, and gives back whether nobody said `preventDefault()`. */
function tell<T>(target: EventTarget, type: string, detail: T, ...listeners: (((event: CustomEvent<T>) => void) | undefined)[]) {
  const event = new CustomEvent(type, { bubbles: false, cancelable: true, detail })
  for (const listener of listeners) if (listener) target.addEventListener(type, listener as EventListener, { once: true })
  return target.dispatchEvent(event)
}

/** After a press has ended, its click comes within this time. */
const TIME_TO_CLICK_MS = 500

/** The press that closes the menu does nothing else: not at what lies behind, and not in a dialog around the menu. */
function swallow(press: PointerEvent, view: Window) {
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  stop(press)
  // Its click is still to come, after a finger a little later. It does not come when the pointer has moved away.
  const over = new AbortController()
  const options = { capture: true, signal: over.signal }
  view.addEventListener('pointerdown', () => over.abort(), options)
  for (const end of ['pointerup', 'pointercancel']) view.addEventListener(end, () => view.setTimeout(() => over.abort(), TIME_TO_CLICK_MS), options)
  view.addEventListener('click', (event) => {
    // A key and a script click with 0.
    if (event.detail === 0) return
    stop(event)
    over.abort()
  }, options)
}

interface ContentProps extends DropdownMenuContentProps {
  menu: Menu
  outerRef: React.ForwardedRef<HTMLDivElement>
  gone(): void
}

function Content({
  menu, outerRef, gone, asChild, className, loop,
  side = 'bottom', align = 'center', sideOffset = 4, alignOffset, avoidCollisions, collisionBoundary, collisionPadding, sticky, hideWhenDetached,
  updatePositionStrategy, arrowPadding: _arrowPadding, forceMount: _forceMount,
  onCloseAutoFocus, onEscapeKeyDown, onPointerDownOutside, onFocusOutside, onInteractOutside,
  onKeyDown, onPointerDown, onPointerUp, onPointerMove, onPointerLeave, onFocus, onBlur,
  style, ...props
}: ContentProps) {
  const own = React.useRef<HTMLDivElement>(null)
  /** Covers the page while the menu is open: nothing there reacts to the pointer, and a frame does not get the press that closes the menu. */
  const behind = React.useRef<HTMLDivElement>(null)
  const isUp = React.useRef(false)
  const isSunk = React.useRef(false)
  /** Whether somebody used the pointer last, and not a key. */
  const byPointer = React.useRef(false)
  const home = useHome(menu.trigger)
  const refs = useBothRefs(own, outerRef)
  const typed = React.useRef({ text: '', at: 0 }).current
  /** What had the focus last in here. */
  const last = React.useRef<HTMLElement | null>(null)
  const pressed = React.useRef<Element | null>(null)
  const Comp = asChild ? Slot : 'div'

  /** Something that was opened out of the menu has the keys and the presses until it closes: a dialog, the list of a `Select`, or another menu. */
  function isBelow(focused = own.current && focusedBeside(own.current)) {
    const above = focused?.closest('dialog, [role="dialog"], [role="alertdialog"], [role="listbox"]')
    return Boolean(own.current && (!isTopMenu(own.current) || (above && !above.contains(own.current))))
  }
  function rise() {
    if (behind.current) show(behind.current)
    if (own.current) show(own.current)
    isSunk.current = false
  }
  /** A dialog stands in the page, and what the browser shows as a popover would lie above it. */
  function sink() {
    for (const element of [behind.current, own.current]) element?.removeAttribute('popover')
    isSunk.current = true
  }

  // What happens while it is open meets the props of the last render.
  const now = React.useRef({} as { place(): void; key(event: KeyboardEvent): void; press(event: PointerEvent): void; stay(): void; close(): void })
  now.current = {
    place() {
      if (own.current && menu.trigger.current) {
        place(own.current, menu.trigger.current, '--radix-dropdown-menu', {
          side, align, sideOffset, alignOffset, avoidCollisions, collisionBoundary, collisionPadding, sticky, hideWhenDetached,
        })
      }
    },
    key(event) {
      if (isBelow()) return
      onEscapeKeyDown?.(event)
      if (event.defaultPrevented) return
      event.preventDefault()
      menu.setOpen(false)
    },
    press(event) {
      const path = event.composedPath()
      if (path.includes(own.current!) || isBelow()) return
      if (menu.modal) swallow(event, windowOf(own.current!))
      else if (path.includes(menu.trigger.current!)) return
      const detail = { originalEvent: event }
      if (tell(path[0]!, 'menu.pointerDownOutside', detail, onPointerDownOutside, onInteractOutside)) menu.setOpen(false)
    },
    /** The keys belong to an open menu, also when its item with the focus is taken away, or when a script moves the focus out. */
    stay() {
      const content = own.current
      if (!content || !menu.open || isBelow()) return
      const focused = focusedBeside(content)
      if (content.contains(focused) || (!menu.modal && focused && focused !== content.ownerDocument.body)) return
      last.current?.focus({ preventScroll: true })
      // It is not there anymore.
      if (!content.contains(focusedBeside(content))) content.focus({ preventScroll: true })
    },
    close: () => menu.setOpen(false),
  }
  useLayoutEffect(() => { if (isUp.current) now.current.place() })

  useLayoutEffect(() => {
    const content = own.current
    const trigger = menu.trigger.current
    if (!content) return
    if (!menu.open) {
      menu.start.current = undefined
      const mayGoBack = tell(content, 'menu.closeAutoFocus', undefined, onCloseAutoFocus)
      const focused = focusedBeside(content)
      // Not when somebody is already somewhere else.
      if (mayGoBack && (!focused || focused === content.ownerDocument.body || content.contains(focused)) && trigger) {
        if (byPointer.current) focusAfterPress(trigger)
        else trigger.focus()
      }
      return afterClosing(content, gone)
    }
    rise()
    now.current.place()
    isUp.current = true
    // The button can have an id of its own.
    if (trigger && !props['aria-labelledby']) content.setAttribute('aria-labelledby', trigger.id)
    const start = menu.start.current ?? (focusedBeside(content)?.matches(':focus-visible') ? 'first' : 'menu')
    byPointer.current = menu.start.current === 'menu'
    const over = new AbortController()
    const { signal } = over
    const view = windowOf(content)
    closeOnEscape(content, (event) => now.current.key(event), signal)
    const items = itemsOf(content)
    if (start === 'last') content.scrollTop = content.scrollHeight
    if (start === 'menu' || !focusFirst(start === 'last' ? items.reverse() : items, { preventScroll: true })) content.focus({ preventScroll: true })

    view.addEventListener('pointerdown', (event) => {
      byPointer.current = true
      now.current.press(event)
    }, { capture: true, signal })
    view.addEventListener('keydown', () => { byPointer.current = false }, { capture: true, signal })
    // A press in a frame, or somebody goes to another window.
    view.addEventListener('blur', () => now.current.close(), { signal })
    if (behind.current) holdPage(content, behind.current, signal)
    if (trigger) follow(content, trigger, () => now.current.place(), updatePositionStrategy === 'always', signal)
    const taken = new MutationObserver(() => now.current.stay())
    taken.observe(content, { childList: true, subtree: true })
    return () => {
      over.abort()
      taken.disconnect()
      isUp.current = false
    }
  }, [menu.open, home])

  function leaveItem(content: HTMLElement) {
    if (focusedBeside(content)?.matches(ITEM)) content.focus({ preventScroll: true })
  }
  /** React also brings what happens in a dialog or a menu that is a child of this one, and stands somewhere else in the page. */
  const isOwn = (event: React.SyntheticEvent) => event.currentTarget.contains(event.target as Node)

  if (!home) return null
  const content = (
    <Comp
      role="menu"
      id={`${menu.id}content`}
      aria-orientation="vertical"
      data-orientation="vertical"
      aria-labelledby={`${menu.id}trigger`}
      data-state={menu.open ? 'open' : 'closed'}
      dir={menu.dir}
      tabIndex={-1}
      {...props}
      ref={refs}
      // Not "auto": the browser would close a menu that opened at the press again when the button is let go, a press outside would also reach
      // what lies there, and a dialog around it would hear of Escape first.
      popover="manual"
      style={{ outline: 'none', ...style }}
      className={cn(
        'z-50 min-w-32 rounded-md border border-border bg-surface p-1 text-fg shadow-[var(--openprim-shadow-md)]',
        'ui:w-max ui:max-w-[var(--radix-dropdown-menu-content-available-width)] ui:max-h-[var(--radix-dropdown-menu-content-available-height)] ui:overflow-x-visible ui:overflow-y-[var(--radix-dropdown-menu-content-overflow)] ui:overscroll-contain ui:text-start ui:font-normal ui:tracking-normal ui:whitespace-normal ui:normal-case',
        className,
      )}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        const content = event.currentTarget
        const target = event.target as HTMLElement
        const { key } = event
        if (event.defaultPrevented || !isOwn(event) || isBelow()) return
        if (key === 'Tab') {
          // The browser goes on from the button.
          menu.trigger.current?.focus()
          return menu.setOpen(false)
        }
        // A field in the menu keeps its keys.
        const isItem = target.matches(ITEM)
        if ((!isItem && target !== content) || event.ctrlKey || event.altKey || event.metaKey) return
        const typing = typed.text !== '' && event.timeStamp - typed.at < TIME_TO_TYPE_ON_MS
        if (isItem && (key === 'Enter' || (key === ' ' && !typing))) {
          event.preventDefault()
          return target.click()
        }

        const items = itemsOf(content)
        const isBack = ['ArrowUp', 'End', 'PageDown'].includes(key)
        if (isBack || ['ArrowDown', 'Home', 'PageUp'].includes(key)) {
          event.preventDefault()
          const line = isBack ? items.reverse() : items
          const at = key.startsWith('Arrow') ? line.indexOf(target) : -1
          focusFirst([...line.slice(at + 1), ...(loop && at > 0 ? line.slice(0, at) : [])])
          return
        }
        const at = items.indexOf(target)
        if (key.length !== 1) return
        if (key === ' ') event.preventDefault()
        typed.text = (typing ? typed.text : '') + key.toLowerCase()
        typed.at = event.timeStamp
        // The same letter again goes to the next item that begins with it.
        const word = [...typed.text].every((letter) => letter === key.toLowerCase()) ? key.toLowerCase() : typed.text
        const from = Math.max(at + (word.length === 1 ? 1 : 0), 0)
        const textOf = (item: HTMLElement) => (item.dataset.textValue ?? item.textContent ?? '').trim().toLowerCase()
        ;[...items.slice(from), ...items.slice(0, from)].find((item) => textOf(item).startsWith(word))?.focus()
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        if (isOwn(event)) pressed.current = (event.target as Element).closest(ITEM)
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event)
        if (!isOwn(event)) return
        // Pressed at the button or at another item, and let go here. An item that was pressed itself gets a click from the browser.
        const item = (event.target as Element).closest<HTMLElement>(ITEM)
        if (!event.defaultPrevented && item !== pressed.current) item?.click()
        pressed.current = null
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event)
        if (event.defaultPrevented || event.pointerType !== 'mouse' || !menu.open || !isOwn(event) || isBelow()) return
        const item = (event.target as Element).closest<HTMLElement>(ITEM)
        if (!item || item.hasAttribute('data-disabled')) leaveItem(event.currentTarget)
        else if (item !== focusedBeside(item)) item.focus({ preventScroll: true })
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        if (event.pointerType === 'mouse' && menu.open && !isBelow()) leaveItem(event.currentTarget)
      }}
      // An attribute and not a state: nothing is drawn again when the pointer goes over the items.
      onFocus={(event) => {
        onFocus?.(event)
        if (!isOwn(event)) return
        // It is back from a dialog.
        if (isSunk.current) rise()
        last.current = event.target
        if (event.target.matches(ITEM)) event.target.setAttribute('data-highlighted', '')
      }}
      onBlur={(event) => {
        onBlur?.(event)
        if (!isOwn(event)) return
        event.target.removeAttribute('data-highlighted')
        const to = event.relatedTarget
        if (!to || !menu.open || event.currentTarget.contains(to) || to === menu.trigger.current) return
        if (isBelow(to)) {
          if (isTopMenu(event.currentTarget)) sink()
          return
        }
        const mayClose = tell(to, 'menu.focusOutside', { originalEvent: event.nativeEvent ?? event }, onFocusOutside, onInteractOutside)
        // Later, because an item can close the menu and send the focus somewhere itself.
        if (menu.modal) setTimeout(() => now.current.stay())
        else if (mayClose) menu.setOpen(false)
      }}
    />
  )
  return createPortal(
    <>
      {menu.modal && (
        <div
          ref={behind}
          popover="manual"
          aria-hidden
          className={cn('ui:fixed ui:inset-0 ui:z-50 ui:m-0 ui:size-full ui:border-0 ui:bg-transparent ui:p-0', !menu.open && 'ui:pointer-events-none')}
        />
      )}
      {content}
    </>,
    home,
  )
}

export const DropdownMenuGroup = React.forwardRef<HTMLDivElement, PartProps<'div'>>(({ asChild, ...props }, ref) => {
  const Comp = asChild ? Slot : 'div'
  return <Comp role="group" {...props} ref={ref} />
})
DropdownMenuGroup.displayName = 'DropdownMenuGroup'

export const DropdownMenuLabel = React.forwardRef<HTMLDivElement, PartProps<'div'>>(({ asChild, ...props }, ref) => {
  const Comp = asChild ? Slot : 'div'
  return <Comp {...props} ref={ref} />
})
DropdownMenuLabel.displayName = 'DropdownMenuLabel'

export const DropdownMenuSeparator = React.forwardRef<HTMLDivElement, PartProps<'div'>>(({ asChild, ...props }, ref) => {
  const Comp = asChild ? Slot : 'div'
  return <Comp role="separator" aria-orientation="horizontal" {...props} ref={ref} />
})
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator'

export interface DropdownMenuItemProps extends Omit<PartProps<'div'>, 'onSelect'> {
  disabled?: boolean
  /** With `preventDefault()`, the menu stays open. */
  onSelect?(event: Event): void
  /** What somebody types to get here, when it is not the text of the item. */
  textValue?: string
}

/** An item without looks. */
const Item = React.forwardRef<HTMLDivElement, DropdownMenuItemProps>(({ asChild, disabled = false, onSelect, textValue, onClick, ...props }, ref) => {
  const menu = useMenu('DropdownMenuItem')
  const Comp = asChild ? Slot : 'div'
  return (
    <Comp
      role="menuitem"
      // A press at one that is off gives it no focus.
      tabIndex={disabled ? undefined : -1}
      data-orientation="vertical"
      aria-disabled={disabled || undefined}
      data-disabled={disabled ? '' : undefined}
      data-text-value={textValue}
      {...props}
      ref={ref}
      onClick={(event) => {
        onClick?.(event)
        // React also brings the clicks in a dialog that is a child of the item.
        if (event.defaultPrevented || disabled || !menu.open || !event.currentTarget.contains(event.target as Node)) return
        if (tell(event.currentTarget, 'menu.itemSelect', undefined, onSelect)) menu.setOpen(false)
      }}
    />
  )
})

export const DropdownMenuItem = React.forwardRef<HTMLDivElement, DropdownMenuItemProps>(({ className, ...props }, ref) => (
  <Item
    ref={ref}
    className={cn(
      'flex min-h-[var(--openprim-touch-min)] cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm text-[var(--openprim-accent-11)] outline-none focus:bg-[var(--openprim-accent-4)] forced-colors:focus:outline-2 forced-colors:focus:outline-solid forced-colors:focus:-outline-offset-2 active:bg-[var(--openprim-accent-5)] data-[disabled]:opacity-[var(--openprim-opacity-disabled)]',
      className,
    )}
    {...props}
  />
))
DropdownMenuItem.displayName = 'DropdownMenuItem'

type Checked = boolean | 'indeterminate'

interface CheckedItemProps extends DropdownMenuItemProps {
  checked: Checked
  mark: string
}

/** An item with a mark in front of its text while it is checked. */
const CheckedItem = React.forwardRef<HTMLDivElement, CheckedItemProps>(({ checked, mark, className, children, ...props }, ref) => {
  const state = checked === 'indeterminate' ? checked : checked ? 'checked' : 'unchecked'
  return (
    <Item
      ref={ref}
      aria-checked={checked === 'indeterminate' ? 'mixed' : checked}
      className={cn(
        'relative flex min-h-[var(--openprim-touch-min)] cursor-default select-none items-center rounded-sm py-1.5 ps-8 pe-2 text-sm text-[var(--openprim-accent-11)] outline-none focus:bg-[var(--openprim-accent-4)] forced-colors:focus:outline-2 forced-colors:focus:outline-solid forced-colors:focus:-outline-offset-2 active:bg-[var(--openprim-accent-5)] data-[disabled]:opacity-[var(--openprim-opacity-disabled)]',
        className,
      )}
      {...props}
      data-state={state}
    >
      {children}
      {/* Behind the text, because typing looks for how an item begins. */}
      <span className="absolute start-2 inline-flex items-center justify-center">
        {checked ? <span aria-hidden data-state={state}>{mark}</span> : null}
      </span>
    </Item>
  )
})

export interface DropdownMenuCheckboxItemProps extends DropdownMenuItemProps {
  checked?: Checked
  onCheckedChange?(checked: boolean): void
}

export const DropdownMenuCheckboxItem = React.forwardRef<HTMLDivElement, DropdownMenuCheckboxItemProps>(
  ({ checked = false, onCheckedChange, onSelect, ...props }, ref) => (
    <CheckedItem
      ref={ref}
      role="menuitemcheckbox"
      checked={checked}
      mark="✓"
      onSelect={(event) => {
        onSelect?.(event)
        onCheckedChange?.(checked !== true)
      }}
      {...props}
    />
  ),
)
DropdownMenuCheckboxItem.displayName = 'DropdownMenuCheckboxItem'

const RadioContext = React.createContext<{ value?: string; onValueChange?(value: string): void }>({})

export interface DropdownMenuRadioGroupProps extends PartProps<'div'> {
  value?: string
  onValueChange?(value: string): void
}

export const DropdownMenuRadioGroup = React.forwardRef<HTMLDivElement, DropdownMenuRadioGroupProps>(({ value, onValueChange, ...props }, ref) => (
  <RadioContext.Provider value={{ value, onValueChange }}>
    <DropdownMenuGroup ref={ref} {...props} />
  </RadioContext.Provider>
))
DropdownMenuRadioGroup.displayName = 'DropdownMenuRadioGroup'

export interface DropdownMenuRadioItemProps extends DropdownMenuItemProps {
  value: string
}

export const DropdownMenuRadioItem = React.forwardRef<HTMLDivElement, DropdownMenuRadioItemProps>(({ value, onSelect, ...props }, ref) => {
  const group = React.useContext(RadioContext)
  return (
    <CheckedItem
      ref={ref}
      role="menuitemradio"
      checked={value === group.value}
      mark="•"
      onSelect={(event) => {
        onSelect?.(event)
        group.onValueChange?.(value)
      }}
      {...props}
    />
  )
})
DropdownMenuRadioItem.displayName = 'DropdownMenuRadioItem'
