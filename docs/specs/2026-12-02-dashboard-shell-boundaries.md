# Dashboard shell layout

DashboardShell composes a header, one labeled navigation landmark, and one main landmark. The optional layout value `header-first` puts those landmarks in that document and visual order. The desktop header and navigation stay visible while the main region scrolls. The narrow layout uses normal page scrolling and places the navigation disclosure below the header. The default shell layout retains its existing slots, IDs, and placement.

The caller owns the collapsed state through `sidebarCollapsed` and `onSidebarToggle`. In the header-first layout the mobile disclosure control belongs to the header. It points at the navigation landmark and reflects its expanded state. Escape closes an open mobile disclosure and returns focus to that control. Escape has no disclosure effect when the control is hidden or the interaction already handled the key.

The skip link targets the focusable main region. An optional `navigationLabel` gives the single navigation landmark a caller-supplied accessible name, with Sidebar as the default. The shell only controls presentation and keyboard behavior. Branding, links, current-route state, and authorization belong to the caller.
