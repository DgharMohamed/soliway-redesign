---
name: SOLIWAYS 2027
description: Deep night-cyber event & web-hackathon design system with glowing turquoise accents, electric blue/violet stops, and dual-dialect surfaces across marketing and operational web apps.
colors:
  primary: "#25A6AC"
  primary-hover: "#1E878C"
  primary-accessible: "#0E7C82"
  primary-accessible-hover: "#0B6B72"
  primary-light: "#E6F6F7"
  teal-ui: "#42D5CF"
  teal-ui-soft: "#65D7DD"
  teal-eyebrow: "#68D4D0"
  teal-ink: "#06222A"
  teal-border: "#24586A"
  secondary: "#456BB8"
  secondary-hover: "#365696"
  secondary-light: "#EEF2FA"
  secondary-soft: "#7EA4E8"
  accent: "#6554B8"
  accent-hover: "#52429C"
  accent-light: "#F1EFFB"
  accent-soft: "#A78BFA"
  canvas-deep: "#0B101C"
  canvas-hero: "#0B1323"
  canvas-app: "#0B1423"
  canvas-mid: "#0D182A"
  canvas-section: "#0D1424"
  canvas-edge: "#0A1423"
  dark: "#101828"
  dark-surface: "#162036"
  dark-card: "#1A2640"
  dark-border: "#22314E"
  app-line: "#20334A"
  app-input-bg: "#1B2D4A"
  app-input-border: "#3A5A86"
  app-input-disabled-bg: "#121E31"
  app-input-disabled-border: "#2A3F5C"
  surface-light: "#FFFFFF"
  surface-muted: "#F5F8FC"
  text-primary-light: "#F0F4FC"
  text-secondary-light: "#C7D2E2"
  text-body-light: "#D2D9E5"
  text-muted-light: "#A5B2C5"
  text-subtle-light: "#91A2B8"
  text-crumb-light: "#8195AF"
  border-light: "#E2E8F0"
  success: "#10B981"
  success-door: "#2FAE6E"
  success-ink: "#9FE8C0"
  warning: "#F59E0B"
  warning-amber: "#FFD98A"
  warning-border: "#E0B46C"
  warning-ink: "#3A2A00"
  danger: "#EF4444"
  danger-border: "#E06C6C"
  danger-text: "#FF9C9C"
  danger-surface-text: "#FFD7D7"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "clamp(2.375rem, 5vw, 4.5rem)"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "clamp(1.625rem, 3vw, 2.75rem)"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body-lead:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.65
  body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "0.12em"
  mono:
    fontFamily: "ui-monospace, Menlo, monospace"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.02em"
rounded:
  sm: "6px"
  md: "8px"
  input-app: "10px"
  cta-nav: "11px"
  lg: "12px"
  xl: "16px"
  panel: "21px"
  2xl: "24px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"
  section: "80px"
  section-lg: "112px"
components:
  button-primary:
    backgroundColor: "{colors.primary-accessible}"
    textColor: "{colors.surface-light}"
    rounded: "{rounded.lg}"
    padding: "16px 32px"
  button-primary-hover:
    backgroundColor: "{colors.primary-accessible-hover}"
  button-primary-pill:
    backgroundColor: "{colors.teal-ui}"
    textColor: "{colors.teal-ink}"
    rounded: "{rounded.full}"
    padding: "14px 28px"
  button-secondary:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.dark}"
    rounded: "{rounded.lg}"
    padding: "16px 32px"
  button-dark:
    backgroundColor: "{colors.dark}"
    textColor: "{colors.surface-light}"
    rounded: "{rounded.lg}"
    padding: "14px 24px"
  badge-date:
    backgroundColor: "{colors.dark-surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
  input-app:
    backgroundColor: "{colors.app-input-bg}"
    textColor: "{colors.text-primary-light}"
    rounded: "{rounded.input-app}"
    padding: "12px 14px"
  input-dark:
    backgroundColor: "{colors.dark}"
    textColor: "{colors.surface-light}"
    rounded: "{rounded.lg}"
    padding: "12px 16px"
  card-dark:
    backgroundColor: "{colors.dark-surface}"
    textColor: "{colors.text-primary-light}"
    rounded: "{rounded.2xl}"
    padding: "24px"
  panel-app:
    backgroundColor: "{colors.canvas-app}"
    textColor: "{colors.text-primary-light}"
    rounded: "{rounded.panel}"
    padding: "32px"
---

# Design System: SOLIWAYS 2027

## Overview

**Creative North Star: "The Night-Cyber Tech Campus"**

SOLIWAYS 2027 uses a dark, futuristic navy-and-slate canvas punctuated by luminous turquoise accents, electric digital blue, and violet innovation highlights. Built for students, developers, engineers, and digital innovators in Tangier, Morocco, the interface balances high-energy event persuasion on the bilingual landing pages with crisp, high-contrast utility across registration, editorial subpages, admin management, and door check-in.

The repository currently ships **three closely aligned dialects** of this same visual world:
1. **Tailwind Marketing & UI Kit** (`frontend/tailwind.config.js`, `frontend/ui-kit/charte-graphique/charte.md`, `frontend/ui-kit/`): the canonical brand tokens (`#25A6AC`, `#456BB8`, `#6554B8`, `#101828`, `#162036`, `#1A2640`, `#22314E`), glow shadows, and atomic components (4 atoms, 7 molecules, 10 organisms, 1 layout).
2. **Shipped Landing Overrides** (`frontend/index.html`, `frontend/en.html`, `frontend/404.html`, `frontend/assets/css/input.css`): introduces deeper navy page grounds (`#0B1323`, `#0D1424`), an accessible darker teal CTA (`#0E7C82` / `#0B6B72`) for white-text contrast, and the fixed glass `.soli-topbar` navigation (`70px` tall, `1200px` desktop breakpoint).
3. **Inline CSS App & Subpage System ("Direction C")** (`frontend/inscription.html`, `frontend/en/registration.html`, `frontend/admin.html`, `frontend/checkin.html`, and FR/EN editorial subpages): uses `:root` custom properties (`--teal: #42D5CF`, `--line: #20334A`, `--white: #F0F4FC`, `--input-bg: #1B2D4A`, `--input-line: #3A5A86`), pill CTAs with dark ink (`#06222A`), `10px` input radii, `21px` panels, sticky progress rails, and dedicated door-scanner/status tones.

**Key Characteristics:**
- Deep navy-slate dark mode as the default visual surface across every shipped page (`color-scheme: dark`).
- Turquoise as the primary interactive signal, shifting to deeper teal (`#0E7C82`) behind white text and brighter cyan-teal (`#42D5CF`) behind dark ink (`#06222A`) or as text/border highlights.
- Inter for high-impact geometric headings; Manrope for calm, legible UI and editorial prose; monospace for booking references and component labels.
- Layered glassmorphism (`backdrop-blur`), soft neon glow shadows on primary CTAs, and crisp 1px slate/blue borders defining surface boundaries.
- Built-in `prefers-reduced-motion: reduce` support across both Tailwind (`input.css`) and inline subpage/app stylesheets.

## Colors

The palette pairs deep midnight-blue grounds with luminous turquoise as the single dominant accent, supported by digital blue, innovation violet, and high-visibility semantic status tones.

### Primary
- **Turquoise Brand** (`#25A6AC`, hover `#1E878C`, light `#E6F6F7`): Canonical brand token in Tailwind and `charte.md`; used for active nav indicators, countdown days, glowing dots, borders, IconBoxes, and gradient starts.
- **Accessible CTA Teal** (`#0E7C82`, hover `#0B6B72`): Shipped on `index.html`, `en.html`, and `404.html` for filled white-text buttons, skip links, and scroll-to-top actions to exceed WCAG contrast where `#25A6AC` with white sits at 3.5:1.
- **Luminous UI Teal** (`#42D5CF`, soft `#65D7DD`, eyebrow `#68D4D0`, dark ink `#06222A`): Primary accent CSS variable (`--teal`) on registration, editorial subpages, admin, and check-in apps; paired with `#06222A` text on filled pill buttons and with `#24586A` border on tinted callouts/chips.

### Secondary
- **Digital Blue** (`#456BB8`, hover `#365696`, light `#EEF2FA`, soft text `#7EA4E8`): Supporting track badges, IconBoxes, hero gradient mid-stop, and stat highlights (using `#7EA4E8` on dark surfaces for contrast).

### Tertiary
- **Innovation Violet** (`#6554B8`, hover `#52429C`, light `#F1EFFB`, soft text `#A78BFA`): Cyber gradient end-stop, AI/innovation track badges, IconBoxes, and hackathon stat highlights (using `#A78BFA` on dark surfaces for contrast).

### Neutral
- **Night Navy Grounds** (`#0B101C`, `#0B1323`, `#0B1423`, `#0D182A`, `#0D1424`, `#0A1423`): Layered background canvases across `ui-kit` previews, landing pages, alternating sections, and radial/linear app gradients.
- **Brand Dark Surfaces** (`#101828`, surface `#162036`, card `#1A2640`, border `#22314E`): Elevated card, countdown, header, and input surfaces in Tailwind/UI Kit.
- **App Form & Line Surfaces** (`--line: #20334A`, input `#1B2D4A`, input border `#3A5A86`, disabled `#121E31` / `#2A3F5C`): Subpage and operational app structural tokens with translucent card fill `rgba(10, 20, 36, 0.7)`.
- **Light Mode / Contrast Surfaces** (`#FFFFFF`, muted `#F5F8FC`, border `#E2E8F0`): Secondary white buttons and light-section tokens defined in `charte.md`.
- **Dark-Surface Text Ramp** (`#F0F4FC` primary, `#D2D9E5` body lists, `#C7D2E2` nav/facts, `#A5B2C5` lead/prose, `#91A2B8` muted, `#8195AF` breadcrumbs/footer).

### Semantic Colors
- **Success / Welcome** (`#10B981` brand, `#2FAE6E` door border, `#9FE8C0` text on `rgba(29, 122, 79, 0.22–0.3)`): Confirmed registrations, free-access badges, and valid check-in results.
- **Warning / Already Entered / Test** (`#F59E0B` brand, `#FFD98A` amber text, `#E0B46C` border/badge, `#3A2A00` ink): Rehearsal mode chips, test-record banners, countdown urgency, and duplicate-entry notices.
- **Danger / Error / Cancelled** (`#EF4444` brand, `#E06C6C` border, `#FF9C9C` text, `#FFD7D7` error-summary text): Form validation errors, cancel buttons, cancelled registrations, and wrong-day/invalid scans.

### Named Rules
**The Contrast-Matched Teal Rule.** Never put white text on raw `#25A6AC` for small button labels; use `#0E7C82` with white text on landing pages, or `#42D5CF` with deep teal-black ink (`#06222A`) on app/registration pills.
**The Luminous-on-Dark Rule.** When rendering secondary blue or violet as text on dark navy surfaces, step up from `#456BB8` / `#6554B8` to `#7EA4E8` / `#A78BFA` so text stays readable.

## Typography

**Display & Heading Font:** `Inter` (`system-ui, sans-serif` fallback), weights `400;500;600;700;800;900` (`font-heading`).
**Body & UI Font:** `Manrope` (`system-ui, sans-serif` fallback), weights `400;500;600;700` (`font-sans`).
**Mono Font:** `ui-monospace, Menlo, monospace` (booking reference chips `.ref-chip` and UI kit metadata labels).

**Character:** Geometric, tightly tracked Inter headings paired with neutral, approachable Manrope prose give the site a crisp engineering feel without sacrificing editorial readability. Both fonts load asynchronously from Google Fonts with `preload` and `<noscript>` fallbacks.

### Hierarchy
- **Display / Hero H1** (`800`–`900`, `clamp(2.375rem, 5vw, 4.5rem)`, line-height `1.02`–`1.1`, tracking `-0.05em` to `-0.025em`): Landing hero title and subpage H1s.
- **Headline / Section H2** (`700`–`800`, `clamp(1.625rem, 3vw, 2.75rem)`, line-height `1.2`, tracking `-0.04em` to `-0.025em`): Section titles and panel headers.
- **Title / Subhead H3** (`600`–`700`, `1.25rem`–`1.5rem`, line-height `1.3`): Card headings, theme titles, and modal titles.
- **Body Lead** (`400`–`500`, `1.0rem`–`1.25rem`, line-height `1.65`–`1.75`): Intro paragraphs capped around `max-w-2xl` / `760px`.
- **Body Base** (`400`, `0.9375rem`–`1rem`, line-height `1.6`–`1.75`): Standard copy, FAQ answers, and agenda descriptions.
- **Label / Eyebrow / Badge** (`600`–`800`, `0.6875rem`–`0.875rem`, tracking `0.08em`–`0.25em`, uppercase): Dates, pills, table headers, and section eyebrows.
- **Tabular Figures** (`tabular-nums`): Live countdown timer digits (`days`, `hours`, `minutes`, `seconds`).

### Named Rules
**The Tight-Display Rule.** Headings at `H1` and `H2` use negative letter-spacing (`-0.025em` to `-0.05em`) and tight line-height (`1.02`–`1.2`), while uppercase micro-labels invert to wide tracking (`0.08em`–`0.25em`).
**The Tabular-Countdown Rule.** Any live-updating numeric readout (countdowns, KPI counters, table metrics) must maintain consistent glyph width via `tabular-nums`.

## Layout

- **Base spacing unit:** `4px` Tailwind grid (`p-2`, `p-4`, `p-6`, `p-8`, `p-12`, `p-16`, `p-20`, `p-24`).
- **Max container widths:**
  - Navigation bar (`.soli-topbar-inner`): `1240px`, horizontal padding `1.25rem` (`1.5rem` at `>= 1200px`).
  - Marketing landing sections: `max-w-7xl` (`1280px`) with `px-6 sm:px-12`, vertical rhythm `py-20 sm:py-28` (`80px`–`112px`).
  - Editorial & registration subpages (`.wrap`): `min(1160px, calc(100% - 64px))`, dropping to `min(100% - 36px, 600px)` at `<= 760px`.
  - Admin console: `min(1080px, calc(100% - 32px))`.
  - Door check-in console: `min(760px, calc(100% - 32px))` (mobile-first single column).
- **Signature Grids:**
  - Countdown: `4` equal columns with vertical hairline dividers (`border-l border-dark-border/60`).
  - Impact stats banner: `2x2` on mobile expanding to `4` columns at `xl` (`1280px`).
  - Registration workspace: `178px` sticky progress rail + `minmax(0, 1fr)` form column.
  - Admin dashboard KPI cards: `repeat(auto-fit, minmax(180px, 1fr))`; responsive tables convert to stacked `data-label` cards below `720px`.
- **Navigation breakpoint:** Mobile slide-down drawer below `1200px`; inline horizontal nav bar at `min-width: 1200px`.

## Elevation & Depth

Depth is conveyed through a hybrid of **translucent glass layering**, **subtle 1px border contrast**, and **targeted neon glow shadows** on dark navy grounds. Surfaces stay calm at rest and emit glow or lift slightly (`translateY(-1px)`) on interaction.

### Shadow Vocabulary
- **Primary Glow** (`0 0 25px -5px rgba(37, 166, 172, 0.45)`): Filled primary CTAs, glowing IconBoxes, and scroll-to-top FAB.
- **Nav Registration Glow** (`0 0 20px -8px rgba(37, 166, 172, 0.65)`): Compact top-bar CTA button.
- **Accent Glow** (`0 0 25px -5px rgba(101, 84, 184, 0.45)`): Innovation/hackathon accent highlights.
- **Card Dark** (`0 20px 40px -15px rgba(0, 0, 0, 0.6)`): Hero countdown box, modals, and elevated dark panels.
- **Card Light** (`0 15px 35px -10px rgba(16, 24, 40, 0.08)`): Reserved for light-surface cards in `tailwind.config.js`.
- **Focus Ring (App)** (`0 0 0 3px rgba(66, 213, 207, 0.25)`): Form inputs, selects, and textareas on focus.

### Named Rules
**The Glow-for-Action Rule.** Colored neon shadows (`shadow-glow-primary`, `shadow-glow-accent`) are reserved for primary CTAs, active focal badges, and hero icon boxes—never on body containers or dense data tables.

## Shapes

The system favors soft, modern rounded geometry calibrated by component scale:
- **Large structural containers** (countdown wrapper, hero stats bar, modals): `24px` (`rounded-3xl`) or `21px` (`.panel`, `.day` on subpages).
- **Standard cards, IconBoxes, fieldsets**: `16px` (`rounded-2xl`).
- **Buttons (marketing) & fact chips**: `12px` (`rounded-xl`); navbar toggle/CTA uses `11px`.
- **Form inputs (app dialect)**: `10px` with `1.5px` stroke.
- **Badges, chips, language pills, app CTA buttons, toggles**: `9999px` (`rounded-full` / `999px`).
- **Scanner corner brackets (`checkin.html`)**: `4px solid var(--teal)` L-corners with `10px` outer corner radius and an animated sweeping laser scan line (`scan-sweep 2.4s ease-in-out infinite`).

## Components

### Buttons
- **Primary (Marketing):** Rounded rectangle (`12px`), `#0E7C82` fill (hover `#0B6B72`), `#FFFFFF` bold `Inter` text, `16px 32px` padding, `shadow-glow-primary`, trailing arrow translating `+4px` on hover, `active:scale-[0.98]`.
- **Primary (App Pill):** Full pill (`999px`), `#42D5CF` fill, `#06222A` extrabold text, `14px 28px` padding (`18px` full-width `.btn-big` on check-in).
- **Secondary (White):** Rounded rectangle (`12px`), `#FFFFFF` fill (hover `slate-100`), `#101828` text, subtle `shadow-sm`.
- **Dark / Ghost:** `#101828` with `1px solid #22314E` (marketing) or transparent with `1px solid #20334A` (app).
- **Danger (Cancel):** Transparent fill, `1px solid #E06C6C`, `#FF9C9C` text, pill radius.
- **Disabled:** Muted slate fill (`bg-slate-800/40`), `text-slate-500`, `cursor-not-allowed` (or `opacity: 0.6; cursor: wait` during async submit).

### Badges & Chips
- **Date & Venue Pill:** Full pill, `bg-dark-surface/90`, `border-dark-border`, animated `primary` ping/pulse dot + uppercase bold text.
- **Track / Status Chips:** Full pill, translucent tinted fill (`10%–18%` opacity) with matching `25%–30%` border (`secondary`, `accent`, `emerald`, `amber`, `rose`).
- **Booking Reference Chip (`.ref-chip`):** `ui-monospace`, `8px` radius, `#0D182A` surface with `1px solid #20334A` (or `rgba(66,213,207,0.15)` on check-in).
- **Interactive Filter Pills (`.pill`):** Minimum `44px` tap target, pill radius, `border-color: var(--teal)` and `rgba(66, 213, 207, 0.15)` fill when `aria-pressed="true"` or `.is-active`.

### Cards & Containers
- **Tailwind Feature / Theme / Pillar Card:** `16px` radius, `#162036` / `#1A2640` background, `1px solid #22314E`, `shadow-card-dark`, hover glow border transition (`200ms–300ms`).
- **Subpage Panel / Day Card (`.panel`, `.day`):** `21px` radius, `rgba(10, 20, 36, 0.7)` fill, `1px solid #20334A`, `32px` padding (`24px 20px` on mobile).
- **Callout Note (`.note`):** `16px` radius, `1px solid #24586A`, diagonal gradient `linear-gradient(110deg, #153243, #15273D)`.

### Inputs & Fields
- **App Form Input / Select / Textarea:** `10px` radius, `#1B2D4A` background, `1.5px solid #3A5A86` border, `#F0F4FC` text, `#8FA6C4` placeholder, `12px 14px` padding (`17px` font-size on mobile check-in to avoid zoom).
- **Focus:** Border shifts to `#42D5CF` with `0 0 0 3px rgba(66, 213, 207, 0.25)` glow.
- **Error:** Border `#E06C6C`, helper text `#FF9C9C`, top summary box with `rgba(224, 108, 108, 0.12)` background.
- **Disabled:** `#121E31` fill, `#2A3F5C` border, `#7D90AB` text.
- **Toggle Switch (`admin.html`):** `52x30px` pill track, `22px` sliding thumb, `#42D5CF` checked state.

### Navigation
- **Fixed Glass Topbar (`.soli-topbar`):** `70px` height, `rgba(15, 23, 42, 0.94)`, `backdrop-filter: blur(18px)`, `1px solid rgba(148, 163, 184, 0.16)` bottom hairline.
- **Desktop (`>= 1200px`):** Centered horizontal links (`12px`, weight `500`, active state underlined with `inset 0 -2px #25A6AC`), right-aligned FR|EN language switcher and `11px`-radius registration CTA.
- **Mobile (`< 1200px`):** `42x42px` hamburger button opening a slide-down drawer (`rgba(15, 23, 42, 0.98)`) over a `blur(2px)` dark overlay; active link gets `inset 2px 0 #25A6AC`.

### Signature Components
- **Live Countdown Timer:** `4`-column grid inside a `24px`-radius blurred dark card using `tabular-nums`, highlighting days in `primary` and seconds in `cyan-300`.
- **QR Door Scanner Frame (`checkin.html`):** Full-bleed video container with four `34x34px` teal L-shaped corner brackets and a continuously sweeping `3px` glowing scan line.
- **Registration Progress Rail (`inscription.html`):** Sticky `178px` left rail mirroring the horizontal sticky `.section-nav` pills; completed steps render a teal checkmark (`✓`).

## Do's and Don'ts

### Do:
- **Do** use `#0E7C82` (or darker) behind white button text, and pair `#42D5CF` pill buttons with `#06222A` dark ink for WCAG compliance.
- **Do** keep `44px` minimum height on interactive pills, toggles, and mobile touch controls (`min-height: 44px`).
- **Do** honor `prefers-reduced-motion: reduce` for transitions, smooth scroll, and scanner animations.
- **Do** apply `tabular-nums` to countdown digits, KPI stats, and time-based readouts.
- **Do** keep headings in `Inter` with tight tracking and body/UI copy in `Manrope`.

### Don't:
- **Don't** place white text directly over `#25A6AC` for small UI button labels (only 3.5:1 contrast).
- **Don't** scatter neon glow shadows across body cards, tables, or paragraphs—keep glows on focal CTAs and IconBoxes.
- **Don't** mix uncompiled CDN Tailwind with `app.css` in production pages (`ui-kit/` previews use CDN only for standalone viewing).
- **Don't** invent light-mode overrides without updating `color-scheme: dark` and checking semantic contrast across all three dialects.
- **Don't** leave raw `#456BB8` or `#6554B8` as small text on `#0B1323`—use `#7EA4E8` and `#A78BFA` instead.
