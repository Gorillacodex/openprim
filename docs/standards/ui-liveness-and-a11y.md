# UI/UX Kit Standard — `@platform-modules/ui-*` (Liveness, A11y, Polish)

> **Amendments:** 2026-09-19 — engine-specific mechanics are capability-local; supersedes universal Radix assumptions while preserving the same liveness/a11y floors. 2026-07-07 — API-shape ownership ceded to `ui-api-conventions.md` (§3 ref-forwarding conflict resolved in its favor); memory-slug link inlined; build-state snapshots removed (state lives in registry/run-plans). Every future rule change carries a date + what it supersedes.

**Scope:** the `@platform-modules/ui-*` family — `ui-tokens` (token contract), `ui-primitives` (headless components), `-react`/framework siblings. Headless L0–L3 cores carry no UI surface → exempt. Templates/distros consume this, never redefine it.

**One rule above all:** default appearance MUST be *opinionated-but-token-driven*. Every shadow, hover, motion, focus ring resolves to a token in `ui-tokens`. **NEVER** a raw color/length/shadow literal in a primitive. Empty-by-default is a defect — the `ui-*` family ships batteries-included primitives over a swappable token contract, never bare unstyled shells. Literals break dark mode, swap-survival, and token-purity.



---

## 1. State matrix — REQUIRED on every interactive primitive

Every interactive primitive (Button, Input, Checkbox, Select, Tab, MenuItem, …) MUST wire the full state set below, each reading a semantic token. Missing a state = seam defect, same weight as a missing type.

| State | Trigger | Floor? |
|---|---|---|
| rest | default | — |
| hover | `:hover` | — |
| active / pressed | `:active`, `aria-pressed` | — |
| **focus-visible** | `:focus-visible` | **a11y floor** |
| disabled | `:disabled`, `aria-disabled` | — |
| selected / checked | `aria-selected`, `data-state=checked` | — |
| **invalid / error** | `aria-invalid` | form floor |
| loading / busy | `aria-busy`, `data-loading` | — |
| expanded / open | selected-engine state hook (`data-state=open\|closed` in `/radix`; engine equivalent in other leaves) | — |
| current | `aria-current` | nav floor |
| indeterminate | checkbox `:indeterminate` | — |
| read-only | `:read-only` | — |

**State color comes from SCALE STEPS, not an overlay.** hover/active/selected backgrounds resolve to steps of the 12-step ramp (§2): rest=step3, hover=step4, active=step5, etc. ONE source of truth, correct per theme.

Use the CORRECT step per variant (platform token-step semantics — §2): **solid/filled** controls use steps **9→10→11** (9=rest, 10=hover, 11=active); **subtle/secondary** controls use **3→4→5**; **ghost/outline/link** controls use the **alpha ramp** `a3→a4→a5` (translucent tint over unknown surface).

```css
/* SOLID button — steps 9/10/11 (NOT 3-5; those are subtle bg) */
.btn-solid         { background: var(--accent-9); color: var(--accent-contrast) }
.btn-solid:hover   { background: var(--accent-10) }
.btn-solid:active  { background: var(--accent-11) }

/* SUBTLE button — component-bg steps 3/4/5 */
.btn-subtle        { background: var(--accent-3) }
.btn-subtle:hover  { background: var(--accent-4) }

/* GHOST button — ALPHA ramp (tint over any surface) */
.btn-ghost:hover   { background: var(--accent-a3) }
.btn-ghost:active  { background: var(--accent-a4) }

/* DO NOT: solid button on steps 3-5 — washed-out, those are subtle bg */
/* DO NOT: translucent state-layer overlay (M3). REJECTED — two sources of
   truth for state color; ramp steps + alpha ramps own it. */
/* DO NOT: .btn:hover { background: #2f4fc7 } — per-component literal */
```

---

## 2. FOUNDATIONAL — Token tiering (lock before inventory)

Adopt a **3-tier token model**. Retrofitting tiers across a built inventory is the most expensive mistake here.

1. **Primitive ramps** — 12-step perceptual color scales per hue, light + dark. Each step has a fixed job: 1–2 app/subtle bg · 3–5 component bg (rest/hover/active) · 6–8 borders · 9–10 solid fill · 11–12 text. A single accent *value* CANNOT express these 6+ roles — the ramp is why state color (§1), borders, and solids stay coherent.
   - **Generation method — pick ONE, NEVER hand-pick 12 colors:** adopt **Radix Colors' published scales** wholesale (fastest, audited), OR generate **OKLCH-based** ramps (perceptually uniform, P3/wide-gamut aware — ties to the device-agnostic mandate). Hand-authored ramps are the failure mode.
   - **Ship ALPHA ramps too** (`--accent-a1..a12`), not only solids. Solid steps only work over a *known* surface; ghost/outline/link controls tint over **whatever they sit on** → MUST use the alpha ramp (§1 ghost example). Missing alpha = no valid hover token for translucent variants.
   - **Each accent ships `--accent-contrast`** — the guaranteed-readable text color on top of the solid step-9/10 fill (§1 solid example).
2. **Semantic tokens** — your existing 18 slots (fg/bg/surface/border/accent/intent…) MAP onto ramp steps. Components reference ONLY this tier, never raw ramp steps directly (one indirection = retheme by remapping).
3. **Component tokens** (optional, earn it) — per-component overrides only when a component needs a knob the semantic tier lacks. Do NOT create speculatively.

**The token contract MUST include these scales:** elevation `--shadow-sm|md|lg` (theme-aware — dark elevation = lighter surface TINT, never a drop shadow); motion `--duration-fast|base|slow` + `--ease-standard|in|out`; focus ring `--ring`/`--ring-width`/`--ring-offset` (≥3:1 vs adjacent, separate from accent); opacity `--opacity-disabled` + scrim; sizing control-height scale + icon-size + `--touch-min: 44px`; z-index `--z-dropdown|sticky|overlay|modal|popover|toast|tooltip` (fallback only — §6.1); typography `--leading-*`/`--tracking-*`/`--font-sans|serif|mono`/`--underline-offset`; border-width `--border-width-thin|base|thick`; `--measure: ~65ch`; fluid type via `clamp()`.

---

## 3. FOUNDATIONAL — Component API + composition conventions

Decide ONCE or every component drifts.

**API-shape OWNER = `docs/standards/ui-api-conventions.md`** (the four API families + per-family rules). This section carries only the liveness-critical subset; on a component-API-shape conflict, ui-api-conventions wins (liveness/a11y/token/RSC rules stay owned HERE).

- **Render-as / polymorphism is engine-local.** `/radix` uses `asChild` / Radix Slot; another engine keeps its native composition mechanism. NEVER add compatibility wrapper DOM only to imitate a different engine.
- **Controlled AND uncontrolled** — every stateful primitive supports both (`value`/`defaultValue`).
- **Compound components** — `Card.Header`, `Select.Item` namespacing for composable parts.
- **`cn` / tailwind-merge** — consumer `className` always merges + wins over defaults.
- **Ref forwarding** — every **leaf primitive and compound wrapper** forwards `ref` to its root DOM node; opinionated composites MAY omit it (`ui-api-conventions` §2.3).
- **SSR-safe IDs via `useId`** — every `aria-describedby`/`aria-labelledby`/label↔control association uses React `useId`, NEVER a module-level counter or random. A raw counter/random diverges server↔island → hydration mismatch AND broken a11y wiring at once.
- **Consistent prop naming** across the family (`onValueChange`, `disabled`, `size`, `tone`).

---

## 4. FOUNDATIONAL — Island / RSC boundary policy

Load-bearing for THIS stack (Astro + React islands) — generic kits hand-wave it; you cannot. See `astro` skill.

- Mark which primitives are `"use client"` / interactive islands vs static.
- Define hydration directive per primitive class (`client:load|idle|visible`).
- **No-flash theme**: inline script sets theme class/attr BEFORE first paint (prevents FOUC on dark mode).
- Provider context (theme, i18n) MUST cross island boundaries explicitly.

---

## 5. FOUNDATIONAL — Theme-switch mechanics

- Theme selection via `data-theme` attribute (NOT a class soup), SSR-safe.
- Multi-palette + dark mandatory; **a dark palette is part of the contract, not a follow-up**.
- **Set the CSS `color-scheme` property** per theme (`light`/`dark`). Without it native UI — scrollbars, form controls, spellcheck underlines — stays light and pokes through a dark theme.
- One-knob brand tuning — radius personality + accent hue adjustable without touching components.

---

## 6. Bug-prevention by token + convention

Whole bug-classes that correct structure prevents. Each = a rule, not a hope.

### 6.1 Stacking ("modal behind header")
**Render overlays into the browser TOP LAYER** — native `<dialog>` / Popover API, or portal to document root. Top layer escapes every stacking context → modal cannot render behind a header. Primary fix; z-index tokens are fallback for non-top-layer cases (sticky header, fixed toolbar). DO NOT solve layering with bigger z-index numbers.

### 6.2 Contrast / unreadable text
**Pair every surface token with its mandated foreground** (`surface`/`surface-fg`, `accent`/`accent-fg`). NEVER expose a lone `bg` without its readable `fg`. AA + ink-floor gate enforces at build.

### 6.3 Overflow / long content
**Bake `min-width: 0` into flex/grid layout primitives** — default `min-width:auto` lets long strings blow out layout. Cap text at `--measure`; provide line-clamp.

### 6.4 Layout shift (CLS)
aspect-ratio tokens on media · `scrollbar-gutter: stable` default · font tokens with `font-display: swap` + `size-adjust` (fallback occupies web-font space) · skeletons sized to real dims.

### 6.5 Animation jank
**Default transitions animate ONLY `transform` + `opacity`** (compositor props). Animating `width`/`height`/`top`/`margin` → per-frame layout → stutter. Layout-prop animation is opt-in exception.

### 6.6 Nested-radius mismatch
Inner radius = outer radius − gap. Helper computes from radius + spacing tokens.

### 6.7 Text expansion (i18n)
Layouts + buttons MUST flex, never truncate — German/Finnish run ~30–35% longer than English. No fixed-width text containers. Ties to logical-properties RTL (§9).

### 6.8 Hydration mismatch (server↔island divergence)
The #1 Astro-islands bug: server-rendered HTML ≠ first island render → React discards + re-renders, flashes, breaks a11y wiring. Causes: random/counter IDs (use `useId`, §3) · theme/locale read at render instead of from a pre-paint attribute (§4 no-flash, §5 `data-theme`) · `Date.now()`/locale-dependent formatting differing between environments (delegate to `i18n`, §9). Make every island render a **pure function of server-provided props + DOM attributes**, never of ambient client state.

---

## 7. A11y conformance — FLOOR, not optional

**Target: WCAG 2.2 Level AA** (+ EN 301 549 / Section 508 reference it). Enterprise procurement floor; deliverable = a **VPAT/ACR**. DO NOT chase AAA blanket (7:1 everywhere) — not the requirement, often impractical.

**New-in-2.2 criteria teams MISS (name + test these explicitly):** focus appearance 2.4.11 · dragging alternatives 2.5.7 · target size 2.5.8 (44px clears it) · consistent help 3.2.6 · redundant entry 3.3.7 · accessible authentication 3.3.8.

**Media affordances — MUST respect, every component:** `prefers-reduced-motion` (every motion-token usage guarded) · `prefers-contrast` · `forced-colors` (Windows High Contrast — system color keywords, never bare `outline:none`, borders/focus survive forced palettes). Skipping these actively HARMS low-vision / motion-sensitive users.

**Per-primitive a11y requirements:** correct role + ARIA (the selected engine may provide much of it — VERIFY, don't assume) · full keyboard operability (Tab order, Enter/Space activate, Arrow nav for composites, Esc dismiss) · visible focus-visible ring · overlay focus management (trap in modal, restore on close) · programmatic name/label, inputs MUST have `<label>` · `aria-invalid` + `aria-describedby` error wiring · `aria-live` for async/toast · target ≥44×44 · identity/contact inputs expose `autocomplete` tokens (WCAG 2.2 AA 1.3.5 Identify Input Purpose).

**Conformance sweep — automated CANNOT certify alone (catches ~30–40%):**
1. Automated CI gate — `vitest-axe` per primitive (jsdom) + Playwright+axe on screens; build FAILS on violation (durable gate, not one-time scan).
2. Keyboard-only pass — every flow, no mouse.
3. Screen-reader pass — NVDA / VoiceOver / TalkBack on interactive primitives.
4. Media-query pass — reduced-motion, forced-colors, 200% zoom, prefers-contrast.
5. Contrast pass — AA + ink-floor over light + dark palettes.
Record as VPAT/ACR under `docs/`.

---

## 8. Forms subsystem (design contract now, build on demand)

- **`Field` composition primitive** — label + control + hint + error, all ARIA-wired (`aria-describedby`, `aria-invalid`), dirty/touched state.
- **Validation behind an ADAPTER SEAM — NEVER bundle a validator.** Forms take a typed `validate` adapter; adopter supplies the engine.
- **`autocomplete` token per field** (name/email/tel/address/one-time-code…) — WCAG 2.2 AA + browser autofill. Default sensible per field type, adopter-overridable.
- Accessible error announcement via live region.

---

## 9. Other subsystems (design contract now, build on demand)

- **Data table** — sort/filter/paginate, sticky header, column resize, row selection, **virtualization** for large sets, every async state. Hardest single component.
- **Layout primitives** — Stack / Cluster / Grid / Container / Divider / AspectRatio / ScrollArea, token-driven gap. Makes screen assembly complete vs ad-hoc divs.
- **Screen-state completeness** — every data view ships loading / empty / error / offline / partial, not just happy path. Most of the "real app" feel.
- **Motion depth** — enter/exit (selected-engine state attributes), stagger; prefer native **View Transitions API** (Astro-supported, reduced-motion-aware) over a motion lib.
- **RTL + logical properties** — `margin-inline` not `margin-left` everywhere → RTL free. Pairs with §6.7.
- **Density modes** — comfortable/compact token switch (enterprise tables need compact).
- **Iconography** — one tree-shakeable set (Lucide), `currentColor`, size tokens.
- **Microcopy as slots** — placeholder/helper/error/empty copy overridable, never hardcoded English (i18n).
- **Number/date/currency via the `i18n` module's formatters** — any component rendering them delegates to `@platform-modules/i18n`, NEVER raw `toLocaleString`/`Intl` inline (locale-correct + SSR-stable, §6.8).

---

## 10. Inventory tiering (build order = consumer demand, NOT this list)

Mark each component:
- **build-now** — required by a current consumer.
- **catalogued** — designed seam, build when a consumer pulls it.

NEVER build a catalogued component speculatively. The map is complete; the build is pulled.

---

## Done-check (before declaring a primitive done)
- [ ] full §1 state matrix wired, token-driven, state color from ramp steps (no overlay)
- [ ] references semantic tier only (no raw ramp steps, no literals)
- [ ] API conventions (§3): asChild, controlled+uncontrolled, ref-forward, cn-merge, `useId` for all a11y IDs
- [ ] focus-visible ring ≥3:1; keyboard-operable; overlay focus trap/restore
- [ ] role/ARIA/label correct; invalid wired to error text
- [ ] reduced-motion + forced-colors + prefers-contrast honored
- [ ] passes automated axe gate AND a manual SR pass
- [ ] island/hydration directive set (§4); no FOUC
