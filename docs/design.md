# Guardium Inventory design system

This app is part of the Guardium Security project. It inherits the tokens, type and brand pieces from `../guardium_security/design.md`, `app/globals.css` and `components/home/ui.tsx`. Some rules are adapted for an operational tool. Use what's here for every new screen.

## Tokens (`src/style.css`)

The token names match the website.

| Token | Value | Use |
|---|---|---|
| `night` / `ink` | `#0a0c10` | Sidebar, nav drawer, primary buttons, text (19.6:1 on white) |
| `paper` | `#f4f2ee` | App canvas, muted fills, table headers |
| `surface` / `line` | `#ffffff` / `#e5e7eb` | Cards, tables and panels |
| `muted` | `#4b5563` | Secondary text (6.8:1 on paper) |
| `guardium` | `#d1000b` | **Brand only**: logo, eyebrow labels, the `Mark` underline on public pages |
| `red-on-dark` / `eyebrow-on-dark` | `#ff4d55` / `#ff6b70` | Red on night: the active nav bar and eyebrows (6.0:1 and 7.1:1) |
| `maroon` | `#3a0006` | Photo gradients on sign-in and `/request` only |

## App-specific rules

**Primary is night, not red.** Each view has at most one filled night pill button, such as Approve, Record issue or Add item.
- Inside the app, red always means a problem: the Out and Declined badges, and errors.
- The only red button style is the outline used for Decline and Cancel remainder.

**Status badges** use a dot and a text label on a tinted pill, never colour alone. Tones:

| Tone | Statuses |
|---|---|
| amber | Pending, Low |
| blue | Approved |
| violet | Partly issued |
| green | Issued, In stock, Active |
| red | Declined, Out |
| indigo | Inspection |
| gray | Ended |

**Type:**
- **Archivo** (self-hosted, `@fontsource-variable/archivo`): page and panel titles, KPI numbers.
- **Mulish:** body text and tables. Its digits are tabular, so quantity columns align.
- **IBM Plex Mono:** SKUs, request ids (`R-7F3A`) and employee numbers.

**Public pages** (sign-in steps and `/request`) follow the website's hero pattern: an eyebrow, a one-line heading with the red `Mark` under the last word, and a real Guardium photo under a maroon gradient. `FitHeading` sizes the heading to fit its container at any width (capped at 48px on desktop and 30px on phones for sign-in, 52px and 28px for `/request`). Headings stay on one line.

**Touch:** any touch screen (`pointer: coarse`, which covers phones and tablets) gets tap targets of at least 44px through one rule in `style.css`. Mouse users keep the compact desktop density.

**Layout:**
- The night sidebar is shown at 1024px and wider; narrower screens use a top bar and a nav drawer.
- Detail views open in `Sheet`: an inset right-hand panel on desktop, full screen on phones.
- Tables collapse to two-line rows below 768px, and nothing ever scrolls sideways.

**Offline:** `public/sw.js` precaches the Latin font files, `/brand/*` and the icons. Count and Receive load on demand, and `precacheScreens()` in `vite.config.ts` lists them in `index.html` so the worker stores them when it installs. Any new screen that loads on demand must be added there, or it won't open offline. Don't add webfonts outside this setup.

## Building blocks (`src/components`)

| File | What it contains |
|---|---|
| `ui/brand.tsx` | GMark, Wordmark, Eyebrow, Mark, TextLink, LiveDot and FitHeading (ported from the website) |
| `ui/kit.tsx` | PageHeader, Panel, Count, EmptyState, SkeletonRows, Alert, KeyValue, Avatar, Stepper, Segmented, SearchInput, FilterSelect and SectionTabs |
| `ui/badge.tsx` | Badge and StatusBadge |
| `ui/sheet.tsx` | Sheet and SheetSection |
| `ui/public-layout.tsx` | SignInLayout, MarkedTitle, PublicField and CenteredStatus |
| `icons.tsx` | Inline lucide-style icons, with no extra dependency |
| `../ui.tsx` | `buttonClass(variant,size)` and the Button, Input, Field and Card wrappers. `className="secondary"` from the first version still works. |

## Not adopted from the website

Film grain, Ken Burns motion, outlined numerals, and the maroon section bands inside the app.

## Checks

- `npm run test:browser` runs three browser checks:
  - the onboarding and offline smoke test;
  - the request walkthrough at desktop and phone sizes, which also covers keyboard use and offline brand assets;
  - a device matrix from 320px to 1920px, covering sideways scrolling, navigation, panel fit, 44px touch targets and role-filtered navigation.
- `npm run preview:demo` serves the build with synthetic data (`/__demo?role=manager|issuer|approver|supervisor`).
