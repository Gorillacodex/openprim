---
"@openprim/ui-primitives": minor
---

`DropdownMenu` and `Tooltip` use the browser's own popover instead of Radix. They work on Preact 11, too, where a menu opened by key had no focus at its first item, and a tooltip did not come back for the pointer after the keyboard. A page with both loads 7.5 kB for them instead of 34 kB, and a list with 200 rows of them draws at least twice as fast.

Names, props, refs, classes, `data-state`, `data-side`, `data-align`, `data-highlighted` and the CSS variables `--radix-dropdown-menu-…` and `--radix-tooltip-…` stay. You have to change something only if your CSS or your tests look for `[data-radix-popper-content-wrapper]` or another `data-radix-…` attribute of a menu or a tooltip: look for `[role="menu"]` or `[role="tooltip"]` instead.

**What your users may notice**

- Tab closes a menu and goes on in the page, and arrow up at the button opens it at the last item, as the WAI-ARIA pattern for a menu button has it.
- A finger opens a menu when it lets go, so that scrolling a list opens none. A tap outside only closes the menu.
- A menu that is taller than the window scrolls. A text field in a menu keeps its keys, and typing finds checked items by their text.
- A menu and a tooltip lie above everything in the page, whatever its `z-index` is. In a browser without `popover` (before Safari 17 and Firefox 125), one inside a dialog that has a `transform` or clips its content may be cut off or misplaced.
- A tooltip closes 150 ms after the pointer has left, so that somebody can reach it. It goes along when the page scrolls, there is only one at a time, and a screen reader hears it once. It does not come when a menu closes after a press, nor when a script moves the focus to its button after a press, and the button keeps its own `aria-describedby`.
- With forced colors, the item with the focus has an outline.

`arrowPadding` and `forceMount` of `DropdownMenuContent` still do nothing, and are now marked as deprecated.
