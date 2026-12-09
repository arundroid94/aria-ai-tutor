# Design System

All tokens are CSS variables in `public/css/styles.css` §1.

## Direction
A dark, premium learning studio. Layered glass panels sit on a deep navy background with indigo and cyan accents, and a **light paper whiteboard** holds the maths so it stays readable. Polish comes from precise spacing and restrained motion, not decoration.

## Color
| Token | Value | Use |
|---|---|---|
| `--bg-0 / --bg-1 / --bg-2` | #070B17 / #0B1020 / #111827 | Page and depth |
| `--surface-2 / -3` | #1A2335 / #222D43 | Raised controls |
| `--accent` / `--accent-hi` | #6366F1 / #818CF8 | Primary actions, AI identity |
| `--cyan` | #22D3EE | Camera, live, listening |
| `--success` / `--warning` / `--danger` | #34D399 / #FBBF24 / #F87171 | Status |
| `--text / -2 / -3` | #F8FAFC / #94A3B8 / #64748B | Text hierarchy |
| `--paper`, `--ink`, `--ink-mistake`, `--ink-success` | #FBFCFE, #0F172A, #E2554F, #059669 | Whiteboard |

**Semantic mapping:** indigo = AI/teacher, cyan = camera/live input, green = verified/speaking, coral = mistake.

## Typography
- **Inter** for UI (13–14px body, 600 weight titles, −0.01em tracking).
- **Source Serif 4** for mathematics. Variables use `<var>` (italic).
- **Caveat** for handwritten teacher annotations on the board.
- **JetBrains Mono** for technical meta (resolution, versions).

## Space, radius, elevation
- 4px grid (`--s-1`…`--s-8`). Panel gutter is 16px.
- Radius: controls 8, cards 12–16, panels 20, pills full.
- Panels: gradient glass, 1px `--border`, inset top highlight, soft drop shadow. The floating dock uses `--shadow-float`.

## Components
Pill (status, with tones), Tag (`.tag--soon` = phase placeholder), Tile (icon chip), Icon button, Button (primary/ghost/sm/block), Select, Segmented control, Switch, Tabs, Toast, Drawer, Lightbox, Shutter.

## Motion
`--ease` is used for UI and `--ease-spring` for pops. Durations are 140, 260 and 420ms. The page uses entry rise animations, a capture flash and snap, avatar state animations (spin, ripple, equaliser), and staggered whiteboard write-in. `prefers-reduced-motion` disables all of them.

## Rules
- Each future phase placeholder gets a `.tag--soon` or a toast. Never fake live behaviour.
- New colours go in as tokens first. No raw hex in components except on whiteboard ink.
- Every interactive element needs a hover, active, focus-visible (`--ring`) and disabled state.
