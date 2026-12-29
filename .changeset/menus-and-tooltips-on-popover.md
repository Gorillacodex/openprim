---
"@openprim/ui-primitives": minor
---

`DropdownMenu` and `Tooltip` use the browser's own popover instead of Radix. They work on Preact 11, too, where a menu opened by key had no focus at its first item, and a tooltip did not come back for the pointer after the keyboard. A page with both loads 7 kB for them instead of 33 kB, and a list with 200 rows of them draws more than twice as fast.

Names, props, refs, classes, `data-state`, `data-side`, `data-highlighted` and the CSS variables `--radix-dropdown-menu-…` and `--radix-tooltip-…` stay, except for these props of `DropdownMenuContent`. TypeScript marks them, so this is a breaking change if you pass one:

| Before | After |
|---|---|
| `collisionBoundary`, `sticky`, `hideWhenDetached`, `updatePositionStrategy` | gone. The menu stays inside the window and goes along with its button. `avoidCollisions` and `collisionPadding` stay |
| `arrowPadding`, `forceMount` | gone. They did nothing: there is no arrow, and a closed menu was never on the page |
| `[data-radix-popper-content-wrapper]` and other `data-radix-…` attributes in your CSS or tests | `[role="menu"]`, `[role="tooltip"]` |

**What you may have to look at**

- The menu and the tooltip are in the page right after their button, not at the end of `<body>`. They still lie above everything, and nothing cuts them off. A rule such as `.toolbar > :last-child` can now meet them, and a `Tooltip` or a menu in a `<p>` is a `<div>` in a `<p>` while it is open. Text styles such as uppercase do not reach them.
- A press in a menu now also counts for a `<form>`, a `<label>` or a link around it. With `<DropdownMenuItem asChild><button>` inside a form, give the button `type="button"`.
- A `Select` inside a menu opens its list under the menu. Put it beside the menu, or use `DropdownMenuRadioItem`.
- While a menu is open, the page behind it can scroll, and the menu goes along. A press outside still only closes the menu, unless you set `modal={false}`. The rest of the page is no longer `aria-hidden` meanwhile.
- Tab closes a menu and goes on, and arrow up at the button opens it at the last item, as the WAI-ARIA pattern for a menu button has it.
- A finger opens a menu when it lets go, so that scrolling a list opens none.
- Typing finds checked items by their text, and a text field in a menu keeps its keys. A menu that is taller than the window scrolls.
- A tooltip closes 150 ms after the pointer has left, so that somebody can reach it. It stays when the page scrolls, there is only one at a time, and its text is in the page once instead of twice.
- Browsers before Safari 17, Chrome 114 and Firefox 125 have no popover. There, a box that cuts off its content can cut off a menu, too.
