# SOLIWAYS 2027 — Design System

> **Snapshot:** live `frontend/` tree, 19 December 2026, quiescent since **15:39:07 UTC** (no file changes after the centered-hero landing update).
> **Scope:** all shipped pages (FR + EN), the shared editorial layer, the landing motion layer, the registration / admin / check-in apps, the 404 page, the UI kit, and the legacy charte/Tailwind foundation.
> **Status of this file:** full end-to-end extraction that supersedes the older `DESIGN.md` and `.impeccable/design.json` snapshots (those were left untouched), and replaces the previous 15:18 draft of `DESIGN_SYSTEM.md`.
> **Method:** source-level inventory and rule extraction from live HTML, CSS and JS. No production file was modified and no screenshot/browser session was used.

---

## Table of Contents

- [0. System at a Glance](#0-system-at-a-glance)
- [1. Source Map & Inventory](#1-source-map--inventory)
- [2. Brand Foundations](#2-brand-foundations)
- [3. Color System](#3-color-system)
- [4. Typography](#4-typography)
- [5. Space, Layout & Breakpoints](#5-space-layout--breakpoints)
- [6. Shape, Elevation, Rules & Atmosphere](#6-shape-elevation-rules--atmosphere)
- [7. Motion & Interaction](#7-motion--interaction)
- [8. Component Library](#8-component-library)
- [9. Page Archetypes](#9-page-archetypes)
- [10. Accessibility](#10-accessibility)
- [11. Drift, Reconciliation & Canonical Token Proposal](#11-drift-reconciliation--canonical-token-proposal)
- [12. Quick Reference](#12-quick-reference)

---

## 0. System at a Glance

SOLIWAYS 2027 is a **dark-only, Swiss-editorial event system** ("Digitalist Studio Editorial"): deep layered navy, hairline rules, square corners, monumental Inter headlines, monospace metadata labels, Manrope reading text, and restrained turquoise signal color. It is an editorial magazine/grid language applied to an event site, not a generic SaaS dashboard.

The most recent redesign wave (19 Dec, 14:22–15:39 UTC) replaced the earlier rounded/glass Framer-style landing with a **centered keynote hero stage** and introduced shared **wave-3 editorial components** for the programme, themes and hackathon subpages. The apps and legacy subpages were re-skinned from the top by a shared override stylesheet, creating a layered system with a deliberate editorial surface and residual legacy geometry underneath (documented in §11).

### 0.1 Five live layers

| Layer | Authoritative files | Applied to | Character |
| :--- | :--- | :--- | :--- |
| **1. Landing editorial + motion** | `assets/css/framer-redesign.css`, `assets/js/motion.js`, `assets/js/app.js` | `index.html`, `en.html` | Complete redesign: centered hero, ledger countdown, GSAP/Lenis motion, command palette, interactive gallery, ruled sections |
| **2. Shared editorial subpage layer** | `assets/css/editorial-subpages.css` (loads last) | all editorial subpages, registration, admin, check-in, 404 | Mirrors landing tokens as `--ed-*`; supplies fixed header/drawer/footer/progress chrome; overrides legacy cards, inputs, buttons and pills to square editorial geometry; adds wave-3 atelier cards, day timeline panels, hackathon hero/cards and zero-JS FAQ |
| **3. Legacy page shells / inline CSS** | per-page `<style>` blocks in every subpage and app (3.2–18.9 KB) | all non-landing pages except 404 | Pre-redesign tokens (`--line`, `--muted`, `--teal`, `--input-bg`…), rounded cards/inputs, gradient page background. Overridden visually by layer 2 but still supplies layout, hidden-state and app-specific rules |
| **4. App DOM + behavior** | `inscription.html`, `en/registration.html`, `admin.html`, `checkin.html` + `registration.js`, `admin.js`, `checkin.js` | registration, staff admin, door check-in | Sticky form pill nav, progress rail, interactive validation, summary/manage panels, camera scanner, outcome tones, walk-in form. DOM IDs/ARIA are the contract; `header.js` adds the editorial header drawer |
| **5. Legacy foundation, kit & docs** | `assets/css/input.css`, generated `assets/css/app.css`, `tailwind.config.js`, `ui-kit/` (22 components + gallery + charte page), `ui-kit/charte-graphique/charte.md`, `ui-kit/components-manifest.yaml` | UI kit preview only; `app.css` utilities still load on every page | Pre-redesign palette tokens, rounded/glow Tailwind language, `.soli-*` header markup (not used by shipped pages except the kit's Navbar preview) |

### 0.2 Signature design moves

1. **Three-tier navy depth** — base `#0b1323`, alternate `#0e1729`, deep `#080f1d`, raised surface `#131f35`; no pure black, no light mode, no soft page gradients on the editorial layer.
2. **Turquoise restraint** — `#25a6ac` is the structural brand mid-tone, `#42d5cf` is the high-signal focal accent, `#0e7c82` / `#0b6b72` is the only filled CTA background that passes AA with white ink.
3. **Sharp editorial geometry** — zero border radius on landing and editorial overrides; full-bleed hairline borders, ruled rows and ledger strips; mono uppercase kickers (`01 — À propos` … `10 — Infos & FAQ`); index numerals; arrows `→ ↗ ↑`.
4. **Typographic hierarchy** — Inter 800–900 for display/headings, Manrope 400–700 for body, `ui-monospace` for metadata/labels/numbers. No serif, no display script.
5. **Fixed editorial chrome** — 60 px fixed header, 2 px top scroll-progress hairline, 68 px top mobile drawer, 1240 px header/landing container, 1180 px subpage `.wrap`, four-column footer.
6. **Atmosphere without softness** — film grain at 2.5–2.8 % opacity, 1.5 px gradient beam sweeping focal panels, white shimmer sweep on the hero year, 64 px architectural hero grid fading radially, 24 px dot grid, blue/violet color washes, cursor-tracked spotlight sheen on cards, image scrims.
7. **Motion is layer-specific** — GSAP 3.12.7 + ScrollTrigger + Lenis 1.1.20 + Alpine 3.14.3 run only on the two landings. Subpages use `header.js` (drawer/progress) and CSS only. Registration/admin/check-in deliberately disable CSS transitions and smooth scrolling (`transition: none !important; scroll-behavior: auto !important`).
8. **Bilingual parity** — FR is primary; EN pages mirror structure and tokens. Every shipped editorial page has a language switch in header and drawer.

### 0.3 Health snapshot

| Dimension | State |
| :--- | :--- |
| **Token consistency** | Landing (`--sw-*`) and subpages (`--ed-*`) share the same verified ramp, but several hard-coded hex values and legacy inline tokens remain (§11.1–11.2) |
| **Component reuse** | High for header/drawer/footer/progress/prose chrome; wave-3 components duplicate `.ed-atelier-*`, `.ed-day-*`, `.ed-beam` from the landing with small value drift |
| **Responsive coverage** | Broad: 1180 / 1060 / 994 / 980 / 900 / 880 / 860 / 820 / 760 / 720 / 680 / 640 / 600 / 560 / 500 breakpoints across the layers; app layout stacks at 760/820 |
| **Accessibility** | Semantic landmarks, labels, live regions, focus-visible in registration/auth controls, skip link on landing, reduced-motion rules present; gaps remain in custom widgets and editorial focus states (§10) |
| **Performance** | Fonts async + `noscript` fallback; images lazy where below fold; but external Alpine CDN, large unminified JPGs, and duplicated per-page inline CSS remain |

---

## 1. Source Map & Inventory

### 1.1 Core file snapshot

Sizes are bytes on disk; hashes are `sha256[:8]` of the file as read at the checkpoint.

| File | Role | Size | Lines | sha256[:8] |
| :--- | :--- | ---: | ---: | :--- |
| `frontend/index.html` | FR landing (centered hero, 11 sections) | 56,664 B | 870 | `7b26f3df` |
| `frontend/en.html` | EN landing | 53,460 B | 839 | `aa3f0b78` |
| `frontend/assets/css/framer-redesign.css` | Landing design system + motion CSS | 51,890 B | 2,093 | `8f49587f` |
| `frontend/assets/js/motion.js` | Landing GSAP/Lenis/gallery/palette engine | 16,952 B | 440 | `3dac052c` |
| `frontend/assets/css/editorial-subpages.css` | Shared editorial override + wave-3 components | 29,637 B | 1,124 | `0cf81f47` |
| `frontend/assets/css/app.css` | Generated Tailwind + `.soli-*` legacy nav | 45,632 B | 40 | `0f6c9b29` |
| `frontend/assets/css/input.css` | Tailwind source / `.soli-*` source | 4,627 B | 64 | `289f0634` |
| `frontend/tailwind.config.js` | Legacy token theme (colors, fonts, shadows, radii) | 1,404 B | 56 | `cdf2f8ea` |
| `frontend/assets/js/app.js` | Alpine components: navbar, countdown, tabs, FAQ, scroll-top | 3,832 B | 117 | `38e0e975` |
| `frontend/assets/js/header.js` | Subpage header/drawer/progress controller (zero deps) | 1,940 B | 50 | `a2ccabc5` |
| `frontend/inscription.html` | FR registration app | 71,203 B | 794 | `1f6d3968` |
| `frontend/en/registration.html` | EN registration app (same IDs/CSS/JS) | 68,939 B | 794 | `85694e68` |
| `frontend/assets/js/registration.js` | Shared FR/EN registration logic & validation | 94,812 B | 2,521 | `062a51a3` |
| `frontend/admin.html` | Staff admin console | 19,823 B | 326 | `1f6d4987` |
| `frontend/assets/js/admin.js` | Admin logic and API client | 41,966 B | 1,246 | `178fb5d2` |
| `frontend/checkin.html` | Door check-in console | 33,686 B | 452 | `7a59595b` |
| `frontend/assets/js/checkin.js` | Check-in camera/manual/walk-in logic | 65,975 B | 1,796 | `7dcb805f` |
| `frontend/404.html` | Error page (legacy Tailwind markup + editorial override) | 3,406 B | 74 | `1f894adc` |
| `frontend/ui-kit/components-manifest.yaml` | 22-component catalog (all validated) | 13,690 B | 335 | `b92b0503` |
| `frontend/ui-kit/charte-graphique/charte.md` | Legacy brand charter | 4,856 B | 86 | `d641c894` |
| `frontend/ui-kit/charte-graphique/index.html` | Rendered brand-guide style page (Tailwind CDN) | 19,845 B | 379 | — |
| `frontend/site.webmanifest` | PWA manifest (`#0b1323`, icon `/assets/img/logo.png`) | — | — | — |

### 1.2 Page inventory (47 HTML files)

**Shipped pages — 23 files**

| Archetype | FR | EN | Last wave |
| :--- | :--- | :--- | :--- |
| Landing | `index.html` (870 L) | `en.html` (839 L) | Centered hero / motion, 15:39:07 |
| Programme | `programme.html` (374 L) | `en/programme.html` (374 L) | Wave 3 (`.ed-day-panel.ed-beam`), 15:31–15:33 |
| Themes | `themes.html` (340 L) | `en/themes.html` (340 L) | Wave 3 (`.ed-atelier-grid`), 15:31–15:33 |
| Hackathon | `hackathon.html` (406 L) | `en/hackathon.html` (406 L) | Wave 3 (`.ed-hack-*` + `<details>` FAQ), 15:31–15:33 |
| Workshops | `ateliers.html` (343 L) | `en/workshops.html` (343 L) | Legacy classes, 15:23 |
| Speakers | `intervenants.html` (299 L) | `en/speakers.html` (299 L) | Legacy classes, 15:23 |
| Past editions | `editions-precedentes.html` (321 L) | `en/past-editions.html` (321 L) | Legacy classes, 15:23 |
| Contact | `contact.html` (310 L) | `en/contact.html` (310 L) | Legacy classes, 15:23 |
| FAQ | `faq.html` (437 L) | `en/faq.html` (437 L) | Legacy classes, 15:23 |
| Registration app | `inscription.html` (794 L) | `en/registration.html` (794 L) | Legacy inline CSS + editorial override, 15:23 |
| Staff tools | `admin.html` (326 L), `checkin.html` (452 L) | — (FR only) | Editorial override, 14:44 |
| 404 | `404.html` (74 L) | — (FR only) | Editorial override, 14:44 |

**UI kit — 24 files:** `ui-kit/index.html` gallery + `ui-kit/charte-graphique/index.html` style guide + 22 component previews (4 atoms, 7 molecules, 10 organisms, 1 layout). Standalone Tailwind CDN, not loaded by shipped pages.

### 1.3 Assets (`frontend/assets/img/`, 33 files)

| Group | Files | Notes |
| :--- | :--- | :--- |
| **Brand marks** | `logo-darkmode.png/.webp` (326×616), `logo-nav-dark.png` (193×48), `logo.png`, `logo-s.png`, `logo-s-dark.png`, `logo-icon.png`, `logo-transparent.png`, `logo-wordmark.png`, `logo-wordmark-dark.png`, `logo-tagline.png`, `logo-tagline-dark.png`, `soliways-logo-hd.jpg`, `og-soliways-2027.png`, `og-soliways-2027.svg` | `logo-darkmode` is the hero/vision emblem; `logo-nav-dark` is the header/footer mark; `logo-s.png` is the favicon; `logo.png` is the 1024×1024 manifest icon |
| **Partners** | `solicode_tanger_cover.png/.webp` (2010×500), `artvot-logo.png/.webp` (926×768) | SOLICODE Tanger and Artvot |
| **Theme / atelier photos** | `atelier-web.jpg`, `atelier-ai.jpg`, `atelier-agents.jpg`, `atelier-cyber.jpg`, `atelier-freelance.jpg`, `atelier-n8n.jpg` | JPEG, declared 1600×900 in markup; actually 1344×756 (§11.2) |
| **Atmosphere backgrounds** | `hero-kinetic-bg.jpg`, `cta-aurora-bg.jpg` | JPEG backgrounds with scrims; declared 1600×900, actually 1344×756 |
| **Gallery (current)** | `gallery-1.webp`, `gallery-2.webp`, `gallery-3.webp` | Landing gallery stage + `/editions-precedentes` |
| **Gallery (legacy)** | `soliH1 (2).jfif`, `soliH1 (3).jfif`, `soliH1 (4).jfif` | Pre-redesign past-edition photos still referenced by the legacy subpage |

Counts: **14 PNG, 6 WebP, 9 JPG, 3 JFIF, 1 SVG** (33 total). No icon font, no custom webfont files (`assets/fonts` does not exist); icons are inline SVG or Unicode glyphs.

### 1.4 Landing DOM statistics (FR / EN)

- **Sections (11):** FR `#accueil`, `#a-propos`, `#programme`, `#thematiques`, `#equipe`, `#pourquoi-participer`, `#galerie`, `#partenaires`, `#sponsors`, `#inscriptions`, `#pratique`; EN `#home`, `#about`, `#program`, `#themes`, `#team`, `#why-join`, `#gallery`, `#partners`, `#sponsors`, `#registration`, `#practical`.
- **Hooks (each landing):** `data-reveal` 14, `data-reveal-group` 5, `data-reveal-item` 25, `data-magnetic` 3, `data-ticker` 4, `data-parallax` 0, `data-gallery-stage` 1, `data-lightbox` 0 (the lightbox is `#sw-lightbox`), `data-cmdk-open` 1.
- **Alpine roots (`x-data`, 5):** `navbar` wrapper, `countdown` ledger, inline programme-tab object, `faqAccordion`, `scrollTop`.
- **Content counts (FR):** 1 `h1`, 10 `h2`, 15 `h3`, 47 links, 19 images, 21 buttons; EN has 46 links. Inline `style=""` attributes: 39 FR / 38 EN (accent colors, margins, radii-free sizing overrides).
- **Scripts (landings):** `/assets/js/app.js` → Alpine `3.14.3` (jsDelivr CDN) → vendored `/assets/js/vendor/gsap.min.js`, `ScrollTrigger.min.js`, `lenis.min.js` → `/assets/js/motion.js`.
- **Head data:** JSON-LD `@graph` with `Organization`, `ImageObject`, `WebSite`, `WebPage`, `Event`, `FAQPage` (8 Q&A), `BreadcrumbList`, `Place`; plus GA4 loader shim. All subpages carry JSON-LD (3.6–7.3 KB) except admin/check-in; 404 is `noindex, follow`.

### 1.5 Cascade order (important for every override decision)

| Page type | `<head>` stylesheets, in order | JS at end of body |
| :--- | :--- | :--- |
| **Landings** (`index`, `en`) | preconnect → preload Fonts CSS → async Fonts CSS (`media="print"` swapped on load) + `<noscript>` fallback → `app.css` → `framer-redesign.css` | `app.js` → Alpine CDN → vendor GSAP/ScrollTrigger/Lenis → `motion.js` |
| **Editorial subpages** (wave 3 + legacy, FR/EN) | `app.css` → async Google Fonts + noscript → **inline `<style>` legacy shell (3.2–4.0 KB)** → JSON-LD → `editorial-subpages.css` (last, wins) | `header.js` |
| **Registration** (FR/EN) | same order as subpages, with a **18,892 B / 198-rule inline `<style>`** → JSON-LD → `editorial-subpages.css` last | `registration.js?v=20261217b` → `header.js` |
| **Admin / Check-in** | `app.css` → **no Google Fonts** → inline `<style>` (8,465 B / 87 rules admin; 11,781 B / 128 rules check-in) → `editorial-subpages.css` last | `admin.js` or `checkin.js` (`?v=20261217b`); check-in/camera libs loaded by script |
| **404** | async Google Fonts (weights 600–900 / 400–600) + noscript → `app.css` → `editorial-subpages.css` | none |
| **UI kit / charte page** | Tailwind Play CDN + inline config, Alpine CDN | preview pane script |

All editorial/app pages except 404 set `<body class="ed-subpage">` (404 uses `class="... ed-404"`). Landing uses `<body class="ed-body">`. 404, admin and check-in lack `.ed-header`/`.ed-footer` and do not load `header.js`; admin/check-in keep their legacy `.site-header` which `editorial-subpages.css` restyles (`body.ed-subpage .site-header`).

---

## 2. Brand Foundations

### 2.1 Identity & event facts

| Fact | Canonical value |
| :--- | :--- |
| **Name** | SOLIWAYS 2027 |
| **Organizer** | Équipe SOLIWAYS / Aura-Soli Team |
| **Venue / partner** | SOLICODE, Tanger, Maroc (https://solicode.co/); partner Artvot (https://artvot.com/) |
| **Dates** | 13–16 April 2027 (4 days); opening **13 April 2027, 14:00 Morocco time (GMT)** |
| **Countdown target** | `Date.parse('2027-04-13T14:00:00+00:00')`; static fallback `134 / 01 / 45 / 00` |
| **Registration** | Opens **20 March 2027**; official link published that day on `/inscription`; no price published; pre-opening page offers mailto notification + info; test-mode banner when the open form is shown |
| **Social proof** | “+1000 participants précédents” — explicitly historical, not the 2027 count |
| **Contact** | `soli-ways@soli-ways.online` · Instagram `@soli_ways` (`https://www.instagram.com/soli_ways/`) |
| **Tagline FR** | **Apprendre. Échanger. Créer.** — « La technologie au cœur de l’apprentissage et du partage. » |
| **Tagline EN** | **Learn. Connect. Build.** |
| **Pillars** | 01 Apprendre · 02 Échanger · 03 Pratiquer |
| **Audience** | Lycéens, étudiants, débutants, développeurs, passionnés d’IA/tech, freelances, entreprises et professionnels |
| **Days** | **J1 13 avril** — Ouverture & Networking (5 moments); **J2 14 avril** — 6 ateliers + Forum Emploi & Stage (7 moments on landing, “6 ateliers” detail); **J3 15 avril** — Meetups, Speakers & Conférences (5 moments); **J4 16 avril** — Hackathon web « From Ideas to Solutions » (6 phases; teams of 2–3 pre-registered by leader, jury, prizes) |
| **Six themes** | Développement Web · Intelligence Artificielle · AI Agents · Cybersécurité · Freelance & Entrepreneuriat IT · AI Automation — n8n |
| **Hackathon cards on `/hackathon`** | SOLIWAYS 2027 (featured) + Water4Future, AICD Global Hackathon, Hack ton Futur, InnoVenture |

> Content guardrails visible in copy: no confirmed speakers yet (`intervenants.html` states “Aucun intervenant confirmé pour l’instant”); no published price; opening time explicitly “heure du Maroc (GMT)”; historical `+1000` never presented as 2027 registrations; no postal street address published.

### 2.2 Verbal identity & tone

- **Bilingual, FR-first.** French pages are the reference; EN is a parallel translation with matching section hooks and component structure. Language switch is always visible in the header (`FR / EN`) and mobile drawer.
- **Editorial, factual, confident.** Short declarative sentences, concrete numbers, dates and venues. Avoids hype inflation and unsupported claims.
- **Structured metadata voice.** Kickers, fact labels, tags, countdown labels, table headers and footer column titles are uppercase monospace with wide tracking; body copy remains sentence case in Manrope.
- **Direct address & action verbs.** “Découvrir le programme →”, “Rejoignez SOLIWAYS 2027”, “Être prévenu de l’ouverture →”, “Voir la page Inscription”. CTAs are verb-led and often carry an arrow.
- **Status-aware app copy.** Registration distinguishes test mode, closed pre-opening, duplicate email (neutral “Vérifiez votre boîte e-mail” panel), cancelled, invalid link, resend reference. Admin/check-in copy is terse operational French (staff roles, lockout, day override, walk-in, “Entrée enregistrée — suivant”).
- **Event-time convention.** Times shown in text are Morocco time (GMT/UTC, year-round); check-in logic formats UTC as wall-clock event time.

### 2.3 Visual motifs & imagery direction

- **Deep navy canvas + ink-white typography**. Photography is always scrimmed into navy so text stays white/ink; no bright photo ever sits behind body copy without an overlay.
- **Emblem as stage object.** The vertical SOLIWAYS emblem (`logo-darkmode`) floats centered in the hero inside two orbit rings (170 px dashed teal, 230 px faint blue), a blurred teal/violet glow (180×140 px, 22 px blur) and a teal drop-shadow, gently floating ±6 px over 6 s.
- **Editorial indexing.** Sections are numbered `01 — À propos` … `10 — Infos & FAQ` on the landing and days `01–04` on programme panels; list items use `01, 02…` mono indices; gallery counter `01 / 03`; day pager `01 / 04`.
- **Rules as structure.** 1 px lines (`rgba(148,163,184,.19)`) divide columns, stats, list rows, facts, tabs, FAQ items, footer columns and day panels; no heavy boxes for their own sake.
- **Sharp interaction feedback.** Hover = teal border, underline scaleX, arrow shift, accent bar scaleX, media zoom (1.07) and cursor spotlight; primary buttons get a 115° white shine sweep. No bounce, no 3D tilt, no glassmorphism on cards.
- **Dark-only, high-contrast.** `color-scheme: dark` everywhere; selection is teal-ui with dark ink `#06222a`; thin 6 px teal scrollbar track over base bg.
- **Brand asset treatment.** Logos are never recolored; they sit on dark navy (or inside `.ed-emblem-box` surface tile with a 1 px line). Partner logos are normalized to 84 px height inside ruled 2-column `.ed-partners` cells. No rounded masks on editorial images.

---

## 3. Color System

### 3.1 Current canonical ramp (`framer-redesign.css` `:root`, mirrored in `editorial-subpages.css`)

| `--sw-*` (landing) | `--ed-*` (subpages) | Value | Role |
| :--- | :--- | :--- | :--- |
| `--sw-bg` | `--ed-bg` | `#0b1323` | Level 0 base canvas, body, hero, editorial page background |
| `--sw-bg-alt` | `--ed-bg-alt` | `#0e1729` | Level 1 alternating sections (`--alt`) |
| `--sw-bg-deep` | `--ed-bg-deep` | `#080f1d` | Deep recess: footer, atelier/card base fill |
| `--sw-surface` | `--ed-surface` | `#131f35` | Level 2 raised cards/panels, emblem box |
| `--sw-navy` | *(not mirrored)* | `#101828` | Marquee band, legacy Tailwind `dark` default |
| `--sw-line` | `--ed-line` | `rgba(148,163,184,.19)` | Hairline borders, rules, dividers |
| `--sw-line-strong` | `--ed-line-strong` | `rgba(240,244,252,.28)` | Stronger borders (outline buttons, inputs, focus frames) |
| `--sw-teal` | `--ed-teal` | `#25a6ac` | Brand mid-tone: scrollbar, timeline nodes, connection lines, icon/border use |
| `--sw-teal-ui` | `--ed-teal-ui` | `#42d5cf` | High-signal focal accent: active states, kickers, underlines, selections, links, focus, beam |
| `--sw-teal-cta` | `--ed-teal-cta` | `#0e7c82` | Accessible filled CTA background with white ink |
| `--sw-teal-cta-hover` | `--ed-teal-cta-hover` | `#0b6b72` | Filled CTA hover |
| `--sw-blue` | *(not mirrored)* | `#456bb8` | Ambient gradient/wash stop, timeline line mid-stop |
| `--sw-blue-soft` | `--ed-blue-soft` | `#7ea4e8` | Secondary kicker/stat accent, focus/beam stop |
| `--sw-violet` | *(not mirrored)* | `#6554b8` | Ambient wash stop, hero radial |
| `--sw-violet-soft` | `--ed-violet-soft` | `#a78bfa` | Tertiary kicker/stat accent, beam stop |
| `--sw-amber` | `--ed-amber` | `#ffd98a` | Warning/attention, registration date, test/door override, FAQ note |
| `--sw-emerald` | *(not mirrored)* | `#10b981` | Defined in landing ramp (sparingly used); cyber atelier accent uses hard-coded `#34d399` |
| `--sw-ink` | `--ed-ink` | `#f0f4fc` | Primary text, headings, nav active, button ink |
| `--sw-ink-2` | `--ed-ink-2` | `#d8e2f0` | Secondary text, nav links, footer links, timeline copy, hero lead |
| `--sw-ink-3` | `--ed-ink-3` | `#b0bfd4` | Body paragraphs, descriptions, FAQ answers |
| `--sw-ink-muted` | `--ed-ink-muted` | `#a8b7cc` | Mono metadata, captions, footer legal, tab labels, hints |
| `--sw-ease-expo` | `--ed-ease` | `cubic-bezier(.16,1,.3,1)` | Signature expo-out easing |
| `--sw-gutter` | — | `clamp(20px,4vw,56px)` | Landing/header horizontal gutter |

Editorial mirrors only the core subset above. Landing-only tokens: `--sw-navy`, `--sw-blue`, `--sw-violet`, `--sw-emerald`, `--sw-gutter`; editorial-only token: `--ed-ease` (same curve as `--sw-ease-expo`). Note the naming difference: landing uses `--sw-ink-muted`, editorial uses `--ed-ink-muted`.

### 3.2 Legacy palette still present underneath

**Inline app/subpage tokens** (registration, admin, check-in, legacy subpages):

| Token | Value | Legacy usage |
| :--- | :--- | :--- |
| `--line` | `#20334a` | Hairline borders (overridden visually via `--ed-line` selectors) |
| `--muted` | `#91a2b8` | Secondary copy, labels, hints |
| `--white` | `#f0f4fc` | Primary text (same as `--sw-ink`) |
| `--teal` | `#42d5cf` | Links, focus, selected states (same as `--sw-teal-ui`) |
| `--amber` | `#ffd98a` | Warnings, test badge, override notice |
| `--error` | `#ff9c9c` | Field errors, danger text |
| `--navy` | `#0b1423` | Registration legacy base (pre-redesign) |
| `--input-bg` | `#1b2d4a` | Legacy input fill |
| `--input-line` | `#3a5a86` | Legacy input border |

Other legacy literals: page gradient `linear-gradient(115deg,#0b1423,#0d182a 72%,#0a1423)` + radial teal glow; lead/muted `#a5b2c5`; nav link `#c7d2e2`; crumbs `#8195af`/`#a7b4c7`; date accent `#68d4d0`; list text `#d2d9e5`; placeholder `#8fa6c4`; invalid border `#e06c6c`; error summary text `#ffd7d7`; test banner border `#e0b46c`; status borders `#24586a` (ok), `#6a5a24` (warn), `#6a2424` (bad). On landing, inline styles still use `#91a2b8` (footer copy), `#c7d2e2` (CTA/vision copy), `#42d5cf`, `#7ea4e8`, `#a78bfa`, `#ffd98a`, `#34d399`, `#475569` (language separator on subpages).

**Tailwind config (`frontend/tailwind.config.js`) & charte tokens:**

| Group | Tokens |
| :--- | :--- |
| `primary` | `#25A6AC`, hover `#1E878C`, light `#E6F6F7`, glow `rgba(37,166,172,.35)` |
| `secondary` | `#456BB8`, hover `#365696`, light `#EEF2FA` |
| `accent` | `#6554B8`, hover `#52429C`, light `#F1EFFB` |
| `dark` | `#101828`, surface `#162036`, card `#1A2640`, border `#22314E` |
| `surface` | light `#FFFFFF`, muted `#F5F8FC` |
| Charte-only | background-light `#F5F8FC`, text-muted-light `#94A3B8`, borders `#22314E`/`#E2E8F0`, warning `#F59E0B`, danger `#EF4444` |
| Shadows | `glow-primary` `0 0 25px -5px rgba(37,166,172,.45)`, `glow-accent` `0 0 25px -5px rgba(101,84,184,.45)`, `card-dark` `0 20px 40px -15px rgba(0,0,0,.6)`, `card-light` `0 15px 35px -10px rgba(16,24,40,.08)` |
| Radii | `2xl` 16px, `3xl` 24px (Tailwind defaults also available: `rounded-xl` 12px, `rounded-full` 9999px) |

The old charte names its shadows `glow-cyan`, `glow-purple`, `card-dark`, `card-light` with slightly different blur/alpha than the Tailwind config — see §11.1.

### 3.3 Semantic & status colors

**Registration app**

| State | Visual recipe |
| :--- | :--- |
| Success / confirmed | Teal family: icon circle `rgba(66,213,207,.15)` + 2 px `var(--teal)` border/tick; `.status-ok` teal with border `#24586a`; selected cards border teal + gradient `linear-gradient(120deg, rgba(66,213,207,.16), rgba(10,20,36,.7))` |
| Warning / attention | Amber `#ffd98a`; `.status-warn` border `#6a5a24`; `.manage-team-warning` border `#6a5a24` on `rgba(255,217,138,.08)`; `.manage-team-warning.is-below` switches to error colors |
| Error / danger | Text `#ff9c9c`, invalid border `#e06c6c`, `.error-summary`/`#login-error` border `#e06c6c` on `rgba(224,108,108,.12)` with text `#ffd7d7`; `.btn-danger` / `#cancel-btn` transparent with `#e06c6c` border and `#ff9c9c` text; `.manage-danger` border `#6a2424` on `rgba(224,108,108,.05)` |
| Test mode | `.test-banner` dashed `#e0b46c` text `#ffd98a`; `.status-test` amber dashed; test chip dashed |
| Neutral / info | Muted `--muted` text, base line border, panel `rgba(10,20,36,.7)` |
| Focus | `outline: 2px solid var(--teal)` offset 2px on pills/chips/buttons; form inputs get `border-color: var(--teal)` + `box-shadow: 0 0 0 3px rgba(66,213,207,.25)` |

**Check-in outcome tones**

| Tone / kind | Background | Border / ink |
| :--- | :--- | :--- |
| `tone-welcome` / `kind-welcome` | `rgba(29,122,79,.22)` | border `#2fae6e`, heading/icon `#9fe8c0` |
| `tone-already` / `already_in` | `rgba(176,116,16,.22)` | border `#e0a53c`, icon/title `#ffd98a` |
| `tone-wrong` / `wrong_day` | `rgba(160,32,32,.22)` | border `#e06c6c`, ink `#ff9c9c` |
| `tone-cancelled`, `tone-invalid` | `rgba(160,32,32,.25)` | border `#e06c6c` |
| `tone-network` | `rgba(120,130,145,.2)` | border `#91a2b8` |
| Test badge `#result-test-badge` | solid `#e0b46c` | ink `#3a2a00`, 6 px radius |

Status chips (check-in): active `rgba(29,122,79,.3)` / `#9fe8c0`; cancelled `rgba(160,32,32,.3)` / `#ffb3b3`; entered `rgba(176,116,16,.3)` / `#ffd98a`; test solid `#e0b46c` / `#3a2a00`; team `rgba(66,213,207,.18)` / `#a8ece9`.

**Admin chips:** active teal `rgba(66,213,207,.12)` / border `#24586a`; cancelled error on `rgba(255,156,156,.08)`; test amber dashed; team leader teal; neutral team/member `#c7d2e2`; day-mini `.is-on` teal fill `.16`.

### 3.4 Gradients, scrims & overlays

| Surface | Recipe |
| :--- | :--- |
| **Hero scrim (`framer` `.ed-hero-bg::after` + img)** | Image at `opacity .46`, `filter: saturate(1.12)`; overlay: radial `ellipse 68% 58% at 50% 42%` `rgba(37,166,172,.16)` → `rgba(69,107,184,.08)` 42% → transparent 74%; radial `46% 36% at 50% 40%` `rgba(101,84,184,.12)` → transparent 72%; linear `180deg` `rgba(11,19,35,.88)` 0% → `.44` 44% → `.96` 100% |
| **Hero architectural grid** | 64×64 px lines `rgba(148,163,184,.07)`, masked by radial ellipse `72% 68% at 50% 46%`, opaque to 18%, transparent at 80% |
| **Color washes** | `.ed-section--wash-blue`: radial at 88% 18% `rgba(69,107,184,.09)` + radial at 12% 82% `rgba(101,84,184,.07)` over bg; `.ed-section--wash-violet`: radial at 15% 22% `rgba(101,84,184,.09)` + radial at 85% 78% `rgba(37,166,172,.07)` over bg-alt |
| **Dot grid** | `.ed-section--dots`: `radial-gradient(rgba(148,163,184,.14) 1px, transparent 1px)` at 24×24 px offset `-1px -1px` |
| **Atelier media scrim** | `linear-gradient(180deg, rgba(8,15,29,.12), rgba(8,15,29,.45) 48%, rgba(8,15,29,.94))`; `--full` variant horizontal `90deg` `.65 → .08 @40% → transparent` |
| **Day panel** | `linear-gradient(155deg, rgba(19,31,53,.92), rgba(11,19,35,.96))` with border `rgba(66,213,207,.22/.24)` |
| **Day aside** | radial `circle at 20% 15%` `rgba(37,166,172,.14)` → transparent 60%, over `rgba(8,15,29,.55)` |
| **CTA scrim** | `.ed-cta::after` vertical `rgba(11,19,35,.88) → .55 → .94`; bg img opacity .45, inset −10% / height 120% for parallax |
| **Gallery** | Feature over `#070d1a`; scrim `rgba(7,13,26,.28)` 0% → transparent 32% → `rgba(7,13,26,.88)` 100% |
| **Beam** | `linear-gradient(90deg, transparent, #42d5cf, #7ea4e8, #a78bfa, transparent)` 1.5 px tall, 35% wide, runs across top edge |
| **Shimmer** | 110° `#25a6ac 0% → #42d5cf 35% → #e8fdfc 48% → #42d5cf 62% → #25a6ac 100%`, clipped to text, 240% background size |
| **Button shine** | 115° `transparent 28% → rgba(255,255,255,.22) 50% → transparent 72%`, translateX −125% → 125% on hover |
| **Card spotlight** | 360 px radial circle at `--mx/--my`: `color-mix(in srgb, var(--card-accent, #42d5cf) 18%, transparent)` → transparent 62%, opacity 0→1 on hover |
| **Film grain** | Inline SVG `feTurbulence` 180×180 tile, fixed overlay, z 140, landing opacity .028, subpage opacity .025; disabled in reduced motion |
| **Admin/checkin legacy body** | `linear-gradient(115deg,#0b1423,#0d182a 72%,#0a1423)` still declared inline, overridden to flat `#0b1323 !important` by `body.ed-subpage` |
| **Registration legacy body** | radial `ellipse at 3% 56%, #102635 0, transparent 37%` + `linear-gradient(115deg,#0b1423,#0d182a 72%,#0a1423)`, overridden flat by editorial layer |

### 3.5 Contrast audit (WCAG 2.x, sRGB)

Backgrounds in order: **bg `#0b1323` / bg-alt `#0e1729` / bg-deep `#080f1d` / surface `#131f35`**.

| Foreground | vs bg | vs bg-alt | vs bg-deep | vs surface | Verdict |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `--ink #f0f4fc` | 16.83 | 16.24 | 17.38 | 14.94 | AAA all |
| `--ink-2 #d8e2f0` | 14.19 | 13.69 | 14.64 | 12.59 | AAA all |
| `--ink-3 #b0bfd4` | 9.94 | 9.59 | 10.26 | 8.82 | AAA all |
| `--ink-muted #a8b7cc` | 9.11 | 8.79 | 9.40 | 8.09 | AAA all |
| `--teal #25a6ac` | 6.30 | 6.08 | 6.50 | 5.59 | AA normal text |
| `--teal-ui #42d5cf` | 10.30 | 9.93 | 10.63 | 9.14 | AAA all |
| `--blue-soft #7ea4e8` | 7.39 | 7.13 | — | — | AAA/AA |
| `--violet-soft #a78bfa` | 6.82 | 6.58 | — | — | AA normal |
| `--amber #ffd98a` | 13.74 | 13.25 | — | — | AAA |
| `#34d399` (cyber accent) | 9.65 | 9.31 | — | — | AAA |
| `#ffffff` | 18.56 | 17.90 | 19.15 | 16.47 | AAA |
| Legacy `#c7d2e2` | 12.15 | 11.72 | — | — | AAA |
| Legacy `#a5b2c5` | 8.64 | 8.33 | — | — | AAA |
| Decorative `#475569` (lang separator `/`) | 2.45 | — | — | — | decorative only, not text-critical |

**Component pairs**

| Pair | Ratio | Result |
| :--- | ---: | :--- |
| White `#fff` on `--teal-cta #0e7c82` | **4.97** | PASS AA normal text (all primary CTAs use this) |
| White on `--teal-cta-hover #0b6b72` | **6.25** | PASS AA |
| White on `--teal #25a6ac` | 2.95 | **FAIL** normal text; use `#06222a` or reserve for decoration |
| White on `--teal-ui #42d5cf` | 1.80 | **FAIL**; never use white ink on teal-ui fill |
| `#06222a` on `--teal-ui #42d5cf` | 9.17 | PASS AAA (hover ink on teal fills) |
| `#06222a` on `--teal #25a6ac` | 5.61 | PASS AA |
| `--bg #0b1323` on `--teal-ui #42d5cf` | 10.30 | PASS AAA |
| `#ff9c9c` error on bg | 9.27 | PASS AAA |
| `#e06c6c` invalid border / icon | 5.77 | PASS AA text, > 3:1 non-text |
| Charte claim white on `#25A6AC` = 3.5:1 | — | **Claim is inaccurate**; measured 2.95:1, fails normal AA |

**Working color rules**

1. Body copy uses `--ink-3` (or `--ink-2` for leads); never use muted or decorative grays for long reading text.
2. Filled buttons use `--teal-cta` with white ink, hover `--teal-cta-hover`. Hover-state fills that switch to `--teal-ui` must switch ink to `#06222a`.
3. `--teal-ui` is for short labels, active states, borders, icons, indices, small meta and large display accents; avoid large paragraphs of teal-ui on white (not applicable) or white text on teal fills.
4. `--amber` is a warning/test/date accent, not a second brand primary. `--blue-soft` / `--violet-soft` are tertiary balancing accents for kickers and stats only.
5. New components should consume `--sw-*` on landing and `--ed-*` on editorial pages; do not introduce raw hex values outside the token block.
6. Non-text UI boundaries (inputs, focus, selected cards) target ≥ 3:1 against adjacent fills; the teal focus ring (`#42d5cf` on `#1b2d4a`/`#0b1323`) clears it.

---

## 4. Typography

### 4.1 Families & loading

| Role | Family | Weights loaded | Fallback stack |
| :--- | :--- | :--- | :--- |
| **Display / headings / UI buttons / numerals** | `Inter` | 400, 500, 600, 700, 800, 900 | `system-ui, -apple-system, sans-serif` (legacy `sans-serif`) |
| **Body / paragraphs / labels** | `Manrope` | 400, 500, 600, 700 | `system-ui, -apple-system, sans-serif` (legacy `Inter, sans-serif`) |
| **Metadata / mono voice** | `ui-monospace` | system font only | `Menlo, monospace` |

- **Google Fonts URL:** `https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=Manrope:wght@400;500;600;700&display=swap`.
- **Loading pattern (landing + subpages + registration):** preconnect → `<link rel="preload" as="style">` → async stylesheet `media="print" onload="this.media='all'"` → `<noscript>` fallback. No custom font files are self-hosted.
- **404:** loads a reduced set — Inter 600–900, Manrope 400–600.
- **Admin / check-in:** **no Google Fonts link at all**; they rely on `Manrope, Inter, system-ui, sans-serif` locally installed fallbacks. Editorial CSS still requests Manrope/Inter, so rendering depends on system availability there.
- **Mono stack declaration:** `font-family: ui-monospace, Menlo, monospace` — uppercase for labels, normal case for numbers/refs/code.
- **Base:** `html`/`body` Manrope, no global `font-size` override (16 px browser default); `-webkit-font-smoothing: antialiased` on landing/subpage body.

### 4.2 Type roles & scales by layer

| Role | Landing (`framer-redesign.css`) | Editorial subpages (`editorial-subpages.css` + wave 3) | Apps / legacy inline | Legacy Tailwind / charte |
| :--- | :--- | :--- | :--- | :--- |
| **Hero H1** | `.ed-hero-title`: Inter `clamp(2.8rem, 6.8vw, 5.8rem)` / 0.9 / 900 / −0.055em, uppercase, `#fff`; inner `.ed-mask` overflow hidden + `.ed-mask-in` reveal; accent `.ed-shimmer` 2027 | `h1`: Inter `clamp(1.9rem, 3.8vw, 3.1rem)` / 1.02 / 900 / −0.04em, uppercase, `#fff`, max 22ch, margin 16px 0 18px; hackathon hero overrides to `clamp(1.7rem, 3vw, 2.5rem)` | Inline legacy: registration/admin/checkin h1 `clamp(38px, 5vw, 60px)` or `clamp(28px, 5vw, 38px)` at 800–900, overridden by editorial `h1` | `3rem → 4.5rem` / 1.1 / 800–900 (`text-4xl sm:text-5xl lg:text-6xl tracking-tight`) |
| **Hero beacon / meta strip** | `.ed-hero-beacon`: mono 10.5 / 700 / .14em uppercase `#d8e2f0`, 6×14 px, border `rgba(66,213,207,.3)`, blur 10 | `.crumbs`: mono 11 / 700 / .12em uppercase `--ed-ink-muted`; top margin 40; links `--ed-teal-ui` | Legacy `.crumbs`: 13px `#8195af` | Badge / uppercase label `0.875rem` 600 tracking-wider |
| **Hero lead** | `.ed-hero-lead`: `clamp(.98rem, 1.35vw, 1.15rem)` / 1.62 `--sw-ink-2`, max 54ch, centered, margin 18px auto 0; `<strong>` holds the tagline | `.lead`: `clamp(1rem, 1.45vw, 1.18rem)` / 1.7 `--ed-ink-2`, max 68ch, margin 0 0 40px; hackathon hero `.lead` 15px | Legacy `.lead`: 16 / 1.75 `#a5b2c5`, max 760px, overridden | Body lead `1.125rem` / 1.6 |
| **Section kicker** | `.ed-kicker`: mono 11 / 700 / .16em uppercase `--sw-teal-ui` | `.ed-kicker` in wave-3 reused? Subpages use facts/meta labels; wave-3 tags/eyebrows: `.ed-atelier-eyebrow` mono 10.5 / 700 / .14em `--card-accent`, `.ed-hack-tag` mono 10.5 / 700 / .14em teal-ui | `.day .date`: mono 11 / .15em teal-ui (legacy overridden); `.num` card index | — |
| **Section H2** | `.ed-h2`: Inter `clamp(1.75rem, 3.2vw, 2.75rem)` / 1.04 / 900 / −0.04em, `text-wrap: balance`, `#fff` | `body.ed-subpage h2`: Inter `clamp(1.6rem, 3vw, 2.4rem)` / 1.06 / 800 / −0.04em `#fff`; day content h2 `clamp(1.45rem, 2.5vw, 2rem)` | Inline h2 `clamp(26px, 3vw, 34px)` / −0.04em; admin/checkin h2 22px | `2rem → 2.75rem` / 1.2 / 700–800 |
| **Body / paragraph** | `.ed-p`: clamp(1rem, 1.35vw, 1.15rem) / 1.72 `--sw-ink-3`, max 64ch, margin-top 20 | `.ed-day-desc` 14.5 / 1.68 ink-3; `.ed-hack-card p` 13.5 / 1.65; `.ed-hack-faq details p` 14.5 / 1.7 max 72ch; legacy body copy 15 / 1.75 | `.body-text` 15 / 1.75; field hints 14; check-in choices 16 | Body `1rem` / 1.6 |
| **Day big number** | `.ed-day-big-num`: Inter `clamp(3.6rem, 6.4vw, 5.6rem)` / 0.86 / 900 / −0.06em, `rgba(66,213,207,.42)` | Same but `clamp(3.4rem, 6vw, 5rem)`, `rgba(66,213,207,.42)` | — | — |
| **Day / section title (H3)** | `.ed-day-title`: Inter `clamp(1.5rem, 2.8vw, 2.2rem)` / 1.1 / 800 / −0.035em; pillar h3 `clamp(1.6rem, 2.6vw, 2.2rem)` / 800; marquee `clamp(1rem, 2vw, 1.5rem)` / 800 / −0.02em uppercase | `.ed-atelier-title`: `clamp(1.25rem, 2vw, 1.65rem)` / 1.08 / 800 / −0.03em; `.ed-hack-card h3`: Inter 17 / 800; `.ed-hack-faq summary`: Inter 15.5 / 700 | Legacy h3 ~18–22px; day h3 `clamp(22px, 3vw, 30px)` overridden | Subhead `1.25–1.5rem` / 1.3 / 600–700 |
| **Atelier title (landing)** | `clamp(1.35rem, 2.2vw, 1.9rem)` / 1.08 / 800 / −0.035em; `--wide` / `--full`: `clamp(1.6rem, 2.8vw, 2.3rem)` | — | — | H4 / card `1.125rem` / 1.4 / 600 |
| **List / bullet** | `.ed-day-bullets li`: 14 / 1.55 `--sw-ink-2`; `.idx` mono 10.5 / 700 teal-ui; `.ed-ruled-list li`: Inter `clamp(1.05rem, 1.5vw, 1.25rem)` / 700 | `.ed-day-bullets li`: 14 / 1.55; `.idx` mono 10.5 / 700 | `.steps li` 15 / 1.7, `::before` mono counter | — |
| **Atelier desc / card copy** | `.ed-atelier-desc`: 14.5 / 1.62 ink-2 max 52ch | `.ed-atelier-desc`: 14 / 1.58 ink-2 | legacy `.card p` ~14–15 | — |
| **CTA title** | `.ed-cta-title`: Inter `clamp(2.2rem, 5vw, 4.2rem)` / 0.96 / 900 / −0.045em uppercase | — | — | — |
| **FAQ question / answer** | `.ed-faq-btn`: Inter `clamp(1rem, 1.4vw, 1.15rem)` / 700; `.ed-faq-body`: 15 / 1.72 ink-3 max 68ch; `.ed-faq-plus`: mono 20 teal-ui | `.ed-hack-faq summary`: Inter 15.5 / 700, `+` mono 19 teal-ui; answers 14.5 / 1.7 ink-3 max 72ch | FAQ legacy uses h2 `clamp(1.6rem,3vw,2.4rem)` questions + `.lead`-like paragraphs | — |
| **Facts / meta labels** | `.ed-facts dt`: mono 11 / 700 / .1em uppercase muted; `dd` 14 / 700 white, right, max 280px | `.facts li`: 14px, strong mono 10.5 / .14em teal-ui, 20×22 padding, ruled flex strip; `.ed-day-meta-list dt`: mono 10 / 700 / .12em muted; `dd` 12.5 / 700 white | Legacy `.facts li` 14, strong 12 / .12em; admin/checkin `.hint`/`.field-error` 14 | Small / badges `0.875rem` / 1.4 / 600 uppercase |
| **Buttons & inputs** | Primary/outline: Inter 12 / 800 / .1em uppercase, padding 16×28 / 16×26; nav CTA 11 / 800, 40px height | `.btn` override: Inter 12.5 / 800 / .06em uppercase, radius 0; `.btn-big` 15px, 18×24; `.ed-day-link` mono 11 / 700 / .08em uppercase | Inputs: 16px Manrope (check-in raises to **17px** and button text to 16–19px for touch); labels 600 | — |
| **Footer** | `.ed-footer h3`: mono 11 / 700 / .14em uppercase muted; links 14 / `--sw-ink-2`; `.ed-footer-bottom` mono 11 muted | Same system: `.ed-footer h3` 11 / .14em; links 13.5; bottom mono 11; leg width min 1180 | — | — |
| **Admin/check-in inputs/table** | — | editorial overrides table th to mono 10.5 / .14em on `rgba(22,32,54,.65)` | legacy table th 12 / .08em uppercase muted; admin stat value 36 / 800; check-in result h2 30, name 24 / 800, list 17 / 1.7 | — |
| **Modal / command palette** | `.ed-cmdk-input` Manrope 14.5; item 13.5 / 600 ink-2, selected white on teal `.14`; category mono 10 / .1em teal-ui; footer mono 10 | — | — | — |

### 4.3 Typography rules

- **Tracking:** display/headings use negative tracking (`−0.03em` to `−0.06em`); uppercase labels/buttons/kickers use wide positive tracking (`0.06em`–`0.16em`). Never combine uppercase with negative tracking.
- **Line height:** display 0.86–1.08; headings 1.02–1.1; body 1.55–1.75; mono labels ~1.2–1.6.
- **Case:** display/heading H1/H2 on landing and subpage H1 are uppercase; section H2 on subpages are sentence case (not forced uppercase); labels/buttons/kickers/tags/eyebrows/mono metadata are uppercase; body is sentence case.
- **Measure:** 54ch hero lead, 64ch `.ed-p` and day desc, 68ch `.lead`/FAQ body, 72ch hackathon FAQ, 52ch atelier desc, 34ch footer blurb, 280px facts `dd`.
- **Numerals:** ledger and counters use `font-variant-numeric: tabular-nums`; big day numbers use Inter 900 at line-height .86; list indices pad to two digits (`01`, `02`).
- **Mono voice:** reserved for event metadata (dates, venue labels, kickers, indices, references `SLW-2027-XXXXXX`, code/pin inputs, table headers, command palette categories, footer legal/headings). It is never used for paragraph copy.
- **No orphan webfont for mono:** all mono styles reference the system stack `ui-monospace, Menlo, monospace`; do not add a webfont unless the system stack is replaced project-wide.

## 5. Space, Layout & Breakpoints

### 5.1 Containers, gutters & page padding

| Context | Width | Horizontal gutter / padding | Vertical rhythm |
| :--- | :--- | :--- | :--- |
| **Landing `.ed-wrap`** | `max-width: 1240px` | `0 var(--sw-gutter)` = `0 clamp(20px, 4vw, 56px)` | Sections handle their own padding |
| **Landing header inner** | `max-width: 1240px` | `0 var(--sw-gutter)` | Fixed height 60px |
| **Landing subpage editorial header** | `max-width: 1240px` | `0 clamp(20px, 4vw, 56px)` | Fixed 60px; body top padding via `.wrap` |
| **Editorial `.wrap`** (all subpages/apps) | `min(1180px, calc(100% - clamp(32px, 5vw, 72px)))` | Width formula acts as gutter `clamp(32px, 5vw, 72px)`; ≤760 `calc(100% - 32px)` | `padding: 60px 0 56px !important` (clears 60px fixed header) |
| **Editorial footer `.ed-footer-wrap`** | `min(1180px, calc(100% - clamp(32px, 5vw, 72px)))` | Centered | Footer padding 56px 0 32px; `margin-top: 64px` |
| **Landing `.ed-section`** | full bleed, inner `.ed-wrap` | — | `padding: clamp(52px, 6vw, 84px) 0`; `border-bottom: 1px solid line` |
| **Landing `.ed-cta`** | full bleed | — | `padding: clamp(56px, 8vw, 96px) 0` |
| **Landing marquee** | full bleed | — | `padding: 20px 0` |
| **Sponsors strip** | full bleed | — | inline `padding: 56px 0` |
| **Landing hero** | full bleed | content inside `.ed-wrap` | `min-height: min(100svh, 800px)`; `padding: 60px 0 0`; center column `padding: clamp(28px, 4.5vh, 52px) 0 clamp(24px, 4vh, 44px)` |
| **Landing footer** | `.ed-wrap` | gutter | `padding: 64px 0 36px`; bottom bar margin-top 52 / padding-top 24 |
| **Legacy inline `.wrap`** (overridden) | registration 1160 → 1180; admin 1080 → 1180; check-in 760 → 1180; wave-3/legacy 1160 → 1180 | legacy `calc(100% - 64px)` / 32px | legacy `12px 0 48px` or `16px 0 56px`, overridden to `60px 0 56px` on `.ed-subpage .wrap` |

### 5.2 Spacing scale & rhythm

- **Base unit:** 4 px. Practical spacing set in the editorial layer: `2, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 32, 36, 40, 44, 48, 52, 56, 64, 72, 80, 96` (px). Tailwind legacy follows its default 4px scale with charte references `p-2, p-4, p-6, p-8, p-12, p-16, p-20, p-24`.
- **Section internal rhythm (landing):**
  - `.ed-section-top` margin-bottom `clamp(28px, 4vw, 48px)`; heading wrapper to paragraph 20px.
  - Stats strip / pillars top margin 56px.
  - Tabs margin-bottom 24px; day panel internal padding `clamp(24px, 3vw, 38px)`.
  - Atelier grid gap 18px; cards min-height 360px (wide/med 300, third 265, full 240); body padding 26/26/28, full 36×40.
  - Gallery stage gap 14px; thumbs gap 14px, thumb padding 10px, 92px image column.
  - FAQ row padding 22px 0; answer bottom 24px.
  - Footer grid gap 36px (editorial 32px).
- **Editorial subpages:** `.crumbs` margin-top 40; H1 margin 16 0 18; `.lead` margin-bottom 40; `.facts` margin-bottom 48 (+ border box); `h2` margins follow legacy context; wave-3 `.ed-atelier-grid` margin 24px 0 36px gap 16; `.ed-day-panel` margin 0 0 28px; `.ed-day-aside` padding 28; `.ed-day-content` padding 28×32 (mobile 24×20); `.ed-hack-hero` margin 18px 0 36px; `.ed-hack-cards` gap 14 margin 22px 0 18px, card padding 22×24; `.ed-hack-faq` margin 20px 0 36px, summary padding 18px 0.
- **Registration:** `.reg-layout` 178px + minmax(0,1fr), gap 24px; `.reg-section` scroll-margin-top 84px, margin-bottom 20px; `.field` margin-bottom 16px; grids (coords/days/workshops/roster) gap 12–16px; sticky save bar margin-top 20, padding 14px 4px.
- **Admin:** `.cards` auto-fit minmax(180px,1fr) gap 16; `.stat-grid` auto-fit minmax(260px,1fr) gap 16; `.filters` auto-fit minmax(200px,1fr) gap 12; sections h2 margin 32px 0 12px; table cells 10×12.
- **Check-in:** camera wrap margin-bottom 16 / padding 16; result panel padding 22, margin 20px 0; action buttons min-height 52px (editorial square override), gaps 12px; walk-in fields 17px text, mobile-friendly 44px+ targets.

### 5.3 Grid systems

| Component | Desktop grid | Collapse behavior |
| :--- | :--- | :--- |
| **Landing section head** `.ed-section-top` | `0.28fr / 0.72fr`, gap `16px 40px` | 1 column on small (≤820/900 media block) |
| **Stats strip** `.ed-stats-row` | 4 equal columns, ruled | 2 columns; 3rd/4th cells get top border |
| **Vision split** `.ed-vision-split` | `1.3fr / 0.7fr`, gap `40px 56px`, centered | 1 column |
| **Pillars** `.ed-pillars` | 3 equal columns, ruled left borders | 1 column, top borders |
| **Programme tabs** `.ed-tabs` | 4 equal columns | 2 columns (tab line hidden, active underline) |
| **Day panel** `.ed-day-panel` | `0.34fr / 0.66fr` (landing), `0.32fr / 0.68fr` (subpage) | 1 column (aside gets bottom border) |
| **Atelier cards (landing)** `.ed-atelier-grid` | 12 columns, gap 18px; wide = span 7, med = span 5, third = span 4, full = span 12 with internal `0.95fr / 1.05fr` | ≤900: wide/med/third span 6, full 1 col; ≤640: all span 12 |
| **Atelier cards (subpage wave 3)** | 12 columns, gap 16px; wide 7, med 5, third 4, full 12 | ≤980: wide/med/third span 6, full 1 col; ≤640: all span 12 |
| **Audience / why-join split** `.ed-split` | `0.44fr / 0.56fr`, gap `36px 64px`, sticky left `top: 96px` | 1 column, sticky removed |
| **Gallery thumbs** `.ed-gallery-thumbs` | 3 equal columns, each `92px + 1fr` | 1 column; feature goes 16/10, min 240px |
| **Partners** `.ed-partners` | 2 equal columns with vertical rule | ≤560: 1 column, top rule instead |
| **Footer** | landing/staging: `1.4fr 1fr 0.9fr 1fr`, gap 36 (editorial 32) | ≤900: 2 columns; ≤560: 1 column |
| **Hackathon hero** `.ed-hack-hero` | `1.15fr / 0.85fr` | ≤820: 1 column, media top border, min 200px |
| **Hackathon cards** `.ed-hack-cards` | 2 columns; featured spans `1 / -1` | ≤820: 1 column |
| **Registration layout** `.reg-layout` | 178px rail + content, gap 24; hides rail and goes 1 col when rail hidden or narrow | ≤? inline media stacks grids to 1 col and hides `.progress-rail`; manage row wraps |
| **Registration card grids** | `.day-grid`, `.ws-grid`, `.roster-grid` 2 cols; `.coords-grid` 2 cols with `.field-wide` spanning | 1 col on mobile |
| **Admin grids** | auto-fit card/stat/filter grids; tables min-width 760 scroll horizontally; mobile transforms rows to label/value blocks (`td::before` from `data-label`) | ≤ mobile media in inline CSS |
| **Check-in** | single-column operational flow inside 1180 `.wrap`; result panel and forms full width | — |

### 5.4 Breakpoints & responsive tokens

The codebase uses CSS media queries rather than a shared breakpoint variable. Effective breakpoints found:

| Layer | Breakpoints (px) | Main changes |
| :--- | :--- | :--- |
| **Landing (`framer-redesign.css`)** | `min-width: 1180`; max `1060, 994, 965(→820), 900, 880, 860, 820, 720, 680, 600, 560` | ≥1180 shows desktop nav + hides burger/drawer; ≤900 stacks section head, tabs to 2, day panel 1 col, atelier spans 6, footer 2 col, day-aside bottom border; ≤820 marquee/hero compression, split 1 col, sticky off; ≤860/720/680/600/560 progressively compress gallery, partners, footer, hero actions/ledger (ledger 2×2, cells 3+ top border), emblem stage 128px/img 112px, action buttons `flex: 1 1 200px` |
| **Editorial subpages (`editorial-subpages.css`)** | `min-width: 1180`; max `980, 900, 820, 760, 640, 600/560, 560` | ≥1180 desktop nav; ≤980 cards span 6; ≤900 footer 2 col; ≤820 day panel 1 col (originals) + hack hero/cards 1 col; ≤760 `.wrap` = `calc(100% - 32px)`; ≤640 cards span 12; ≤560 facts stack vertically, footer 1 col, partners top-border |
| **Registration legacy + editorial** | inline mobile media (cards stack, rail hidden, summary rows column, coords 1 col); ≤760 wrap width `calc(100% - 32px)` via editorial | Sticky rail disappears on small screens; pills scroll horizontally; day/ws/roster grids single column |
| **Admin / Check-in** | inline mobile media (tables become stacked cards), editorial breakpoints for `.wrap` | Table scroll/stack, filter grids collapse via auto-fit |
| **404** | Tailwind breakpoints `sm:` (640) for text/spacing | Mostly centered single column at all sizes |
| **UI kit / charte** | Tailwind defaults | Static documentation pages |

Important non-media thresholds:
- `header.js` closes the drawer when `window.innerWidth >= 1180`; `app.js` uses `>= 1200` while landing CSS switches to desktop nav at `min-width: 1180` (1 px range drift, §11.1).
- `motion.js` offset for Lenis in-page anchors: **−68 px** (matches drawer top, not the 60 px header height).
- Registration `.section-nav` sticky at `top: 0`; `.progress-rail` sticky at `top: 76px`; `.reg-section` scroll-margin-top 84px.
- Landing `.ed-sticky` top 96px; lightbox body scroll is not locked.

### 5.5 Z-index scale

| Layer | z-index |
| :--- | ---: |
| Landing / editorial section content | auto / 0–4 |
| Active tab visuals / card overlays | 2–4 |
| Sticky save bar / section nav | 20 |
| Scroll-to-top square button `.ed-totop` | 80 |
| Mobile drawer `.ed-drawer` | 95 |
| Fixed header `.ed-header` | 100 |
| Film grain overlay `body::after` | 140 |
| Top progress hairline `.ed-progress` | 150 |
| Lightbox `.sw-lightbox`, skip link `.ed-skip` | 200 |
| Command palette backdrop `.ed-cmdk-backdrop` | 260 |

---

## 6. Shape, Elevation, Rules & Atmosphere

### 6.1 Shape language

- **Editorial layer (landing + subpages + editorial overrides): `border-radius: 0` everywhere.** Buttons, cards, inputs, pills, chips, facts, tabs, panels, nav CTA, status boxes, tables, gallery frames, modal dialog, scroll-to-top, burger, gallery nav buttons are square. Exceptions are functional geometry only: 7 px circular beacon dot, 50% orbit rings/glows, square tab/node/dot markers (border-radius 0), and the hidden native checkbox visuals restyled as square cards.
- **Legacy app residues intentionally or unintentionally still round:** registration avatars (`50%`, 44px; 38px in manage), rail steps dots (25px, 50%), day badges (10px), day check circles (26px, 50%), confirmation icon (56px, 50%), manage/roster/recap/coords cards and warnings (12–16px), leave-gate (12px), test badges/ref chips (6–8px), check-in scanner frame/corners/result icon, result buttons? (editorial `body.ed-subpage .result`, `.btn`, `.search-result` are forced to 0). 404 is forced square on links/buttons via `body.ed-404 a, body.ed-404 button { border-radius: 0 !important }`.
- **Legacy Tailwind / UI kit:** `rounded-xl` 12px buttons, `rounded-2xl` 16px cards/IconBox, `rounded-3xl` 24px containers, `rounded-full` pills/badges — this language is not used by the current editorial pages.
- **Corner & border treatments:** no double borders; ruled grid achieved with `border-left` / `border-top` on siblings (first-child removes it), plus outer 1px top/bottom rules. Inputs square with 1.5px legacy border; focused teal with 3px outer glow ring.
- **Focus corners:** sharp 2px teal outline offset 2px where focus-visible is defined; no rounded focus pills.

### 6.2 Elevation & shadows

| Component | Shadow recipe |
| :--- | :--- |
| **Atelier card (landing)** | Base `inset 0 1px 0 rgba(255,255,255,.06), 0 18px 44px -24px rgba(0,0,0,.85)`; hover `translateY(-4px)`, accent border, `0 28px 64px -26px rgba(0,0,0,.92)` + `0 0 0 1px color-mix(in srgb, var(--card-accent) 28%, transparent)` |
| **Atelier card (subpage)** | Base same inset + `0 18px 44px -24px rgba(0,0,0,.85)`; hover `translateY(-4px)` + `0 28px 64px -26px rgba(0,0,0,.92)` (no outer accent ring) |
| **Day panel (landing)** | `inset 0 1px 0 rgba(255,255,255,.06), 0 28px 70px -28px rgba(0,0,0,.85)` |
| **Day panel (subpage)** | same inset + `0 24px 60px -28px rgba(0,0,0,.85)` |
| **Hackathon hero** | same inset + `0 28px 70px -28px rgba(0,0,0,.85)` |
| **Gallery feature** | `inset 0 1px 0 rgba(255,255,255,.07), 0 32px 80px -28px rgba(0,0,0,.9)`; thumbnail inset top `.05` |
| **Command palette dialog** | `0 36px 90px -20px rgba(0,0,0,.92), inset 0 1px 0 rgba(255,255,255,.07)` |
| **Teal glow accents** | Emblem image `drop-shadow(0 0 24px rgba(66,213,207,.38))`; hero beacon dot `0 0 10px teal-ui`; orbit A dot `0 0 12px teal-ui`; day bullet hover node `0 0 10px rgba(66,213,207,.7)`; active tab dot `0 0 10px rgba(66,213,207,.7)`; tab underline `0 0 14px rgba(66,213,207,.55)`; atelier dot `0 0 10px var(--card-accent)` |
| **Legacy Tailwind** | `shadow-glow-primary` `0 0 25px -5px rgba(37,166,172,.45)`; `glow-accent` `0 0 25px -5px rgba(101,84,184,.45)`; `card-dark` `0 20px 40px -15px rgba(0,0,0,.6)`; `card-light` `0 15px 35px -10px rgba(16,24,40,.08)` |
| **Legacy inline app cards** | Flat borders; 404 CTA still carries `shadow-glow-primary` in class list (only radius overridden) |

### 6.3 Blur, glass & transparency

- **Fixed editorial header:** `rgba(11,19,35,.86)` + `backdrop-filter: blur(14px)`; scrolled state `.96` alpha + border `rgba(66,213,207,.28)`.
- **Hero beacon pill:** `rgba(11,19,35,.76)` + blur 10px, border `rgba(66,213,207,.3)`.
- **Atelier tags:** `rgba(11,19,35,.82)` + blur 10px (landing) / 8px (subpage), border `rgba(255,255,255,.18)`.
- **Gallery HUD pills:** `rgba(11,19,35,.82)` + blur 10px; nav buttons `.85` + blur 8px; white border `.16`–`.20`.
- **Marquee band:** flat `--sw-navy #101828`; footer flat deep; no glass cards.
- **Command palette backdrop:** `rgba(5,9,18,.78)` + blur 12px; dialog flat `#0d1627`.
- **Lightbox:** `rgba(6,10,20,.94)` + blur 12px.
- **Registration sticky bars:** `.section-nav` `rgba(11,20,35,.92)` + blur 6px; `.manage-save-bar` `rgba(11,20,35,.95)` + blur 6px.
- **Legacy registration/admin panels:** `rgba(10,20,36,.7)` fills (flat on editorial bg), overridden day/panel/card/nav to `rgba(13,20,36,.72)` / hover `rgba(22,32,54,.55)` or `.7`.

### 6.4 Borders, rules & shape tokens

| Token / usage | Value |
| :--- | :--- |
| Hairline rule | `1px solid rgba(148,163,184,.19)` (`--sw-line` / `--ed-line`) |
| Strong border | `1px solid rgba(240,244,252,.28)` (`--sw-line-strong`) |
| Card / atelier border | `1px solid rgba(148,163,184,.2)` (landing), same base on subpage; inner row border `rgba(148,163,184,.16)` |
| Accent border | `border-color: var(--card-accent)` on atelier hover; day/focus/hack borders `rgba(66,213,207,.22–.45)` |
| Accent bars | 3px bottom bar on atelier cards (`scaleX(0→1)`), 3px active tab underline (`linear-gradient(90deg,#25a6ac,#42d5cf)`), 3px result/active indicators |
| Top progress | 2px fixed bar `teal-ui`, transform scaleX |
| Timeline line | 1px vertical gradient `rgba(66,213,207,.5) → rgba(69,107,184,.35) → rgba(148,163,184,.15)`; nodes 9×9 px square, 1.5px teal border; hover fill teal-ui |
| Input borders | Legacy 1.5px `#3a5a86` on `#1b2d4a`; focus teal; invalid `#e06c6c`; editorial override radius 0 |
| Divider policy | One rule direction per group; avoid stacked horizontal + vertical borders without a shared outer frame (tabs, facts, footer, stats, pillars, partners, FAQ) |

### 6.5 Atmosphere & texture

- **Film grain:** fixed full-viewport SVG noise (`feTurbulence baseFrequency 0.85`, 3 octaves, 180×180 tile), `pointer-events: none`; opacity .028 landing / .025 subpages; hidden under reduced motion.
- **Architectural grid:** hero only, 64px grid lines at 7% opacity, radial mask; not repeated on subpages.
- **Dot fields:** gallery section and themes (landing) use `.ed-section--dots` 24px radial dots at 14% opacity.
- **Washes:** `.ed-section--wash-blue` (À propos), `.ed-section--wash-violet` (Pratique), plus atelier/day radial teal glaze.
- **Beams:** `.ed-beam` on hero countdown ledger, active programme panel (landing), CTA finale, subpage day panels and hackathon hero. 1.5px gradient line sweeps left→right (-35% → 100%) over 5.5 s with opacity fade, z 4, clipped by `overflow: hidden`.
- **Shimmer:** hero “2027” accent uses gradient text shimmer (110°, 6.5 s linear infinite). Text remains teal when reduced motion disables animation.
- **Spotlight:** pointer-driven `--mx/--my` radial highlight on atelier cards, gallery thumbs, partners (landing). `--card-accent` defaults to teal-ui; card accents range teal/blue-soft/violet-soft/emerald-ish/amber.
- **Button shine:** primary buttons and header CTA have a 115° white streak sweeping across on hover (0.65 s expo).
- **Image sheen:** atelier media gets a diagonal white streak sweep on card hover (0.85 s expo) and image zoom 1.07.
- **Hover micro-motion:** nav underline scaleX .35s expo; ruled list padding-left 14px + teal-ui; pillar/partner hover background `rgba(22,32,54,.55)`; FAQ plus rotates 45°; gallery thumb active bottom bar; tab line translates by 100% per day.

### 6.6 Iconography & imagery

- **Inline SVG icon style:** 24×24 viewBox, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.8"` (component `1.8`/`2`), round caps/joins. Burger path `M4 7h16M4 12h16M4 17h16`; close `m6 6 12 12M18 6 6 18`; search circle `cx=11 cy=11 r=7` + `m20 20-3.5-3.5`; 404 arrow 20×20 stroke 2; check-in/registration checkmarks are text/Unicode glyphs (`✓`, `↗`, `→`, `←`, `↑`, `×`, `+`).
- **No icon library** or icon font; no emoji in shipped UI except glyph symbols.
- **Image framing:** zero radius; images are full-bleed inside cards with navy scrims; gallery images interactive (zoom-in cursor on feature); hero logo `<picture>` WebP/PNG; partner logos normalized height 84; footer logo height 34.
- **Alt text:** informative images carry descriptive French/English alt; background/atmosphere images are `alt=""` + `aria-hidden="true"`; gallery thumbs are buttons with `aria-pressed` and hidden `alt=""` inside while the feature image carries the live alt text.
- **Decorative layers:** gridlines, hero bg overlay, scrims, film grain all `aria-hidden` or `pointer-events: none`.

---

## 7. Motion & Interaction

### 7.1 Motion tokens

| Token / pattern | Value |
| :--- | :--- |
| **Signature ease** | `cubic-bezier(.16, 1, .3, 1)` (`--sw-ease-expo` / `--ed-ease`); GSAP uses `power4.out` (entrance), `power3.out` (reveals/magnetic), `elastic.out(1, .45)` (magnetic release), `none` (scrub) |
| **Fast feedback** | 0.15–0.2 s ease (hover colors, nav, twips) |
| **Standard** | 0.25–0.35 s ease / expo (borders, FAQ plus, gallery thumbs, border beams are 5.5 s loop) |
| **Expressive** | 0.45–0.65 s expo (tab underline, FAQ collapse 0.4 s, card lift 0.45 s, button shine 0.65 s) |
| **Media** | 0.5–0.9 s expo (thumb image 0.5, atelier image 0.9, gallery feature 0.75) |
| **GSAP entrance** | beacon .6 s @ .05; emblem stage .85 s @ .1; masked title `.9 s`, stagger .08 @ .2; lead .65 s @ .38; actions .6 s stagger .08 @ .45; ledger cells .6 s stagger .06 @ .54 |
| **Reveals** | `[data-reveal]` y 26 → 0, opacity 0 → 1, 0.8 s, once, trigger top 88%; groups items .72 s stagger .06, trigger top 85% |
| **Parallax** | Hero bg `yPercent 0→14`, `scale 1→1.07`, scrub across hero; CTA bg `yPercent -8→8`, `scale 1.06→1`; generic `[data-parallax]` amount default 28 (currently no live targets) |
| **Ticker** | 1100 ms, ease-out cubic `1 − (1−p)³`, `requestAnimationFrame`, triggered at IO threshold .35, plays once |
| **Legacy / charte** | 200–300 ms, ease-out / expo; Tailwind `transition` utilities in 404 and kit |

### 7.2 Landing motion engine (`motion.js`, 8 modules)

1. **Scroll chrome:** passive scroll listener toggles `.is-scrolled` on `.ed-header` when `y > 36`; sets progress fill `scaleX(y / (scrollHeight − innerHeight))`.
2. **Lenis smooth scroll:** enabled only when `!prefers-reduced-motion` and `window.Lenis` exists. Config: `duration 1.1`, exponential easing, vertical, `smoothWheel: true`. Synced with GSAP ticker + `ScrollTrigger.update()`, `lagSmoothing(0)`. In-page `a[href^="#"]` clicks are intercepted and `lenis.scrollTo(target, { offset: -68 })`.
3. **GSAP timeline + scrubbed layers:**
   - Entrance timeline targets `.ed-hero-beacon`, `.ed-hero-emblem-stage`, `.ed-mask-in`, `.ed-hero-lead`, `.ed-hero-actions > *`, `.ed-ledger-cell` (values above).
   - ScrollTrigger scrub on `.ed-hero-bg img` and `.ed-cta-bg`.
   - `[data-reveal]` and `[data-reveal-group] [data-reveal-item]` reveals with `clearProps: 'transform,opacity'` after completion.
4. **Magnetic pull:** `[data-magnetic]` elements (3 live: hero primary, header/nav CTA, CTA finale primary) move toward pointer by `factor × offset` (`0.22`, header CTA `0.18`), 0.35 s power3.out; release 0.6 s elastic. Gated by `hover: hover` and no reduced motion.
5. **Spotlight sheen:** pointermove on `.ed-atelier-card, .ed-gthumb, .ed-partner` writes `--mx`/`--my`; CSS radial overlay fades in on hover. Hover + no reduced motion only.
6. **Gallery + lightbox:** thumbnail clicks switch feature image with 120 ms `is-switching` fade (160 ms failsafe), update counter, kicker, title and `aria-pressed`; prev/next wrap; zoom button or feature image opens `#sw-lightbox`; ArrowLeft/Right navigate while open; Escape/backdrop/close button close; no focus trap or scroll lock.
7. **Number ticker:** `[data-ticker]` elements (4 stats: +1000, 4 Jours, 6 Thèmes, 1 Hackathon) animate from 0 to target with prefix/suffix; skipped under reduced motion.
8. **Command palette:** script injects `.ed-cmdk-backdrop` with dialog `role="dialog" aria-modal="true"`, search input, list, footer; localized 12-item index (sections + pages + language switch). `Ctrl/Cmd+K` toggles; arrow keys move `.is-selected`; Enter clicks; Escape/backdrop closes; input focused after 40 ms. Trigger is `[data-cmdk-open]` with `aria-label="Recherche rapide (Ctrl+K)"`. Missing focus trap/return/scroll lock and `aria-expanded` on trigger.

### 7.3 CSS keyframes

| Keyframe | Layer | Definition |
| :--- | :--- | :--- |
| `ed-shimmer-move` | landing | background-position 180% → −60%, 6.5 s linear infinite |
| `ed-beam-run` | landing + subpages | `left: -35% → 100%`, opacity 0 → 1 (15–85%) → 0, 5.5 s ease-in-out infinite |
| `ed-beacon-ping` | landing hero | scale .75 → 2, opacity .9 → 0, 2 s `cubic-bezier(0,0,.2,1)` infinite |
| `ed-orbit-rot` | landing hero | rotate 0 → 360°, 26 s linear infinite (dashed orbit A) |
| `ed-logo-float` | landing hero | translateY 0 → −6px → 0, 6 s ease-in-out infinite |
| `ed-scroll` | landing marquee | translateX 0 → −50%, 28 s linear infinite; pauses on `.ed-marquee:hover` |
| `scan-sweep`, `spin` | check-in inline | Scanner line sweeps 14% → 84% over 2.4 s ease-in-out infinite; loading result icon spins 0.9 s linear infinite (reduced/transitions globally disabled on app pages via rule) |

### 7.4 App controllers & JS behavior

**`app.js` Alpine components**
- `navbar`: `mobileOpen`, `activeSection` from hash; IntersectionObserver on `main section[id]` with `rootMargin: '-20% 0px -65% 0px'` and thresholds `[0, .1, .25, .5]`; picks entry with highest intersection ratio; hashchange updates; resize ≥1200 closes drawer and clears body overflow; watcher locks `body.style.overflow = 'hidden'` when open and width <1200; cleans listeners/observer on destroy.
- `countdown`: target `Date.parse('2027-04-13T14:00:00+00:00')`; defaults `134 / 01 / 45 / 00`; ticks every 1000 ms; zero-padded days/hours/minutes/seconds; clamps all zeros after target.
- `programTabs`: legacy Alpine component (not used by current inline programme object, kept for kit/compat).
- `faqAccordion`: single open item (`activeAccordion = 1`), `toggle(id)` closes if same; landing FAQ uses one-at-a-time accordion.
- `scrollTop`: `visible = window.scrollY > 400` throttled via requestAnimationFrame; `scrollTo({ top: 0, behavior: 'smooth' })`; passive scroll listener removed on destroy.
- **Inline programme state:** 4-day data object, `activeDay = 0`; tab roving tabindex; ArrowRight/Down next, ArrowLeft/Up previous (wrap), no Home/End; clicking day updates panel, pager buttons wrap, tab underline translates `activeDay * 100%`.
- **FAQ semantics:** buttons have `:aria-expanded`; answer wrappers use CSS grid `0fr → 1fr` transition; no `aria-controls` / panel IDs.

**`header.js` (all editorial subpages + registration)**
- `updateScroll`: toggles `.is-scrolled` at `y > 36`; progress fill scaleX. Runs once on load.
- Drawer: burger click toggles `.is-open`, updates `aria-expanded`, locks `body.overflow` when open and width <1180, swaps `[data-icon="open"]` / `[data-icon="close"]` inline SVG display; drawer link click closes; Escape closes; resize ≥1180 auto-closes. Note burger `aria-label` is static "Ouvrir le menu de navigation" and does not switch to "Fermer" when open.
- No focus trap, no `inert` on background, no backdrop element (drawer fills full viewport below top offset).

**`registration.js` (2,521 L, shared FR/EN via `window.SW_STRINGS`)**
- **Validation:** pure helpers at top mirror `api/_lib/validate.js` (field rules, team rules, workshop key omission when options unrendered) and are unit-tested for node tests; client validation fails fast showing every error, server remains authoritative.
- **API contract:**
  - `GET /api/availability` → `{registration_open, workshops:[...]}`
  - `POST /api/register` → 201 `{reference, days, workshops[, team]}`; 200 `{status:'manage_link_sent'}` on duplicate email; 403 `{error:'registration_closed'}`; 422 validation; 429 rate limited
  - `GET/POST /api/manage/:token` → summary/edit; 401/403/422 cases; `POST /api/manage/:token/cancel`
  - `POST /api/resend-qr` → always 200 `{status:'ok'}`
  - `GET /api/config` (Turnstile site key / mode)
- **State model (Direction C):** sticky 5-pill `#section-nav` (Coordonnées, Journées, Ateliers, Équipe, Récap) with `is-active` / `is-complete`; sticky `#progress-rail` with numbered steps and sublabels; `.reg-section` anchors; CSS `:has()` hides Ateliers pill/rail step until Day 2 checked and Équipe until Day 4 checked; scrollspy updates active pill; recap card rows with “Modifier” jumps; coords collapse after valid entry with summary/avatar edit; focus-first-incomplete on failed submit.
- **Fields & dynamic sections:** identity/contact fields (`first_name`, `last_name`, `email`, `phone`, `city`, `profile` chips, `organization`), day checkbox cards (4 hidden checkboxes `day-2027-04-13…16`), workshop AM/PM options rendered from availability + live counts, team size segmented 2/3 + team name + leader + member cards (roster), consent checkbox, recap card, test PIN field, honeypot `.hp`, hidden locale, Turnstile slot, submit button.
- **Panels & manage mode:** pre-opening `#closed-panel` + `#registration-form-wrap[hidden]`; `#manage-identity`, `#manage-team`, `#manage-save-bar` with change diff and leave-team gate; `#manage-danger` two-step cancel confirmation; outcome panels `#confirmation-panel`, `#neutral-panel`, `#cancelled-panel`, `#invalid-link-panel`; `#resend-section` form. Confirmation is by reference + programme only (QR sent by email; no QR shown on page).
- **Security/privacy:** manage token held in memory only and stripped from URL; Turnstile explicit render; localStorage `sw-test-pin` used only for test-mode convenience; 54 `hidden` attributes gate states; `honeypot` visually off-screen.
- **Events:** delegated click/submit/input/change/focusout + DOMContentLoaded; inline field error regions; `aria-invalid`; live regions for async status.

**`admin.js` (1,246 L, FR-only)**
- Auth flow: `GET /api/staff/list`, staff picker, PIN (max 8 digits), `POST /api/staff/login` (200/401/423/429 with lockout copy), `GET /api/staff/me`; views `#login-view`, `#admin-required-view` (check-in role), `#main-view`.
- Endpoints: `/api/admin/stats`, `/api/admin/attendees`, `/api/admin/teams`, `/api/admin/checkins`, `/api/admin/audit`, `/api/admin/anonymize`, `/api/admin/export.csv`, `/api/admin/process-outbox`, `/api/admin/purge-test`, `/api/admin/send-reminders`, `/api/admin/send-announcement`; staff logout/list/me.
- UI behavior: stats cards (`stat-active`, `stat-cancelled`, `stat-teams`, `stat-checkins`, `stat-emails`), include-test toggle (`include_test=1`), day filter pills, panels by day/workshops/check-ins/emails; teams table with search + “Charger plus”; attendees table filters (search, day, status) + pagination; check-ins day select; audit log; action results live regions; announcement CSV file upload; all test rows flagged/dashed and hidden client-side unless toggle on.

**`checkin.js` (1,796 L, FR-only)**
- Auth flow shares `/api/staff/*`; views login/main; day override only honored for admin sessions (`?day=YYYY-MM-DD` rehearsal); otherwise door day is today when an event day.
- **Scan:** camera `#camera-wrap` / `#camera-video` / `#camera-canvas`, `#camera-btn` toggles start/stop, jsQR/barcode loop; QR URL decoded to bare `reference.qr_token`; debounce same code 3 s and block while request in flight; silent ignore for non-check-in QR in camera frame; `POST /api/checkin/scan`.
- **Manual/search:** `#code-input` + `#code-btn` call `/api/checkin/manual` (invalid paste shows invalid panel); `#search-input` queries `/api/checkin/search` with debounce, renders selectable `.search-result` rows.
- **Outcome panel `#result-panel` (`result`, `aria-live`):** unified model for scan/manual/walk-in with kinds `loading`, `welcome`, `already_in`, `wrong_day`, `cancelled`, `invalid`, `network` etc.; actions `Entrée enregistrée — suivant`, `Refuser`, `Autoriser le retour` (`/api/checkin/reentry`), `Inscrire sur place`; beep via Web Audio honoring `localStorage['sw-checkin-sound']`; sound toggle.
- **Walk-in form `#walkin-form`:** `wi-*` fields mirroring registration (identity, contact, profile chips, 4 day checkboxes, team size 2/3 + members, workshops AM/PM, consent), error summary, `POST /api/checkin/walkin` (201 registered / 200 already_registered / 422 errors), returns to scan.
- **App page motion:** inline CSS globally disables transitions and smooth scroll (`*,*::before,*::after{transition:none!important;scroll-behavior:auto!important}`) on registration as well; scanner sweep/spin are effectively suppressed by that rule. No `motion.js`, no Lenis, no GSAP.

### 7.5 Reduced motion coverage

| Layer | Coverage |
| :--- | :--- |
| **Landing CSS** `@media (prefers-reduced-motion: reduce)` | Disables marquee track, shimmer and beam animations; removes transitions on tab line, FAQ wrap, dead `.ed-index-row`; hides film grain. Hover transforms/borders and spotlight CSS remain active. |
| **Landing JS** | `motion.js` reads `prefers-reduced-motion` once at load: skips Lenis, entrance timeline, scroll triggers, magnetic pull, spotlight pointer tracking, ticker. Gallery/lightbox and command palette remain interactive (instant state changes). |
| **Subpage CSS** | Disables **all** transitions and animations for `body.ed-subpage *` and `.ed-beam::before`; 404/editorial only. Header drawer still animates? Its transition is also disabled under reduced motion. |
| **Registration / admin / check-in** | Inline CSS already forces `transition: none !important; scroll-behavior: auto !important` globally on all app pages. |
| **Gaps** | `prefers-reduced-motion` is read only at load in `motion.js` (not reactive); landing hover/spotlight decorative motion is not fully suppressed; command palette and lightbox have no motion-specific handling beyond instant CSS. |

<!-- APPEND -->
