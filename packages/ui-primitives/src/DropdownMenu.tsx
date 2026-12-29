import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cn } from './cva'
import { useDirection } from './direction'
import { afterClosing, follow, place, show, type Placement } from './popover'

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
  /** Whether a press outside only closes the menu, and does not reach what is there. */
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
    React.useImperativeHandle(ref, () => menu.trigger.current as HTMLButtonElement)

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
        ref={menu.trigger}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          // A mouse opens it at the press, and can go on to an item without letting go. A finger opens it at the click, because it may want to scroll.
          pressed.current = event.button === 0 && event.pointerType !== 'touch'
          if (event.defaultPrevented || disabled || !pressed.current || event.ctrlKey) return
          // The focus goes into the menu, and the press would take it back to the button.
          if (!menu.open) event.preventDefault()
          toggle('menu')
        }}
        onClick={(event) => {
          onClick?.(event)
          // A script or a screen reader clicks with 0, and no press was before it.
          const byPointer = event.detail !== 0
          if (!event.defaultPrevented && !disabled && !(byPointer && pressed.current)) toggle(byPointer ? 'menu' : 'first')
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
  // A CSS animation may still close it.
  const [shown, setShown] = React.useState(menu.open)
  if (menu.open && !shown) setShown(true)
  return menu.open || shown ? <Content {...props} menu={menu} outerRef={ref} gone={() => setShown(false)} /> : null
})
DropdownMenuContent.displayName = 'DropdownMenuContent'

const ITEM = '[role^="menuitem"]'
/** What has the focus, also in a shadow tree. */
const focusedBeside = (content: HTMLElement) => (content.getRootNode() as Document | ShadowRoot).activeElement
const itemsOf = (content: HTMLElement) => Array.from(content.querySelectorAll<HTMLElement>(`${ITEM}:not([data-disabled])`))

/** After this long, a letter begins a new word. */
const TIME_TO_TYPE_ON_MS = 1000

/** Tells `target` something, and gives back whether nobody said `preventDefault()`. */
function tell<T>(target: EventTarget, type: string, detail: T, ...listeners: (((event: CustomEvent<T>) => void) | undefined)[]) {
  const event = new CustomEvent(type, { bubbles: false, cancelable: true, detail })
  for (const listener of listeners) if (listener) target.addEventListener(type, listener as EventListener, { once: true })
  return target.dispatchEvent(event)
}

/** The press that closes the menu does nothing else: not at what lies behind, and not in a dialog around the menu. */
function swallow(press: PointerEvent) {
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  stop(press)
  // Its click is still to come, unless the pointer moves away. So the next press ends the waiting, too.
  const over = new AbortController()
  const options = { capture: true, signal: over.signal }
  window.addEventListener('pointerdown', () => over.abort(), options)
  window.addEventListener('click', (event) => {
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

// React 18 says on the server that a layout effect does nothing there. A menu can be open in the first HTML.
const useLayoutEffect = typeof document === 'undefined' ? React.useEffect : React.useLayoutEffect

function Content({
  menu, outerRef, gone, asChild, className, loop,
  side = 'bottom', align = 'center', sideOffset = 4, alignOffset, avoidCollisions, collisionPadding,
  onCloseAutoFocus, onEscapeKeyDown, onPointerDownOutside, onFocusOutside, onInteractOutside,
  onKeyDown, onPointerDown, onPointerUp, onPointerMove, onPointerLeave, onFocus, onBlur,
  style, ...props
}: ContentProps) {
  const own = React.useRef<HTMLDivElement>(null)
  const typed = React.useRef({ text: '', at: 0 }).current
  const pressed = React.useRef<Element | null>(null)
  const Comp = asChild ? Slot : 'div'
  React.useImperativeHandle(outerRef, () => own.current as HTMLDivElement)

  /** A dialog that was opened out of the menu has the keys and the presses, until it closes. */
  function isBelow(focused = own.current && focusedBeside(own.current)) {
    const dialog = focused?.closest('dialog, [role="dialog"], [role="alertdialog"]')
    return Boolean(dialog && !dialog.contains(own.current))
  }

  // What happens while it is open meets the props of the last render.
  const now = React.useRef({} as { place(): void; key(event: KeyboardEvent): void; press(event: PointerEvent): void; close(): void })
  now.current = {
    place() {
      if (own.current && menu.trigger.current) {
        place(own.current, menu.trigger.current, '--radix-dropdown-menu', { side, align, sideOffset, alignOffset, avoidCollisions, collisionPadding })
      }
    },
    // Before a dialog around the menu hears of the key, and closes too.
    key(event) {
      if (event.key !== 'Escape' || event.defaultPrevented || isBelow()) return
      onEscapeKeyDown?.(event)
      if (event.defaultPrevented) return
      event.preventDefault()
      menu.setOpen(false)
    },
    press(event) {
      const path = event.composedPath()
      if (path.includes(own.current!) || isBelow()) return
      if (menu.modal) swallow(event)
      else if (path.includes(menu.trigger.current!)) return
      const detail = { originalEvent: event }
      if (tell(path[0]!, 'menu.pointerDownOutside', detail, onPointerDownOutside, onInteractOutside)) menu.setOpen(false)
    },
    close: () => menu.setOpen(false),
  }

  useLayoutEffect(() => {
    const content = own.current
    const trigger = menu.trigger.current
    if (!content) return
    if (!menu.open) {
      menu.start.current = undefined
      const mayGoBack = tell(content, 'menu.closeAutoFocus', undefined, onCloseAutoFocus)
      const focused = focusedBeside(content)
      // Not when somebody is already somewhere else.
      if (mayGoBack && (!focused || focused === document.body || content.contains(focused))) trigger?.focus()
      return afterClosing(content, gone)
    }
    show(content)
    // The button can have an id of its own.
    if (trigger && !props['aria-labelledby']) content.setAttribute('aria-labelledby', trigger.id)
    const start = menu.start.current ?? (focusedBeside(content)?.matches(':focus-visible') ? 'first' : 'menu')
    const items = itemsOf(content)
    const first = start === 'first' ? items[0] : start === 'last' ? items.at(-1) : undefined
    ;(first ?? content).focus({ preventScroll: true })

    const over = new AbortController()
    const options = { capture: true, signal: over.signal }
    window.addEventListener('keydown', (event) => now.current.key(event), options)
    window.addEventListener('pointerdown', (event) => now.current.press(event), options)
    // A press in a frame.
    window.addEventListener('blur', (event) => { if (event.target === window) now.current.close() }, options)
    if (trigger) follow(content, trigger, () => now.current.place(), over.signal)
    return () => over.abort()
  }, [menu.open])
  useLayoutEffect(() => { if (menu.open) now.current.place() })

  function leaveItem(content: HTMLElement) {
    if (focusedBeside(content)?.matches(ITEM)) content.focus({ preventScroll: true })
  }

  return (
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
      ref={own}
      // Not "auto": the browser would close a menu that opened at the press again when the button is let go, a press outside would also reach
      // what lies there, and a dialog around it would hear of Escape first.
      popover="manual"
      style={{ outline: 'none', ...style }}
      className={cn(
        'z-50 min-w-32 rounded-md border border-border bg-surface p-1 text-fg shadow-[var(--openprim-shadow-md)]',
        'ui:w-max ui:max-w-[var(--radix-dropdown-menu-content-available-width)] ui:max-h-[var(--radix-dropdown-menu-content-available-height)] ui:overflow-auto ui:text-start ui:font-normal ui:tracking-normal ui:whitespace-normal ui:normal-case',
        className,
      )}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        const content = event.currentTarget
        const target = event.target as HTMLElement
        const { key } = event
        if (event.defaultPrevented || !content.contains(target)) return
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
        const at = items.indexOf(target)
        const last = items.length - 1
        const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? last : at - 1, Home: 0, PageUp: 0, End: last, PageDown: last }[key]
        if (next !== undefined) {
          event.preventDefault()
          return items[loop ? (next + items.length) % items.length : next]?.focus()
        }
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
        pressed.current = (event.target as Element).closest(ITEM)
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event)
        // Pressed at the button or at another item, and let go here. An item that was pressed itself gets a click from the browser.
        const item = (event.target as Element).closest<HTMLElement>(ITEM)
        if (!event.defaultPrevented && item !== pressed.current) item?.click()
        pressed.current = null
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event)
        if (event.defaultPrevented || event.pointerType !== 'mouse' || !menu.open) return
        const item = (event.target as Element).closest<HTMLElement>(ITEM)
        if (!item || item.hasAttribute('data-disabled')) leaveItem(event.currentTarget)
        else if (item !== focusedBeside(item)) item.focus({ preventScroll: true })
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        if (event.pointerType === 'mouse' && menu.open) leaveItem(event.currentTarget)
      }}
      // An attribute and not a state: nothing is drawn again when the pointer goes over the items.
      onFocus={(event) => {
        onFocus?.(event)
        if (event.target.matches(ITEM)) event.target.setAttribute('data-highlighted', '')
      }}
      onBlur={(event) => {
        onBlur?.(event)
        event.target.removeAttribute('data-highlighted')
        const to = event.relatedTarget
        if (!to || !menu.open || event.currentTarget.contains(to) || to === menu.trigger.current || isBelow(to)) return
        const stay = !tell(to, 'menu.focusOutside', { originalEvent: event.nativeEvent ?? event }, onFocusOutside, onInteractOutside)
        if (!menu.modal && !stay) menu.setOpen(false)
      }}
    />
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
      tabIndex={-1}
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
      'flex min-h-[var(--openprim-touch-min)] cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm text-[var(--openprim-accent-11)] outline-none focus:bg-[var(--openprim-accent-4)] active:bg-[var(--openprim-accent-5)] data-[disabled]:opacity-[var(--openprim-opacity-disabled)]',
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
        'relative flex min-h-[var(--openprim-touch-min)] cursor-default select-none items-center rounded-sm py-1.5 ps-8 pe-2 text-sm text-[var(--openprim-accent-11)] outline-none focus:bg-[var(--openprim-accent-4)] active:bg-[var(--openprim-accent-5)] data-[disabled]:opacity-[var(--openprim-opacity-disabled)]',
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
