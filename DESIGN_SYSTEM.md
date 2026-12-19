# SOLIWAYS 2027 — Complete Design System Extraction

> **Snapshot:** Verified against the working tree on **2026-12-19 at 15:11 local time** (includes all uncommitted work).
> **Redesign settled:** the working tree was rebuilt concurrently during extraction (14:22–15:05) from a rounded "Framer/bento" iteration into a sharp **"Digitalist Studio Editorial"** (Swiss-editorial) system across both landings and all subpages/apps (`framer-redesign.css`, `editorial-subpages.css`, `motion.js`, `header.js`, regenerated atelier images). The final edits at 15:03–15:05 compacted proportions (1240px container, 60px header, tighter display scales, smaller section rhythm) and updated `index.html`/`en.html` so the atelier-card markup now uses the `.ed-atelier-card--*` modifiers and overlay components already styled in CSS. No mid-flight mismatch remains between landing markup and CSS; residual inconsistencies are listed in §11.2.
> **Relationship to existing docs:** `DESIGN.md` and `.impeccable/design.json` (generated 14:15–14:16, before the redesign) were **left untouched**. They describe a pre-redesign three-dialect system (`.soli-topbar` nav, glowing rounded cards) and contain inaccuracies corrected in §11.1. This document supersedes them.

---

## 0. System at a Glance

| Dimension | Canonical answer (current working tree) |
| :--- | :--- |
| **Brand** | SOLIWAYS 2027 — 4-day IT event & web hackathon, SOLICODE Tanger (Morocco), 13–16 April 2027; official opening 13 April 2027, 14:00 Morocco time (GMT) |
| **Creative North Star** | **"Digitalist Studio Editorial"** — Swiss-editorial architecture over the official palette: flat midnight-navy canvas, hairline ruled grids, square corners (radius 0), monumental uppercase Inter 900, monospace metadata, teal signal accents, no glass/glow decoration on the landing |
| **Default mode** | Dark only (`color-scheme: dark`); light tokens exist in Tailwind/charte but no shipped page renders light |
| **Display font** | `Inter` (400–900); landings H1 900 uppercase, H2 900, subpage H1 900 uppercase |
| **Body / UI font** | `Manrope` (400–700) |
| **Mono font** | `ui-monospace, Menlo, monospace` — first-class editorial voice: kickers, ledgers, labels, marquee separators, gallery captions, FAQ plus, footer headings |
| **Brand teal ladder** | `#25A6AC` (token/scrollbar/brand) → `#42D5CF` (luminous UI signal) → `#0E7C82` / `#0B6B72` (white-text CTA) |
| **Canvas** | Landing `#0B1323` · alt sections `#0D1424` · footer `#0B101C` · marquee `#101828` · emblem box `#162036` · subpages/apps `#0B1323` (flat, via override) |
| **Signature geometry** | **Square corners** on the landing, subpages, apps, inputs, buttons, chips, panels (editorial override), lightbox, back-to-top; 1px hairline rules in `rgba(148,163,184,.2)`; 3px teal underline/marquee/rule accents |
| **Signature motion** | Hairline scroll-progress bar, editorial header scroll state, masked hero line reveal, Lenis inertial scroll, GSAP scrub parallax (hero/CTA/gallery), ScrollTrigger reveals, magnetic primary buttons, 28s kinetic marquee, sliding day-tab underline, grid-rows FAQ, lightbox |
| **Imagery** | `hero-kinetic-bg.jpg`, `cta-aurora-bg.jpg`, 6 AI-generated atelier JPGs (`atelier-*.jpg`, 1344×756), past-edition gallery photos, partner logos, dark emblem |
| **Implementation layers** | 5 layers (see §1.4): Tailwind canonical tokens + UI kit · Digitalist editorial landing (`.ed-*` in `framer-redesign.css` + `motion.js`) · shared editorial subpage override (`editorial-subpages.css` + `header.js` over retained inline CSS) · apps under the same override · Tailwind-CDN UI kit |

---

## 1. Source Map & Inventory

### 1.1 Design source artifacts

| File | Role |
| :--- | :--- |
| `SOLIWAY Futuristic Brand and Website Guide (1).png` | Original visual brand guide: 5 swatches, Inter/Manrope pairing, circuit/gradient/texture motifs, 6 line icons, button/card specs, mockups |
| `frontend/ui-kit/charte-graphique/charte.md` | Written charte: 14 color tokens + 4 semantic, contrast claims, type scale, 4px spacing, radii, shadows, motion (pre-redesign) |
| `frontend/ui-kit/charte-graphique/index.html` | Rendered dark style guide (Tailwind CDN, "soliway" wordmark) — still shows rounded glowing components |
| `frontend/ui-kit/components-manifest.yaml` | 22-component inventory (4 atoms, 7 molecules, 10 organisms, 1 layout), all `status: validated` |
| `frontend/ui-kit/**/*.html` | 24 files: catalog index, charte page, 22 standalone previews (Tailwind CDN + duplicated inline config) |
| `frontend/tailwind.config.js` | Canonical Tailwind token extensions (colors, fonts, shadows, radii) |
| `DESIGN.md`, `.impeccable/design.json` | Earlier machine/human extraction (three-dialect, pre-redesign); untouched, stale |
| `soliway_contenu_site.md`, `soliway-web/docs/{brief,content-architecture,wireframes}.md`, `frontend/llms.txt`, `prompt.md` | Content, IA, wireframe and entity-fact references |
| `AUDIT_REPORT.md`, `SEO_AUDIT_REPORT.md`, `PHASE_*_REPORT.md` | Engineering/SEO history (context only) |

### 1.2 Runtime CSS / JS / assets (current sizes)

| File | Size | Purpose |
| :--- | :--- | :--- |
| `frontend/assets/css/input.css` | 4.6 KB / 63 lines | Tailwind source: base layers (`[x-cloak]`, smooth scroll, reduced-motion reset) + legacy `.soli-*` navbar CSS (unchanged) |
| `frontend/assets/css/app.css` | 45.6 KB | Compiled Tailwind output; loaded by landings (reset/base), subpages, apps, 404, UI-kit? (UI kit uses CDN instead) |
| `frontend/assets/css/framer-redesign.css` | **32.8 KB / 1345 lines** (retuned 15:05:21) | **Digitalist Studio Editorial landing system** — 109 `.ed-*`/`.sw-*` class names (1 dead: `.ed-index-row`); file name retained from the earlier Framer iteration but content is Swiss-editorial |
| `frontend/assets/css/editorial-subpages.css` | **14.7 KB / 545 lines** (new 14:46:09, retuned 15:05:21) | **Shared editorial override layer** for 21 pages (`body.ed-subpage`, `body.ed-404`): editorial `.ed-header`/drawer/progress, zero-radius `!important` overrides, mono labels, flat `#0B1323` ground |
| `frontend/assets/js/app.js` | 3.8 KB / 116 lines | Alpine components: `navbar`, `countdown`, `programTabs` (unused), `faqAccordion`, `scrollTop` (unchanged) |
| `frontend/assets/js/motion.js` | **6.8 KB / 209 lines** (rewritten 14:37) | Landing motion engine: header scroll state + progress, Lenis, GSAP hero timeline/scrub parallax/reveals, magnetic buttons, lightbox |
| `frontend/assets/js/header.js` | **1.9 KB / 49 lines** (new 14:46:09) | Plain-JS editorial header controller for subpages + registration (progress rail, `.is-scrolled`, mobile drawer, Escape, resize ≥1180) |
| `frontend/assets/js/vendor/gsap.min.js` / `ScrollTrigger.min.js` / `lenis.min.js` | 72 / 44 / 14 KB | Vendored GSAP 3.12.7, ScrollTrigger, Lenis 1.1.20 (loaded deferred on landings only) |
| `frontend/assets/js/registration.js` / `admin.js` / `checkin.js` | 95 / 42 / 66 KB | Operational app logic (unchanged; renders existing CSS classes, no inline colors) |
| `frontend/assets/js/vendor/{jsQR,qrcode}.js` | 268 / 59 KB | Check-in QR decoding & QR generation |

### 1.3 Page inventory (23 shipped HTML + 24 UI-kit HTML = 47 total)

| Group | Pages | Styling layer(s) |
| :--- | :--- | :--- |
| **Landings (2)** | `index.html` (FR), `en.html` (EN) | `app.css` (reset/base) + `framer-redesign.css`; body `.ed-body`; Alpine 3.14.3 + `app.js`; GSAP/ScrollTrigger/Lenis + `motion.js`; Google Fonts async. 134 distinct class tokens per page, 42 (FR) / 41 (EN) inline `style` attributes, no Tailwind utilities in body, no `<style>` blocks |
| **404** | `404.html` | `app.css` Tailwind utilities + `editorial-subpages.css`; body `.ed-404` (flat `#0B1323`, Manrope, square links/buttons; gradient numeral, blur blob and `rounded-xl` CTA markup retained) |
| **FR editorial subpages (8)** | `programme.html`, `themes.html`, `hackathon.html`, `ateliers.html`, `intervenants.html`, `editions-precedentes.html`, `contact.html`, `faq.html` | Legacy inline `<style>` base (~35 lines) + `app.css` + **`editorial-subpages.css`**; body `.ed-subpage`; new `.ed-header`/drawer markup; `header.js` |
| **EN editorial subpages (8)** | `en/programme.html`, `en/themes.html`, `en/hackathon.html`, `en/workshops.html`, `en/speakers.html`, `en/past-editions.html`, `en/contact.html`, `en/faq.html` | Same editorial subpage stack |
| **Registration (2)** | `inscription.html`, `en/registration.html` | Legacy inline `<style>` base (~195 lines) + `app.css` + `editorial-subpages.css`; body `.ed-subpage`; new `.ed-header`/drawer; `header.js`; Google Fonts; `registration.js` |
| **Admin (1)** | `admin.html` | Legacy inline `<style>` (~91 lines) + `app.css` + `editorial-subpages.css`; body `.ed-subpage`; **keeps old `.site-header`**; **no Google Fonts**; `admin.js` |
| **Door check-in (1)** | `checkin.html` | Legacy inline `<style>` (~129 lines) + `app.css` + `editorial-subpages.css`; body `.ed-subpage`; **keeps old `.site-header`**; **no Google Fonts**; `checkin.js` + jsQR |
| **UI kit (24)** | `ui-kit/index.html`, `ui-kit/charte-graphique/index.html`, 22 previews | Tailwind CDN + per-file inline config; Google Fonts; Alpine on interactive previews; untouched by editorial redesign |

### 1.4 The five implementation layers

1. **Canonical Tailwind token layer** — `tailwind.config.js`, `input.css`, `charte.md`, brand guide PNG. Defines `primary #25A6AC`, `secondary #456BB8`, `accent #6554B8`, `dark.*`, `surface.*`, fonts, 4 shadows, radii `2xl:16px`/`3xl:24px`; owns legacy `.soli-*` navbar CSS (now only used by UI-kit Navbar preview).
2. **Digitalist editorial landing layer (live FR + EN)** — `framer-redesign.css` (`.ed-*`, `.sw-lightbox*`) + `motion.js` + Alpine `app.js` + GSAP/Lenis. Flat navy canvas, hairline rules, square geometry, Inter 900 uppercase display + monospace metadata.
3. **Editorial subpage override layer** — `editorial-subpages.css` + `header.js` + `.ed-header`/drawer markup. Applies over the **retained legacy inline `<style>` base** in every subpage/registration/admin/check-in/404, using `!important` overrides scoped to `body.ed-subpage` / `body.ed-404`.
4. **Operational app pages** — registration, admin, check-in. Same legacy app CSS/markup/JS (`.field`, `.btn`, `.chip`, `.card`, `.table-wrap`, `.result`, scanner) now restyled by layer 3 (square corners, uppercase Inter buttons, mono table headers, flat canvas, widened `.wrap`).
5. **UI-kit / style-guide layer** — standalone Tailwind-CDN previews & charte page (`#0b101c` / `#070b14`, rounded glowing dark components, legacy navbar & program previews).

---

## 2. Brand Foundations

### 2.1 Identity, naming, taglines

| Item | Value / occurrence |
| :--- | :--- |
| Official event name | **SOLIWAYS 2027** (always uppercase in UI; short "SOLIWAYS") |
| Naming drift | Brand-guide PNG title "SOLIWAY"; charte header wordmark "soliway"; domain/mail `soli-ways.online` |
| Landing hero meta (FR) | `13 — 16 AVRIL 2027 · SOLICODE, TANGER` / `THE WAY TO SUCCESS • VOTRE FUTUR COMMENCE ICI` |
| Landing hero meta (EN) | `APRIL 13–16, 2027 · SOLICODE, TANGIER` / `THE WAY TO SUCCESS • YOUR FUTURE STARTS HERE` |
| Landing hero H1 | FR `SOLIWAYS` / `2027 / TANGER` (2027 in `#42D5CF`); EN `SOLIWAYS` / `2027 / TANGIER` |
| Hero lead | FR `<strong>Apprendre. Échanger. Créer.</strong> — SOLIWAYS 2027 se tient à SOLICODE, Tanger, du 13 au 16 avril…` (EN equivalent: `Learn. Connect. Build.`) |
| Section kickers | Numbered monospace markers: `01 — À propos`, `02 — Programme`, `03 — Domaines`, `04 — Public concerné`, `05 — Pourquoi participer`, `06 — Galerie`, `07 — Partenaires`, `08 — Sponsors`, `09 — Inscriptions · Ouverture le 20 mars 2027`, `10 — Infos & FAQ` |
| Footer wordmark line | `© 2027 SOLIWAYS — Tous droits réservés. · Powered by Aura-Soli Team` (FR; EN equivalent) |
| Contact | `soli-ways@soli-ways.online` · Instagram `@soli_ways` |
| Emotional attributes | Editorial, architectural, confident, technical, institutional yet energetic; high-tech minimalism |

### 2.2 Event facts (content invariants used across UI/JSON-LD/FAQ)

- Dates: **13–16 April 2027** (4 days); opening **13 April 2027, 14:00 Morocco time (GMT)**; countdown target `2027-04-13T14:00:00+00:00`, static placeholders `134 / 01 / 45 / 00`.
- Venue: **SOLICODE, Tanger, Maroc** (partner + venue); partner **Artvot**.
- Audience: lycéens, students, beginners, developers, AI/tech enthusiasts, freelancers, companies.
- Program: Day 1 (13 Apr) opening & networking; Day 2 (14 Apr) six thematic workshops + Forum Emploi & Stage; Day 3 (15 Apr) meetups, speakers & conferences; Day 4 (16 Apr) web hackathon ("From Ideas to Solutions", teams of 2–3 pre-registered by leader, jury, prizes).
- 6 themes: Développement Web · Intelligence Artificielle · AI Agents · Cybersécurité · Freelance & Entrepreneuriat IT · AI Automation — n8n.
- Registration opens **20 March 2027**; no fee published; official link published then. Social proof: **+1000** previous participants.
- Editorial pages: `/programme`, `/themes`, `/hackathon`, `/ateliers`, `/intervenants`, `/editions-precedentes`, `/contact`, `/faq`, `/inscription` (+ `/en/*`).

### 2.3 Visual motifs (brand guide + current implementation)

- **Swiss-editorial grid / ruled ledger** — 1px horizontal & vertical rules (`rgba(148,163,184,.2)`) dividing every section, list, stat, tab, footer; column grids with border-left dividers; zero border-radius.
- **Monospace instrumentation** — `ui-monospace` kickers, numbers, section indices `01 /`, ledger labels, gallery `[+]` markers, footer headings.
- **Monumental typography** — uppercase Inter 900, tight tracking (−0.035 to −0.06em), display line-height 0.86–1.08; masked lines reveal upward on load.
- **Teal signal on navy** — `#42D5CF` accent spans (`2027`, stats, kickers, active states, hover rules, arrow fills, CTA title highlight) over `#0B1323` / `#0D1424`.
- **Numbering motif** — `01`–`10` sections, `01 /` pillars, day numbers `01`–`04`, badge numbers, bullet indices, atelier numbers `01`–`06`.
- **Kinetic editorial marquee** — uppercase Inter 800 theme names separated by teal `/`, infinite scroll.
- **Editorial contact-sheet gallery** — asymmetric 12-col (7/5) framed shots, captions with `[+]`, lightbox.
- **Atelier photography** — full-bleed 16:9-ish AI-generated tech images with dark navy gradient scrim, top-left mono tag with accent square dot, top-right arrow chip, per-theme accent colors (`#42d5cf`, `#7ea4e8`, `#a78bfa`, `#34d399`, `#ffd98a`) on an asymmetric 12-col grid.
- **Legacy motifs (still in UI kit / charte / older inline bases)** — circuit SVG patterns, neon glows, gradient text, glass pills, rounded bento cards; superseded on live pages.

### 2.4 Brand asset inventory (`frontend/assets/img/`)

| Asset | Dimensions / size | Usage |
| :--- | :--- | :--- |
| `logo-nav-dark.png` | 193×48 | Landing header brand (30px tall), subpage/registration editorial header brand (30px), landing footer (34px inline), 404 header (`h-9`) |
| `logo-darkmode.png` / `.webp` | 386×730 (markup declares 326×616) | Landing About emblem box (180px tall, drop-shadow `0 0 24px rgba(37,166,172,.35)`) |
| `logo.png` | 1024×1024 | PWA manifest icon, JSON-LD logo |
| `logo-s.png` / `logo-s-dark.png` | 366×343 | Favicon, apple-touch-icon, admin/checkin `.site-header` brand (30px via editorial override) |
| `logo-icon.png` | 367×344 | Icon mark |
| `logo-transparent.png` | 386×730 | Transparent emblem variant |
| `logo-tagline(.dark).png`, `logo-wordmark(.dark).png` | 317×87 / 377×82 | Legacy lockups (UI kit/OG) |
| `og-soliways-2027.png` / `.svg` | 1200×630 | Open Graph / social card |
| `hero-kinetic-bg.jpg` | 1344×756, ~456 KB (markup declares 1600×900) | Landing hero backdrop (object-position 75% center, opacity .42, two-layer navy scrim, GSAP scrub) |
| `cta-aurora-bg.jpg` | 1344×756, ~414 KB (markup declares 1600×900) | Landing CTA finale background (opacity .45, gradient scrim, GSAP scrub) |
| `atelier-web.jpg`, `atelier-ai.jpg`, `atelier-agents.jpg` | 1344×756, ~485 / 644 / 473 KB (**regenerated 14:52–14:53**) | Theme cards 01–03 (Web, IA, AI Agents); markup declares 1600×900 |
| `atelier-cyber.jpg`, `atelier-freelance.jpg`, `atelier-n8n.jpg` | 1344×756, ~459 / 454 / 420 KB (older batch 14:41–14:42) | Theme cards 04–06 (Cybersécurité, Freelance, n8n); markup declares 1600×900 |
| `gallery-1.webp` / `gallery-2.webp` / `gallery-3.webp` | 64 / 101 / 139 KB | Lightbox full-size images |
| `soliH1 (2).jfif` / `(3).jfif` / `(4).jfif` | 1031×864 / 1280×853 / 1600×1200 | `<picture>` fallbacks for gallery |
| `solicode_tanger_cover.png` / `.webp` | 2010×500 | SOLICODE Tanger partner logo |
| `artvot-logo.png` / `.webp` | 926×768 | Artvot partner logo |

Notes: there is no `<link rel="preload">` for the hero image; hero uses plain `<img decoding="async">` (eager) and CTA/gallery/partner/atelier images use `loading="lazy" decoding="async"`. New atelier images and hero/CTA images are used only on the two landing pages (atelier images are not used on `ateliers.html` / `en/workshops.html`). Hero, CTA and atelier `<img>` tags declare `width="1600" height="900"` while the actual files are 1344×756 (same 16:9 ratio, so no layout shift, but the intrinsic-size hint is inaccurate).

---

## 3. Color System

### 3.1 Canonical brand palette (`tailwind.config.js` + `charte.md` + brand guide)

| Token | Hex | Hover / variants | Role |
| :--- | :--- | :--- | :--- |
| `primary` (Turquoise Brand) | `#25A6AC` | hover `#1E878C` · light `#E6F6F7` · glow `rgba(37,166,172,.35)` | Canonical brand token, scrollbar thumb, legacy UI kit/charte/Tailwind accents |
| `secondary` (Bleu Digital) | `#456BB8` | hover `#365696` · light `#EEF2FA` · soft `#7EA4E8` | Supporting blue; landing stat/theme accent uses `#7EA4E8` |
| `accent` (Violet Innovation) | `#6554B8` | hover `#52429C` · light `#F1EFFB` · soft `#A78BFA` | Supporting violet; landing stat/theme accent uses `#A78BFA` |
| `dark` (Bleu Nuit) | `#101828` | — | Brand navy; landing marquee background; secondary button text; charte |
| `dark.surface` | `#162036` | — | Elevated surface (landing emblem box, legacy cards) |
| `dark.card` | `#1A2640` | — | Legacy hover cards (not used in editorial layer) |
| `dark.border` | `#22314E` | — | Legacy borders (editorial uses alpha slate rules instead) |
| `surface.light` | `#FFFFFF` | — | Light cards / secondary white button |
| `surface.muted` | `#F5F8FC` | — | Light background (charte only) |
| Light text tokens (charte) | `#101828` / `#475569` | — | Light-mode pair (no shipped light page) |
| Dark text tokens (charte) | `#FFFFFF` / `#94A3B8` | — | Charte legacy; live editorial ramp is §3.4 |
| `border-light` | `#E2E8F0` | — | Light borders |
| Semantic (charte) | success `#10B981` · warning `#F59E0B` · danger `#EF4444` · info `#25A6AC` | — | Status |

### 3.2 Editorial landing tokens (`framer-redesign.css :root`) and subpage tokens (`editorial-subpages.css :root`)

The two stylesheets mirror the same values under different prefixes (`--sw-*` for landing, `--ed-*` for subpages/apps):

| Landing token (`--sw-*`) | Subpage token (`--ed-*`) | Value | Role |
| :--- | :--- | :--- | :--- |
| `--sw-bg` | `--ed-bg` | `#0B1323` | Canvas (landing) / forced flat body bg on subpages & apps |
| `--sw-bg-alt` | `--ed-bg-alt` | `#0D1424` | `.ed-section--alt` background |
| `--sw-bg-deep` | `--ed-bg-deep` | `#0B101C` | Landing footer, gallery figure bg |
| `--sw-surface` | `--ed-surface` | `#162036` | Emblem box background |
| `--sw-navy` | — | `#101828` | Marquee band |
| `--sw-line` | `--ed-line` | `rgba(148,163,184,0.2)` | Structural hairline (all rules/borders) |
| `--sw-line-strong` | `--ed-line-strong` | `rgba(240,244,252,0.28)` | Outline button border, lightbox border, focus-adjacent borders |
| `--sw-teal` | `--ed-teal` | `#25A6AC` | Brand teal (scrollbar, token parity) |
| `--sw-teal-ui` | `--ed-teal-ui` | `#42D5CF` | Luminous UI signal: kickers, active nav underline, selected tab line, numbers, progress fill, highlights |
| `--sw-teal-cta` | `--ed-teal-cta` | `#0E7C82` | White-text CTA/button fill, header CTA, skip link |
| `--sw-teal-cta-hover` | `--ed-teal-cta-hover` | `#0B6B72` | CTA hover |
| `--sw-blue` / `--sw-blue-soft` | `--ed-blue-soft` | `#456BB8` / `#7EA4E8` | Blue semantic accent (soft used as text) |
| `--sw-violet` / `--sw-violet-soft` | `--ed-violet-soft` | `#6554B8` / `#A78BFA` | Violet semantic accent (soft used as text) |
| `--sw-amber` | `--ed-amber` | `#FFD98A` | Warning / registration-notice accent |
| `--sw-emerald` | — | `#10B981` | Success accent |
| `--sw-ink` | `--ed-ink` | `#F0F4FC` | Primary ink (body base) |
| `--sw-ink-2` | `--ed-ink-2` | `#C7D2E2` | Secondary ink (nav, hero meta, leads, marquee, gallery captions, outline quote) |
| `--sw-ink-3` | `--ed-ink-3` | `#A5B2C5` | Body paragraph ink (`ed-p`, FAQ bodies, atelier copy in legacy markup) |
| `--sw-ink-muted` | `--ed-ink-muted` | `#91A2B8` | Muted mono labels (ledger labels, tabs, footer headings, facts dt) |
| `--sw-ease-expo` | `--ed-ease` | `cubic-bezier(0.16,1,0.3,1)` | Primary easing |
| `--sw-gutter` | — | `clamp(20px, 4vw, 56px)` | Landing horizontal gutter / header inner padding |

**Subpage-only extras:** `body.ed-subpage` forces `background: var(--ed-bg) !important` (`#0B1323`), `color: var(--ed-ink) !important`, `font-family: 'Manrope', system-ui, -apple-system, sans-serif !important`. Editorial override colors: `rgba(13,20,36,.72)` panel/card fill; hover `rgba(22,32,54,.55)`; note fill `rgba(21,50,67,.42)` with border `rgba(66,213,207,.38)` and 3px left border `--ed-teal-ui`; table `th` background `rgba(22,32,54,.65)`; `.section-nav` `rgba(11,19,35,.94)`.

**Hard-coded literals in landing markup/CSS beyond tokens:** `#FFFFFF` (titles/buttons), `#0B1323` (outline-button hover ink), `#06222A` (selection ink, atelier arrow hover ink, totop hover ink), `#080F1D` (atelier card base), `#475569` (language `/` separator, inline), `#7EA4E8`, `#A78BFA`, `#FFD98A`, `#34D399`, `#42D5CF`, `#C7D2E2`, `#91A2B8` repeated in inline `style` attributes (42 on FR, 41 on EN).

### 3.3 Legacy inline tokens still present under the editorial override

Subpage/registration inline `<style>` still declares `:root { color-scheme: dark; --line:#20334A; --muted:#91A2B8; --white:#F0F4FC; --teal:#42D5CF; }` and app pages add `--amber:#FFD98A; --error:#FF9C9C; --navy:#0B1423; --input-bg:#1B2D4A; --input-line:#3A5A86`. Because `editorial-subpages.css` is loaded last and uses `!important` + higher specificity for layout/typography/surfaces, most legacy color usages are no longer visible on subpages/apps except where not overridden (e.g., input fills `#1B2D4A` with `#3A5A86` border remain, just square-cornered; error states `#E06C6C`/`#FF9C9C`/`#FFD7D7`; status chip tints; scanner `.result` tone fills/borders remain, square-cornered).

### 3.4 Consolidated palette by role

**Teal family**

| Hex | Role / where |
| :--- | :--- |
| `#25A6AC` | Brand token, scrollbar thumb/track accent, UI-kit/legacy |
| `#1E878C` | Legacy `primary.hover` (UI kit only) |
| `#0E7C82` | White-text CTA fill: `.ed-nav-btn`, `.ed-btn-primary`, `.ed-skip`, subpage `.ed-drawer-cta`, 404 CTA, legacy `.soli-registration` replacement rationale |
| `#0B6B72` | CTA hover |
| `#42D5CF` | Luminous signal: kickers, `2027` / CTA title accents, stat colors, marquee separators, active/hover underlines, plus/arrow accents, selection background, `.ed-totop` hover fill; legacy `--teal` on app pills (`#42D5CF` bg + `#06222A` ink) |
| `#06222A` | Ink on `#42D5CF` (selection, totop hover, atelier arrow hover, app buttons) |
| `#67E8F9` | Old countdown seconds color — no longer used |
| `#68D4D0`, `#65D7DD`, `#3FD6C4` | Legacy inline/UI-kit-only teals |

**Blue / violet / status accents**

| Hex | Role |
| :--- | :--- |
| `#456BB8` / `#6554B8` | Brand blue / violet tokens (gradients, legacy, UI kit) |
| `#7EA4E8` | Blue text/highlight on dark: "6 Thèmes" stat, Vision kicker, pillar 02 index, atelier 02, section kickers on hover/emphasis |
| `#A78BFA` | Violet text/highlight: "1 Hackathon" stat, pillar 03 index, atelier 03, Sponsors kicker |
| `#34D399` | Emerald highlight: atelier 04 (Cybersécurité) accent |
| `#FFD98A` | Amber: registration notice dd, atelier 05 accent, `.ed-amber` |
| Success/Warning/Danger (apps/charte) | `#10B981` / `#F59E0B` / `#EF4444` (charte) · app status tones §3.5 |

**Grounds & surfaces**

| Hex | Where |
| :--- | :--- |
| `#0B1323` | Landing canvas; `body.ed-subpage` forced background; 404 override background; PWA `theme_color`/`background_color` |
| `#0D1424` | Alt sections on landing (`#programme`, `#equipe`, `#galerie`, `#sponsors`) |
| `#0B101C` | Landing footer; gallery figure fill; UI-kit previews; 404 legacy utility body |
| `#101828` | Brand navy; marquee band; secondary-button ink |
| `#162036` | Emblem box surface (`.ed-emblem-box`); charte `dark-surface` (lightbox close button uses `--sw-bg`) |
| `#080F1D` | Atelier card base (new CSS) |
| `#070B14` | UI-kit catalog shell body |
| `#0B1423` / `#0D182A` / `#0A1423` / `#102635` | Legacy inline app/subpage gradients (now hidden by `body.ed-subpage` flat override, still in inline CSS) |
| `rgba(11,19,35,.86→.96)` | Landing header bar (`.86` top → `.96` when `.is-scrolled`) |
| `rgba(11,19,35,.82–.84)` | Atelier tags/arrow chips |
| `#0F172A` | Legacy `.soli-topbar` fill (UI-kit Navbar preview only) |

**Lines & borders**

| Value | Use |
| :--- | :--- |
| `rgba(148,163,184,.2)` | Editorial structural rule (landing + subpages/apps) |
| `rgba(240,244,252,.28)` | Strong outline (outline buttons, lightbox image/close, atelier badge) |
| `rgba(148,163,184,.16)` / `rgba(255,255,255,.18)` | Atelier full-card media divider / atelier tag & arrow borders |
| `rgba(66,213,207,.28–.45)` | Teal states: scrolled header border, outline-button primary border, focus/active accents, `.ed-totop` border, table/note borders |
| `#20334A` | Legacy inline `--line` (overridden on landmark components, still in unused legacy rules) |
| `#3A5A86` / `#42D5CF` | App input border / input focus |
| `#22314E` | Tailwind `dark-border` (legacy/404) |
| `rgba(6,10,20,.94)` | Lightbox backdrop (plus `blur(12px)`) |

**Text ramp on dark**

| Value | Role |
| :--- | :--- |
| `#FFFFFF` | Landing headings, tab/date selected text, stat numerals, outline quote hover, facts dd, FAQ questions, footer hover |
| `#F0F4FC` | `--sw-ink` / `--ed-ink`: base body ink, landing drawer links, hero accents |
| `#C7D2E2` | `--sw-ink-2`: nav links, hero meta/lead, marquee items, gallery captions, atelier descriptions, footer links & paragraph, day-panel bullets, subpage leads & facts values (tab buttons default to `--sw-ink-muted`) |
| `#A5B2C5` | `--sw-ink-3`: section paragraphs, FAQ bodies, legacy body copy |
| `#91A2B8` | `--sw-ink-muted` / `--ed-ink-muted`: header lang inactive, ledger labels, stat captions, tab buttons, footer headings/bottom, footer description inline |
| `#475569` | Inline language `/` separator only (decorative, 2.45:1) |
| `#8195AF`, `#94A3B8` | Legacy subpage footer / charte muted (old inline CSS) |

### 3.5 App status / semantic tones (retained under square override)

| Meaning | Text | Border / solid | Fill / tint |
| :--- | :--- | :--- | :--- |
| Success / welcome | `#9FE8C0`, team `#A8ECE9` | `#2FAE6E`, `#24586A`, `#10B981` | `rgba(29,122,79,.22–.3)`, `rgba(66,213,207,.18)` |
| Warning / entered / test | `#FFD98A` | `#E0B46C` / `#E0A53C` / `#6A5A24` | `rgba(176,116,16,.22–.3)`, solid `#E0B46C` + ink `#3A2A00` |
| Danger / wrong / cancelled | `#FF9C9C`, `#FFB3B3`, `#FFD7D7` (summary) | `#E06C6C`, `#6A2424` | `rgba(160,32,32,.22–.3)`, `rgba(224,108,108,.12)` |
| Neutral / network | `#C7D2E2`, `#91A2B8` | `#91A2B8` | `rgba(120,130,145,.2)` |
| App form specifics | `#F0F4FC` text, `#8FA6C4` placeholder, `#7D90AB` disabled | `#3A5A86` input border, `#E06C6C` error border | `#1B2D4A` input fill, `#121E31` disabled fill, `#2A3F5C` disabled border; focus `#42D5CF` + `0 0 0 3px rgba(66,213,207,.25)` |

### 3.6 Gradients

| Name | Definition | Where |
| :--- | :--- | :--- |
| Hero scrim (over image) | `linear-gradient(180deg, rgba(11,19,35,.85) 0%, rgba(11,19,35,.55) 45%, rgba(11,19,35,.96) 100%)` + `linear-gradient(90deg, rgba(11,19,35,.95) 0%, rgba(11,19,35,.65) 55%, rgba(11,19,35,.35) 100%)` | `.ed-hero-bg::after` |
| CTA scrim | `linear-gradient(180deg, rgba(11,19,35,.88), rgba(11,19,35,.55), rgba(11,19,35,.94))` | `.ed-cta::after` |
| Atelier scrim (live) | `linear-gradient(180deg, rgba(8,15,29,.12) 0%, rgba(8,15,29,.45) 48%, rgba(8,15,29,.94) 100%)`; full card: `linear-gradient(90deg, rgba(8,15,29,.65) 0%, rgba(8,15,29,.08) 40%, transparent 100%)` | `.ed-atelier-scrim` |
| Atelier full-card body (live) | `linear-gradient(145deg, rgba(16,24,40,.96) 0%, rgba(11,19,35,.98) 100%)` | `.ed-atelier-card--full .ed-atelier-body` |
| 404 legacy gradient text | `from-primary via-secondary to-accent` | 404 "404" numerals, charte logo tile |
| Legacy inline note | `linear-gradient(110deg,#153243,#15273D)` | old `.note` (overridden to flat tint on subpages) |

### 3.7 Contrast audit (computed WCAG 2.x, sRGB)

| Pair | Computed | Verdict / note |
| :--- | :--- | :--- |
| `#FFFFFF` on `#0E7C82` | 4.97:1 | PASS AA — landing/404/subpage CTA, skip link, drawer CTA |
| `#FFFFFF` on `#0B6B72` | 6.25:1 | PASS AA — CTA hover |
| `#06222A` on `#42D5CF` | 9.17:1 | PASS AAA — selection ink, totop hover, atelier arrow hover (on all accents ≥7:1), app pills |
| `#42D5CF` on `#0B1323` | 10.30:1 | PASS AAA — kickers, accents on canvas |
| `#42D5CF` on `#0D1424` | 10.20:1 | PASS AAA — alt sections |
| `#42D5CF` on `#101828` | 9.85:1 | PASS AAA — marquee separator |
| `#42D5CF` on `#162036` | 9.00:1 | PASS AAA — emblem box quote neighborhood |
| `#FFFFFF` on `#0B1323` | 18.56:1 | PASS AAA |
| `#F0F4FC` on `#0B1323` / `#0D1424` / `#101828` / `#0B101C` | 16.83 / 16.67 / 16.10 / 17.24:1 | PASS AAA |
| `#C7D2E2` on `#0B1323` / `#0D1424` / `#101828` / `#0B101C` | 12.15 / 12.03 / 11.62 / 12.44:1 | PASS AAA |
| `#A5B2C5` on `#0B1323` / `#0D1424` / `#162036` | 8.64 / 8.55 / 7.55:1 | PASS AAA |
| `#91A2B8` on `#0B1323` / `#0D1424` / `#101828` / `#0B101C` | 7.13 / 7.06 / 6.81 / 7.30:1 | PASS AA/AAA |
| `#7EA4E8` on `#0B1323` / `#0D1424` | 7.39 / 7.32:1 | PASS AAA |
| `#A78BFA` on `#0B1323` / `#0D1424` | 6.82 / 6.75:1 | PASS AA/AAA |
| `#34D399` on `#0B1323` | 9.65:1 | PASS AAA |
| `#FFD98A` on `#0B1323` / `#0D1424` | 13.74 / 13.60:1 | PASS AAA |
| `#25A6AC` on `#0B1323` / `#0D1424` / `#101828` | 6.30 / 6.24 / 6.02:1 | PASS AA (non-CTA brand usage) |
| `#475569` on `#0B1323` / `#101828` | **2.45 / 2.34:1** | Decorative `/` separator only — do not put text in this color |
| `#FFFFFF` on `#25A6AC` | **2.95:1** | **FAIL** AA normal & large — legacy `.soli-registration` & UI-kit primary button demos; charte wrongly claims 3.5:1; never use on live pages (already replaced by `#0E7C82`) |
| `#42D5CF` on `#0E7C82` | 2.76:1 | Avoid nesting; never text-on-fill |
| `#9FE8C0`, `#FFB3B3`, `#FF9C9C`, `#FFD7D7`, `#DFF6F5` on `#0B1323` | 13.06 / 10.91 / 9.27 / 14.10 / 16.47:1 | PASS AAA |
| `#9FE8C0` / `#A8ECE9` on surface `#162036` | 11.42 / 12.24:1 | PASS AAA |
| Charte light pairs: `#101828` on `#F5F8FC` · `#475569` on `#F5F8FC` · `#FFFFFF` on `#101828` | 16.66 · 7.11 · 17.75:1 | PASS (charte claims 14.8 / 16.5 — off) |

### 3.8 Color rules

1. **CTA contrast rule:** white text on teal always uses `#0E7C82` (hover `#0B6B72`). `#42D5CF` is a signal/text color on navy, or a fill with `#06222A` ink.
2. **Signal discipline:** on the editorial layer, teal (`#42D5CF`) marks interaction/emphasis (kickers, hover underlines, active tab line, selected states, numerals, arrow fills); blue/violet/emerald/amber appear only as per-item accents (stats, pillars, themes, partner/kicker accents).
3. **Rules over shadows:** separation is achieved with 1px `rgba(148,163,184,.2)` rules and background steps (`#0B1323` → `#0D1424` → `#101828` / `#0B101C`), not shadows or glows.
4. **Flat surfaces:** no glass blur on landing cards; blur is reserved for the fixed header bar (`blur(14px)`), atelier tag/arrow chips (`blur(10px)`), and lightbox backdrop (`blur(12px)`).
5. **Tint recipes (apps under editorial override):** selected/active = teal border `rgba(66,213,207,.4)` + tint `rgba(37,166,172,.08)` (tabs) or `rgba(66,213,207,.12–.18)` (chips); hover surfaces step to `rgba(22,32,54,.55)`.
6. **No raw light-mode use:** light palette exists only in charte; every shipped page is dark.

---

## 4. Typography

### 4.1 Families & loading

| Role | Stack | Weights | Loading |
| :--- | :--- | :--- | :--- |
| Display / headings | `Inter, sans-serif` (config adds `system-ui`) | 400–900 requested; 700–900 used (H1 900 uppercase) | Google Fonts async pattern (`preconnect` + `preload as=style` + `media="print" onload` + `<noscript>`) on landings, 16 subpages, registration, 404 |
| Body / UI | `Manrope, system-ui, sans-serif` (config: `Manrope, system-ui, sans-serif`; UI kit: `Manrope, sans-serif`) | 400–700 | Same request |
| Mono | `ui-monospace, Menlo, monospace` | 600–800 (weights 700–800 mostly) | System, no webfont |
| Gaps | `admin.html` and `checkin.html` load **no** Google Fonts → Manrope/Inter fall back to system fonts; 404 requests a subset (Inter 600–900, Manrope 400–600); `IBM Plex Mono` was only a removed legacy reference in `ui-kit/organisms/ProgramSection.html` and is not loaded | | |

### 4.2 Type roles & scales by layer

| Role | Landing (`framer-redesign.css`) | Editorial subpages (`editorial-subpages.css` override) | Apps (legacy inline + override) | Tailwind/UI-kit legacy (charte) |
| :--- | :--- | :--- | :--- | :--- |
| **Hero H1** | `.ed-hero-title` Inter `clamp(2.5rem, 6.2vw, 5.4rem)` / 0.92 / 900 / `-0.05em`, uppercase, white; accent span `#42D5CF` | `h1` Inter `clamp(1.9rem, 3.8vw, 3.1rem)` / 1.02 / 900 / `-0.04em`, uppercase, `#fff`, `max-width: 22ch`, margin `16px 0 18px` | Legacy inline: admin `h1 clamp(28px,5vw,38px)` / `-0.03em`; check-in smaller (now overridden by `body.ed-subpage h1`) | `3rem→4.5rem` / 1.1 / 800–900 (`text-4xl sm:text-5xl lg:text-6xl tracking-tight`) |
| **Hero meta strip** | `.ed-hero-meta` mono 11 / 700 / `.14em` uppercase `#C7D2E2`, space-between, hairline bottom | — | — | — |
| **Hero lead** | `.ed-hero-lead` `clamp(1rem,1.5vw,1.25rem)` / 1.65 `#C7D2E2`, max 58ch | `.lead` `clamp(1rem,1.45vw,1.18rem)` / 1.7 `#C7D2E2`, max 68ch | `.lead` (14–16px) | `1.125rem` / 1.6 |
| **Section H2** | `.ed-h2` Inter `clamp(1.75rem, 3.2vw, 2.75rem)` / 1.04 / 900 / `-0.04em`, `text-wrap: balance`; inline reduced variant for sponsors `clamp(1.8rem,4vw,3.2rem)` | `h2` Inter `clamp(1.6rem, 3vw, 2.4rem)` / 1.06 / 800 / `-0.04em` | Legacy app `h2` 22px overridden | `2rem→2.75rem` / 1.2 / 700–800 |
| **CTA H2** | `.ed-cta-title` Inter `clamp(2.2rem, 5vw, 4.2rem)` / 0.96 / 900 / `-0.045em`, uppercase | — | — | — |
| **Section kicker** | `.ed-kicker` mono 11 / 700 / `.16em` uppercase `#42D5CF` (inline overrides `#7EA4E8`, `#A78BFA`) | `.crumbs` mono 11 / 700 / `.12em` uppercase `#91A2B8`; facts `strong` mono 10.5 / `.14em` `#42D5CF`; `.date` mono 11 / `.15em` `#42D5CF` | Table `th` mono 10.5 / `.14em` on `rgba(22,32,54,.65)`; ref-chip mono | `0.875rem` / 600 uppercase tracking-wider |
| **Section paragraph** | `.ed-p` `clamp(1rem,1.35vw,1.15rem)` / 1.72 `#A5B2C5`, max 64ch, `margin-top: 20px` | `.body-text` 15 / 1.75 `#A5B2C5` (legacy) | Legacy app copy 14–15px | `1rem` / 1.6 |
| **Subsection H3** | Inline styles: Vision `clamp(1.6rem,3vw,2.6rem)`/800/1.12/`-0.035em`; program title `clamp(1.7rem,3.6vw,2.9rem)`/900/`-0.04em`; pillar `h3` `clamp(1.6rem,2.6vw,2.2rem)`/800/`-0.03em`; atelier title `clamp(1.35rem,2.2vw,1.9rem)`/800/1.08/`-0.035em` (wide/full `clamp(1.6rem,2.8vw,2.3rem)`) | `main h3` 22px (legacy) | Panel titles | `1.25rem→1.5rem` |
| **List items** | `.ed-ruled-list li` Inter `clamp(1.05rem,1.5vw,1.25rem)` / 700 `#F0F4FC`; `.ed-day-bullets li` 15.5 / 1.6 `#C7D2E2`; `.ed-faq-btn` `clamp(1rem,1.4vw,1.15rem)` / 700; `.ed-faq-body` 15 / 1.72 `#A5B2C5` | Legacy list/card copy 15px | Form labels ~14, inputs 15 (check-in 17) | `1rem` |
| **Buttons** | `.ed-btn-primary` / `.ed-btn-outline` Inter 12 / 800 / `.1em` uppercase; `.ed-nav-btn` Inter 11 / 800 / `.1em` | Override: Inter 12.5 / 800 / `.06em` uppercase, `border-radius: 0`; `.btn-big` 15 / padding 18×24 | Legacy app `.btn` 14–16 / 800; check-in `.btn` 16; `.btn-big` 18 (overridden) | Button `font-heading font-semibold` 14–16, `rounded-xl` |
| **Micro / mono labels** | Ledger label 10.5 / 700 / `.14em`; stat caption mono 11 / `.1em`; tab num mono 11 / `.14em`, tab date Inter 19 / 800 / `-0.02em`, tab sub 12.5 `#91A2B8`; pillar idx mono 12 / 700; gallery caption mono 11 / `.08em`; footer h3 mono 11 / `.14em`; footer bottom mono 11 `#91A2B8`; lightbox caption mono 12 / `.08em`; atelier eyebrow mono 11 / `.14em` accent, tag mono 10.5 / `.12em`; facts dt mono 11 / `.1em` uppercase, dd 14 / 700 | `.ed-lang` mono 11 / 700 / `.08em`; `.site-footer` mono 11 / `.06em`, links Inter 11.5 / 700 / `.08em` uppercase; `.step li::before` mono; `.ref-chip` mono | Chips 11–12 / 700–800; KPI value 36 / 800; `.ref` 24 | Labels `text-sm` etc. |
| **Numerals** | `.ed-ledger-num` Inter `clamp(1.5rem,2.5vw,2.3rem)` / 900 / 1 / `-0.04em` tabular (days & seconds add `.ed-ledger-num--teal` → `#42D5CF`); `.ed-stat-num` `clamp(1.8rem,3.2vw,2.8rem)` / 900 / `-0.04em`; `.ed-day-big-num` `clamp(3.6rem,7vw,6rem)` / 900 / 0.86 / `-0.06em` `rgba(66,213,207,.35)` | — | KPI 36 / 800 | Countdown/StatCounter tabular |

### 4.3 Typography rules & gaps

- **Monumental-tight rule:** display type is tightly leaded (0.86–1.08) with negative tracking (`-0.035em` to `-0.06em`): hero H1 0.92 / `-0.05em`, CTA H2 0.96 / `-0.045em`, section H2 1.04 / `-0.04em`, subpage H1 1.02 / `-0.04em`, giant day numeral 0.86 / `-0.06em`. Uppercase applies to `.ed-hero-title`, `.ed-cta-title`, `body.ed-subpage h1` and footer headings; `.ed-h2` is sentence-case (no `text-transform`).
- **Mono-metadata rule:** labels, indices, captions, kickers, counts and dates are monospace uppercase with wide tracking (`.08em`–`.16em`).
- **Tabular rule:** countdown ledger and stat numerals use `font-variant-numeric: tabular-nums` (ledger).
- **Font loading gap:** admin/check-in render Manrope/Inter references with system fonts; the editorial override forces `'Manrope', system-ui` on body, so they fall back cleanly but differ visually from other pages.
- **Inline typography override debt:** landing still uses 42 (FR) / 41 (EN) inline `style` attributes for heading sizes/colors (Vision h3, program title/date, emblem quote, stat colors, sponsors H2, footer text, atelier full-card CTA line), duplicating CSS rules.

---

## 5. Space, Layout & Breakpoints

### 5.1 Spacing scale

- Base unit **4px** (Tailwind grid: 8/16/24/32/48/64/80/96px); documented scale `xs 4 · sm 8 · md 16 · lg 24 · xl 32 · 2xl 48 · section 80 · section-lg 112`.
- **Landing editorial rhythm:** hero `padding-top: 60px` (fixed header), meta strip `padding: 28px 0 24px`, hero main `padding: clamp(28px, 5vh, 56px) 0`, hero bottom `padding-top: 32px; margin-top: 28px`, ledger cell `padding: 18px clamp(16px, 2.5vw, 32px)`, marquee `padding: 20px 0`, section `padding: clamp(52px, 6vw, 84px) 0`, section-top `margin-bottom: clamp(28px, 4vw, 48px)`, stats row `margin-top: 56px` / cell `28px 20px`, pillars `margin-top: 56px` / cell `36px 28px 28px`, tabs `22px 20px`, day panel bullets `margin-top: 28px` / li `16px 0`, split gap `36px 64px`, gallery gap `24px`, partners `48px 32px`, CTA `padding: clamp(56px, 8vw, 96px) 0`, FAQ button `22px 0`, footer `64px 0 36px` / bottom `margin-top: 52px; padding-top: 24px`.
- **Subpage override rhythm:** `.wrap` `padding: 60px 0 56px`; crumbs `margin: 40px 0 0`; h1 margins `16px 0 18px`; lead `margin: 0 0 40px`; facts strip `margin: 0 0 48px` / li `padding: 20px 22px`; cards/panels `padding` legacy but square; steps li `padding: 24px 0`; footer `margin-top: 72px; padding: 36px 0 0`.
- **Apps (under override):** `.wrap` `min(1180px, calc(100% - clamp(32px, 5vw, 72px)))` with `padding: 60px 0 56px`; buttons uppercase 12.5px (`.btn-big` 15px, padding 18×24); inputs keep legacy padding 12×14 (square); sectional rhythm inherited from inline CSS.
- **Registration form:** sticky `.section-nav` pills 44px min; sticky `.progress-rail` at `top: 76px`; two-column `.reg-layout` `178px minmax(0,1fr)`; panel padding 32px.

### 5.2 Containers

| Context | Width | Gutter / responsive |
| :--- | :--- | :--- |
| Landing `.ed-wrap` | `max-width: 1240px` | `padding: 0 var(--sw-gutter)` where `--sw-gutter: clamp(20px, 4vw, 56px)` |
| Landing header `.ed-header-inner` | `max-width: 1240px` | same gutter `clamp(20px, 4vw, 56px)`, height 60px |
| Subpage/app/override `.wrap` | `width: min(1180px, calc(100% - clamp(32px, 5vw, 72px)))` | `padding: 60px 0 56px`; ≤760px `width: calc(100% - 32px)` |
| Subpage editorial header `.ed-header-inner` | `max-width: 1240px` | `padding: 0 clamp(20px, 4vw, 56px)`, height 60px |
| Admin/check-in legacy intent | previously 1080px (admin) / 760px (check-in) | **now overridden to 1180px** by `body.ed-subpage .wrap` — side effect worth confirming against design intent |
| Tailwind legacy sections | `max-w-7xl` 1280px | `px-6 sm:px-12`, `py-20 sm:py-28` (404, UI kit) |

### 5.3 Signature grids & layouts (landing)

| Pattern | Spec |
| :--- | :--- |
| **Hero** | `min-height: min(100svh, 760px)`, `padding-top: 60px`, flex column `justify-content: space-between`: backdrop + `.ed-wrap` content (meta strip; `.ed-hero-main` padded `clamp(28px, 5vh, 56px) 0` containing the title and the `minmax(0,1.3fr) minmax(0,.7fr)` gap `32px 56px` bottom grid with border-top and actions right-aligned; then bottom-anchored 4-col ledger) → single-column hero-bottom with left-aligned actions ≤900px |
| **Ledger** | 4 equal cols, 1px left dividers, `rgba(11,19,35,.88)` background, top hairline; each cell is a flex **row** (`align-items: baseline; justify-content: space-between`) pairing numeral and label side by side; ≤900px → 2×2 with top borders on items 3–4 |
| **Marquee** | Full-bleed band `#101828`, flex track `gap: 44px`, 8 items duplicated for seamless −50% loop |
| **Section top** | 2-col split `minmax(0,0.28fr) minmax(0,0.72fr)`, gap `16px 40px`, margin-bottom `clamp(28px, 4vw, 48px)` (kicker left, heading+lead right); ≤900px 1 col |
| **Stats row** | 4 ruled columns (top+bottom border, left dividers) → 2×2 ≤820px |
| **Pillars** | 3 ruled columns (top border, left dividers) → 1 col stacked with top borders ≤820px |
| **Vision split** | `1.3fr / 0.7fr` gap `40px 56px` centered → 1 col ≤880px |
| **Program tabs** | 4 equal tab columns with top/bottom rules + absolute 3px teal underline (25% width, `translateX(activeDay*100%)`) → 2×2 ≤820px (line hidden, selected tab gets 2px bottom border) |
| **Day panel** | `0.3fr / 0.7fr` (giant day numeral left, content right) gap `32px 56px` → 1 col ≤820px |
| **Atelier grid (live, markup + CSS matched)** | 12 cols, gap 18px; base card min-height 360px; modifiers `--wide` span 7 (min-h 300), `--med` span 5 (min-h 300), `--third` span 4 (min-h 265), `--full` span 12 (min-h 240; 2-col internal split `0.95fr / 1.05fr`: body left, media right); ≤1060px wide/med/third → span 6 (min-h 360), full → 1-col with media first (order 1); ≤680px all span 12 (min-h 320) |
| **Split lists** | `0.44fr / 0.56fr` gap `36px 64px`; left `.ed-sticky` (`top: 96px`) → 1 col ≤900px (sticky off) |
| **Gallery** | 12 cols gap 24px; `.ed-shot--wide` span 7 (media 16/13) + `.ed-shot--side` span 5 (column of two 16/11 cards, gap 24) → both span 12 ≤900px |
| **Partners** | 2 equal bordered cells, logos 84px high → 1 col ≤720px |
| **FAQ split** | Same `.ed-split` 0.44/0.56: ruled `<dl>` facts left, ruled accordion right |
| **Footer** | Grid `1.4fr 1fr 0.9fr 1fr` gap 36px → 2 cols ≤900px → 1 col ≤560px |
| **Subpage override grids** | Legacy inline `.grid` (2/3 col) retained; `.facts` becomes flex ruled strip (flex `1 1 180px`, no radius); ≤760px facts stack with bottom borders and no left border |
| **Registration / admin / check-in** | Legacy layouts retained (`.reg-layout` 178px sidebar; admin KPI `repeat(auto-fit,minmax(180px,1fr))`, table→cards ≤720px; check-in single column promoted to 1180px wrap) |

### 5.4 Breakpoints

| Layer | Breakpoints |
| :--- | :--- |
| Landing `framer-redesign.css` | `1180px` desktop nav visible / burger+drawer hidden · `1060px` atelier grid step (wide/med/third → 6 cols, full → 1 col) · `900px` hero-bottom 1-col, ledger 2×2, section-top 1-col, split 1-col (sticky off), gallery full-width, footer grid 2-col · `880px` vision split 1-col · `820px` stats row 2×2, pillars 1-col, tabs 2×2 (underline hidden, selected bottom border), day panel 1-col · `720px` partners 1-col · `680px` atelier cards single column · `560px` footer 1-col |
| Editorial override `editorial-subpages.css` | `1180px` `.ed-nav`/`.ed-nav-right` visible, burger+drawer hidden · `760px` `.wrap` width `calc(100% - 32px)` and facts stack |
| Subpage legacy inline CSS | `900px` / `760px` grid & wrap steps (superseded in part by override) |
| Registration legacy | `860 / 680 / 560px` |
| Admin legacy | `720px` table→cards, KPI stacking |
| Landing JS (`app.js navbar`) | closes drawer/unlocks body at `≥1200px` — **mismatch with 1180px CSS** |
| Subpage JS (`header.js`) | closes drawer/unlocks body at `≥1180px` — matches CSS |
| Tailwind | `sm 640` · `md 768` · `lg 1024` · `xl 1280` · `2xl 1536` |
| UI-kit catalog | viewport switcher `100% / 768px / 375px` |

### 5.5 Fixed chrome, offsets & z-index

| Element | Position / size | z-index |
| :--- | :--- | :--- |
| Scroll progress rail `.ed-progress` / `.ed-progress-fill` | fixed top 0, full width, **2px** tall, `#42D5CF` fill, `scaleX` | 150 |
| Skip link `.ed-skip` | fixed top −100 → 16 on `:focus`, left 20, padding 10×16, square, `#0E7C82` white uppercase 12/700 | 200 |
| Fixed editorial header `.ed-header` | fixed top 0, height **60px** (landing + subpages/registration), `rgba(11,19,35,.86)` + `blur(14px)`, bottom hairline; `.is-scrolled` (y > 36) `rgba(11,19,35,.96)` + teal border `rgba(66,213,207,.28)` | 100 |
| Mobile drawer `.ed-drawer` | fixed **top 68px** (leaves an 8px gap under the 60px bar — drift §11.2), left/right/bottom 0, background `--sw-bg`, padding `28px gutter 40px`, flex column space-between, opacity/translateY(−10px) → open | 95 |
| Lightbox `.sw-lightbox` | fixed inset 0, padding 24, `rgba(6,10,20,.94)` + `blur(12px)`, flex center | 200 |
| Back-to-top `.ed-totop` | fixed right 24 / bottom 24, **44×44 square**, `--sw-bg` bg, 1px `rgba(66,213,207,.45)`, teal arrow; appears >400px | 80 |
| Scroll target offset | Lenis anchor scroll offset **−68px** (8px more than the 60px header — drift §11.2) | — |
| Legacy `.soli-topbar` / overlay / nav | fixed 70px bar etc. (UI-kit Navbar preview only) | 50 / 40 / 55 |

---

## 6. Shape, Elevation, Rules & Atmosphere

### 6.1 Radius vocabulary

| Layer | Radius |
| :--- | :--- |
| **Editorial landing (live)** | **0 everywhere** — no `border-radius` in `framer-redesign.css`; all bars, buttons, tags, cards, tabs, inputs, gallery shots, lightbox, totop are square |
| **Editorial subpages/apps/404 override** | **0 `!important`** on `.btn`, `#submit-btn`, `#resend-btn`, `#cancel-btn`, `.btn-ghost`, `.btn-danger`, `.field` inputs/selects/textareas, `.pill`, `.staff-chip`, `.chip`, `.day-card`, `.ws-card`, `.progress-rail`, `.error-summary`, `.result`, `.search-result`, `.ref-chip`, `.day`, `.panel`, `.card`, `.stat-box`, `.table-wrap`, `fieldset`, `.note`, `.steps li`, `.facts li`, `.site-nav .lang`; `body.ed-404 a, button` radius 0 |
| **Editorial override leftovers (not reset)** | `.day-mini` 9px and `.empty-state` 12px (admin); `.avatar`, `.rail-dot`, `.day-check`, `.conf-icon`, `#result-icon` stay circular; `.toggle` track 999px; check-in camera/scanner (`#camera-wrap` 16px, `#camera-video` 12px, `.scanner-frame` 12px, `.corner` 10px outer radii); `.roster-card` 16px (check-in) / 14px (registration); `.add-slot` 16px / 14px; `.day-chip`, `.rehearsal-chip`, registration `.ghost-btn`, `.member-pill` 999px; `.day-override` / `.test-banner` / `.manage-team-warning` / `.leave-gate` 12px; `#result-test-badge` 6px; `.coords-summary` / `.recap-card` / `.manage-card` / `.manage-danger` 16px; `.day-badge` 10px — hybrid state; see §11.2 |
| **Legacy inline base (overridden on major surfaces)** | inputs 10px, `.btn` / chips / pills 999px, `.card` / `.day` / `.panel` 21px, `.day-card` / `.ws-card` / `.roster-card` 14px, `.note` / `.steps li` / `fieldset` / `.stat-box` / `.table-wrap` / admin `.card` 16px, check-in `.result` 20px, camera wrap 16px, video/scanner frame 12px, corners 10px, `.day-mini` 9px, `.ref-chip` 8px |
| **Tailwind layer / UI kit** | `rounded-xl` 12px buttons/inputs, `rounded-2xl` 16px, `rounded-3xl` 24px cards; `.soli-*` 11px/8px; legacy program 24/14; pills 999px for chips/badges |
| Circles | Avatars, status dots, toggle knob, legacy icon circles (`50%`) |

### 6.2 Lines, borders & rules

- **Signature hairline:** `1px solid rgba(148,163,184,.2)` (`--sw-line` / `--ed-line`) on header bottom, section bottoms, ledger/stat/tab/pillar/list dividers, FAQ items, footer bottom, facts rows, cards/panels/table wrappers.
- **Strong outline:** `1px solid rgba(240,244,252,.28)` (`.ed-btn-outline`, lightbox image/close; atelier tag & arrow chips use `rgba(255,255,255,.18)` instead).
- **Teal accents:** `rgba(66,213,207,.28)` scrolled header border; `rgba(66,213,207,.4)` primary button border; `rgba(66,213,207,.38–.4)` note/hover-card border; `rgba(66,213,207,.45)` totop border; active tab 3px solid `#42D5CF` bottom line; nav hover underline 1.5px `scaleX` teal bar; footer/Contact links inline teal.
- **Thick rules:** 3px `.ed-tab-line` teal underline; 3px `.note` left border; 3px `.ed-atelier-card::after` hover accent bar (live); 2px progress bar; 2px selected mobile tab underline.
- **App inputs:** legacy `1.5px solid #3A5A86` → focus `#42D5CF` + `0 0 0 3px rgba(66,213,207,.25)` (square after override); disabled `#2A3F5C`.
- **Scanner:** 34px corner brackets `4px solid var(--teal)` radius 10px; 3px sweeping scan line.

### 6.3 Elevation & shadows

The editorial layer is deliberately **flat**; depth is expressed with rules, background steps and image scrims, not shadows.

| Where | Value |
| :--- | :--- |
| Atelier card hover (live) | `box-shadow: 0 28px 64px -26px rgba(0,0,0,.92), 0 0 0 1px color-mix(in srgb, var(--card-accent) 28%, transparent)` + `translateY(-4px)`; `.ed-atelier-dot` also carries `box-shadow: 0 0 10px var(--card-accent)` permanently |
| Emblem image | `filter: drop-shadow(0 0 24px rgba(37,166,172,.35))` |
| Header | No shadow; `backdrop-filter: blur(14px)` + border |
| Lightbox | Backdrop blur; no image shadow |
| All other landing components | None |
| Legacy Tailwind/charte | `glow-primary 0 0 25px -5px rgba(37,166,172,.45)`, `glow-accent 0 0 25px -5px rgba(101,84,184,.45)`, `card-dark 0 20px 40px -15px rgba(0,0,0,.6)`, `card-light 0 15px 35px -10px rgba(16,24,40,.08)` (404 CTA `shadow-glow-primary`; UI kit) |
| Legacy `.soli-registration` | `0 0 20px -8px rgba(37,166,172,.65)` (CSS retained, unused in shipped pages) |

### 6.4 Backdrop blur catalogue (current)

| Blur | Applied to |
| :--- | :--- |
| `blur(14px)` | Landing + subpage fixed `.ed-header` bars (`rgba(11,19,35,.86)`) |
| `blur(12px)` | Lightbox backdrop |
| `blur(10px)` | Atelier tag chips `.ed-atelier-tag` (`rgba(11,19,35,.82)` + `rgba(255,255,255,.18)` border) |
| `blur(6px)` | Registration legacy `.section-nav` (background overridden to `rgba(11,19,35,.94)`) and sticky `.manage-save-bar` (`rgba(11,20,35,.95)`) |
| Legacy UI-kit only | `.soli-topbar` `blur(18px)`, `.soli-nav-overlay` `blur(2px)` (UI-kit Navbar preview; not loaded by shipped pages) |

### 6.5 Atmospheric & image effects

- **Hero:** `hero-kinetic-bg.jpg` absolute full-bleed, `object-fit: cover`, `object-position: 75% center`, `opacity: .42`, under two-layer linear navy scrim (`.ed-hero-bg::after`). GSAP scrubs `yPercent 0→14`, `scale 1→1.07` across the hero.
- **CTA finale:** `cta-aurora-bg.jpg` absolute `inset: -10% 0`, `height: 120%`, `opacity: .45`, under vertical navy scrim (`.ed-cta::after`). GSAP scrubs `yPercent −8→+8`, `scale 1.06→1` across the CTA section.
- **Marquee:** full-width `#101828` band with `ed-scroll 28s linear infinite` (`translateX 0 → −50%`), pauses on hover; 14 items (7 themes/tags duplicated: 6 themes + Hackathon Web) — no edge mask fade.
- **Gallery:** framed 1px-ruled contact-sheet figures with `#0B101C` fill; hover image `scale(1.05)` (0.75s expo); captions in mono uppercase with `[+]` marker; GSAP parallax main `data-parallax="20"`, side column `-16`.
- **Reveals:** `[data-reveal]` / `[data-reveal-group]` children fade/rise 26px on first entry (ScrollTrigger once).
- **Page atmosphere:** flat `#0B1323`; alt sections flat `#0D1424`; marquee `#101828`; footer `#0B101C`. No particle canvas, no aurora blobs, no bento spotlight, no 3D tilt, no orbital ring (all removed from the earlier Framer iteration).
- **Browser surfaces:** `::selection` solid `#42D5CF` with `#06222A` ink; thin scrollbar (`scrollbar-width: thin; scrollbar-color: #25A6AC #0B1323`; WebKit 6px, track `#0B1323`, thumb `#25A6AC`); `html { overflow-x: clip }`; smooth font rendering (`-webkit-font-smoothing: antialiased`).

### 6.6 Iconography & imagery

- **Inline SVG icons:** 24×24, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.8"`, round caps, `aria-hidden` or decorative. Burger: `M4 7h16M4 12h16M4 17h16`; close: `m6 6 12 12M18 6 6 18`. 404 arrow icon remains 20×20 stroke-width 2.
- **Glyphs:** `→` in CTA/ghost links and drawer item `Inscription`, `↑` back-to-top, `×` lightbox close, `+` FAQ toggle (rotates 45° to × when open), `/` marquee separators and pillar indices, `[+]` gallery zoom hint.
- **Photography:** editorial contact-sheet framing for past editions; atelier theme cards use generated tech imagery in per-theme accent colors; hero/CTA use generated atmospheric art under navy scrims.
- **Lazy loading:** all below-the-fold images `loading="lazy" decoding="async"` with explicit `width`/`height`; hero eager; gallery/partner assets use `<picture>` WebP + JFIF/PNG fallback. Note hero, CTA and atelier images declare `width="1600" height="900"` while the generated files are `1344×756` (same 16:9 ratio, safe but mismatched intrinsic hint). Atelier images are 420–644 KB JPGs with no WebP/AVIF variant.

---

## 7. Motion & Interaction System

### 7.1 Motion tokens & timings

| Token / behavior | Value |
| :--- | :--- |
| `--sw-ease-expo` / `--ed-ease` | `cubic-bezier(0.16, 1, 0.3, 1)` — primary easing (underlines, tabs, cards, FAQ, lightbox, drawer, list slide, image zoom) |
| GSAP eases | `power4.out` (hero entrance timeline) · `power3.out` (reveals, magnetic pull) · `elastic.out(1, 0.45)` (magnetic release) · `none` (scrubbed parallax) |
| Lenis | `duration: 1.1`, easing `t => min(1, 1.001 − 2^(−10t))`, vertical, `smoothWheel: true`, anchor offset `-68` (8px more than the 60px header — drift §11.2) |
| Charte legacy | `200–300ms`, `ease-out` / `cubic-bezier(0.16,1,0.3,1)` |
| CSS transition timings (landing) | header bg/border .3s ease · nav underline .35s expo · nav CTA bg .2s / transform .25s expo · drawer opacity+transform .3s expo · tab line .45s expo · tab buttons bg+color .25s ease · pillar bg .3s · atelier card border .35s / transform .45s expo / shadow .45s / accent bar .5s expo / image .9s expo + filter .55s / tag-arrow .35s expo · ruled-list padding-left .3s expo + color .25s · gallery image .75s expo · lightbox opacity .25s ease · partner bg .3s · FAQ btn color .2s / plus .35s expo / wrap .4s expo · footer links .2s · totop bg+color .2s |

### 7.2 CSS keyframes

| Keyframe | Spec | Effect |
| :--- | :--- | :--- |
| `ed-scroll` | `28s linear infinite` | `.ed-marquee-track` `translateX(0 → −50%)`; paused on `.ed-marquee:hover` |
| Legacy `scan-sweep` | `2.4s ease-in-out infinite` | Check-in laser scan line (app legacy CSS) |
| Legacy `spin` | `0.9s linear infinite` | Check-in loading spinner |
| Legacy Tailwind `ping`/`pulse` | — | Pre-redesign landing / UI kit only |

### 7.3 Landing motion engine (`motion.js`, 209 lines)

1. **Header chrome** — passive scroll listener + init: toggles `.ed-header.is-scrolled` at `scrollY > 36`; sets `.ed-progress-fill` `transform: scaleX(scrollY / maxScroll)`.
2. **Smooth scroll** — if motion allowed and `window.Lenis` exists: Lenis (`duration 1.1`, exponential ease, `smoothWheel`); when GSAP + ScrollTrigger exist, registers plugin, updates `ScrollTrigger` + chrome on Lenis scroll and drives `lenis.raf` from `gsap.ticker` (`lagSmoothing(0)`); otherwise a plain rAF loop. Internal anchor links (`a[href^="#"]`) are intercepted and scrolled via `lenis.scrollTo(target, { offset: -68 })` (mismatch with the 60px header — §11.2). Without Lenis but with GSAP, ScrollTrigger still registers.
3. **Hero entrance timeline** (`power4.out` defaults): `.ed-hero-meta` opacity 0/y −12/.65s @ .05 → `.ed-mask-in` yPercent 112/.95s/stagger .09 @ .12 → `.ed-hero-bottom` opacity 0/y 20/.75s @ .42 → `.ed-ledger-cell` opacity 0/y 18/.65s/stagger .06 @ .54.
4. **ScrollTrigger choreography** (when available):
   - `.ed-hero-bg img`: `to yPercent 14, scale 1.07`, scrub, trigger `.ed-hero` (`top top → bottom top`).
   - `.ed-cta-bg`: `fromTo yPercent −8/scale 1.06 → yPercent 8/scale 1`, scrub, trigger `.ed-cta` (`top bottom → bottom top`).
   - `[data-parallax]`: `fromTo y amt → −amt` (default 28 if missing), scrub over its own bounds.
   - `[data-reveal]`: `from y 26, opacity 0`, .8s, `power3.out`, `clearProps: transform,opacity`, trigger `top 88%`, `once: true`.
   - `[data-reveal-group]` → `[data-reveal-item]`: `from y 26, opacity 0`, .72s, stagger .06, `power3.out`, `clearProps`, group trigger `top 85%`, `once: true`.
5. **Magnetic buttons** — only when not reduced-motion, `(hover: hover)` matches, and GSAP present: `[data-magnetic]` pointermove → `gsap.to` x/y = (pointer − center) × strength (attr or .22), .35s `power3.out`; pointerleave → x/y 0, .6s `elastic.out(1, 0.45)`. Instances: nav CTA `0.18`, hero primary `0.22`, CTA mailto `0.22`.
6. **Lightbox** — `#sw-lightbox` with `.sw-lightbox-img/.sw-lightbox-cap/.sw-lightbox-close`; clicking `[data-lightbox-src]` sets src/alt/caption (from `data-lightbox-alt`), adds `.is-open`, sets `aria-hidden="false"`; closes on close button, backdrop click (`e.target === lightbox`) or Escape. No focus trap, initial focus, scroll lock or focus restoration.
7. **Reduced motion** — `prefers-reduced-motion: reduce` (read once at load): skips Lenis, GSAP timeline/ScrollTrigger, magnetic effects. CSS disables the marquee animation and sets `transition: none` on `.ed-tab-line`, `.ed-faq-wrap`, plus the dead `.ed-index-row` / `.ed-index-row::before` selectors. `input.css`'s global reduced-motion rule (compiled into `app.css`, loaded by the landings) clamps all animation/transition durations to `.01ms` with `scroll-behavior: auto`; hover transforms (card lift, underline `scaleX`, image zoom) are not explicitly neutralized, so they still snap instantly.

### 7.4 Subpage/app header controller (`header.js`, 49 lines)

Plain JS, no dependencies (CSP `'self'`), used on 16 editorial subpages + 2 registration pages:
- On scroll and init: toggles `.ed-header.is-scrolled` at `scrollY > 36`; sets `.ed-progress-fill` `scaleX`.
- Burger (`[aria-controls="ed-drawer"]`): toggles `.ed-drawer.is-open`, `aria-expanded`, locks `body.style.overflow = 'hidden'` when open AND `innerWidth < 1180`; swaps `[data-icon="open"]` / `[data-icon="close"]` SVG display.
- Closes drawer when a drawer link is clicked, on `Escape`, and on resize `≥ 1180px`.
- Active nav state is hard-coded server-side via `.is-active` / `aria-current` on each page; no scroll-spy.
- **Not loaded** on admin/checkin (no `.ed-header` there) or landings (Alpine + `motion.js` handle chrome).

### 7.5 Alpine.js behaviors (`app.js` + inline data)

- **`navbar`** (landings): `mobileOpen`; `activeSection` seeded from URL hash; `IntersectionObserver` on `main section[id]` (`rootMargin: -20% 0px -65% 0px`, thresholds `[0, .1, .25, .5]`) sets the most visible section id; `hashchange` listener syncs; `$watch('mobileOpen')` locks body overflow when open and `innerWidth < 1200`; resize closes drawer and clears overflow at `≥ 1200`; `closeMobile()`; Escape via `@keydown.escape.window="closeMobile()"`.
- **`countdown`** (hero ledger): target `Date.parse('2027-04-13T14:00:00+00:00')`; 1s interval; zero-padded `days/hours/minutes/seconds`; static placeholders `134 / 01 / 45 / 00`.
- **Inline `program` component** (`x-data` on `#programme`): 4-day array (`id`, `dayLabel`, `date`, `dateLabel`, `shortTitle`, `title`, `description`, `bullets`), `activeDay: 0`, `selectedDay` getter, `selectDay(i, focus)` (+ `$nextTick` focus), `onTabKey(e, i)` handling ArrowRight/Down (+1 mod 4) and ArrowLeft/Up (+3 mod 4). ARIA: `role="tablist"` (`x-ref="tabs"`), buttons `role="tab"` with `id`, `aria-controls="program-panel"`, `aria-selected`, roving `tabindex`; panel `role="tabpanel"`, `tabindex="0"`, `:aria-labelledby`. No Home/End handling in current code.
- **`faqAccordion`** (`.ed-faq`): `activeAccordion = 1`; `toggle(id)` single-open (clicking open item closes it); `aria-expanded` bound; `.is-open` drives plus rotation and `grid-template-rows`. Buttons have no `aria-controls` and the panel wrappers have no ids/roles, so the button↔region relationship is implicit only (accessibility gap §10).
- **`scrollTop`**: rAF-throttled `visible` when `scrollY > 400`; `window.scrollTo({ top: 0, behavior: 'smooth' })`; button `.ed-totop` with `x-cloak`, `x-show`, `x-transition`.
- **`programTabs`** in `app.js`: dead code (no page references it).

### 7.6 Interaction choreography map

| Trigger | Response |
| :--- | :--- |
| Page load | Hero meta fades down; H1 lines rise from masks (staggered); hero-bottom + ledger cells cascade; header/progress initialize |
| Scroll | 2px progress bar scales; header darkens + teal hairline at y > 36; hero image drifts/zooms; CTA background moves; gallery columns counter-drift; reveals fire once |
| Nav link hover / active | Hover/active: white text + 1.5px teal underline grows from left (.35s expo); mobile drawer link hover/active turns `#42D5CF` |
| Nav CTA hover | Background `#0E7C82 → #0B6B72`; subtle magnetic pull |
| Language switch | Monospace pill links; current locale teal, alternate muted → white on hover; `/` separator `#475569` |
| Burger / drawer | Drawer fades/slides down from −10px (.3s expo); numbered links 24px Inter 800 with bottom rules; CTA bottom |
| Marquee hover | Track animation pauses |
| Pillar hover | Background lifts to `rgba(22,32,54,.55)` |
| Program tab click / Arrow keys | `activeDay` changes; 3px teal underline translates (25% width × index, .45s expo); panel swaps giant numeral, date, title, description, indexed bullets |
| Atelier card hover (live) | Accent border, `translateY(-4px)`, shadow + 1px accent ring, image `scale(1.07)` + brightness/saturate, top-right arrow chip fills accent with `#06222A` ink and shifts (2,−2), bottom 3px accent bar scales in from left |
| Ruled list hover | Row shifts right 14px and text turns teal |
| Gallery hover / click | Image zooms 1.05 (.75s expo); click opens blurred lightbox; close with ×, backdrop, Escape |
| Partner hover | Cell background lifts to `rgba(22,32,54,.55)` |
| FAQ toggle | Plus rotates 45° (.35s expo); wrapper `grid-template-rows 0fr → 1fr` (.4s expo); button turns teal when open |
| Primary CTA hover | `#0E7C82 → #0B6B72`; magnetic pull |
| Outline button hover | Inverts to white bg + `#0B1323` ink |
| FAB | Appears > 400px; hover fills `#42D5CF` with `#06222A` arrow |
| Selection / scrollbar | Solid teal selection; thin teal-on-navy scrollbar |

---

## 8. Component Library

> FR and EN landings have full class/attribute parity: 134 distinct class tokens each and identical hook counts (3 `data-magnetic`, 43 `data-reveal`, 5 `data-reveal-group`, 25 `data-reveal-item`, 2 `data-parallax`, 3 `data-lightbox-src`, 2 `.ed-ledger-num--teal`, 6 atelier cards). Only section IDs (locale-specific anchor names), copy and 42 vs 41 inline styles differ. The subpage editorial header/drawer is duplicated statically across 18 pages (16 editorial subpages + 2 registration); admin/checkin keep the legacy `.site-header`.

### 8.1 Landing components (FR + EN)

#### Global chrome

| Component | Classes / markup | Spec & states |
| :--- | :--- | :--- |
| Scroll progress | `.ed-progress` > `.ed-progress-fill` | Fixed top 2px, teal fill, `scaleX` scroll progress, `aria-hidden` |
| Skip link | `.ed-skip` | Fixed top −100 → 16 on focus, left 20, `#0E7C82` white uppercase 12/700, z 200 |
| Fixed header | `.ed-header` > `.ed-header-inner` | **60px** bar, max-width 1240px inner, `rgba(11,19,35,.86)` + blur 14, bottom hairline; `.is-scrolled` (y > 36) darker + teal border; brand `logo-nav-dark.png` at 30px |
| Desktop nav | `.ed-nav` > `a` (`.is-active`) | Shown ≥1180px; 7 uppercase Inter 11/700 `.12em` links: À propos, Programme, Thèmes, Public, Galerie, Infos & FAQ, Inscription (EN equivalents). Active driven by Alpine `activeSection` (landing) or hard-coded (subpages); animated 1.5px teal underline |
| Language switcher | `.ed-lang` > `.is-current` + `/` + link | Mono 11/700 `.08em`; current teal, alternate `#91A2B8` → white hover; `/` inline `#475569`; inline-flex gap 8px |
| Header CTA | `.ed-nav-btn` (`data-magnetic="0.18"`) | 40px tall, padding 0 18, `#0E7C82` white Inter 11/800 `.1em` uppercase, square; hover `#0B6B72`; label "Inscriptions →" (FR) / "Register →" (EN), links `#inscriptions` on landing; on subpages `.ed-nav-btn` links `/inscription` |
| Burger | `.ed-burger` | 42×42 square, 1px line border, transparent bg, 20px stroke SVG; Alpine (landing) or header.js (subpages) toggles open/close icons and `aria-expanded` |
| Mobile drawer | `#ed-drawer.ed-drawer` (inside `x-data="navbar"`) | Fixed under header (declared `top: 68px`, i.e. 8px below the 60px bar — drift §11.2), full height, bg `--sw-bg`, padding 28px gutter 40px, flex column space-between, 6 numbered links `01`–`06` + Inscription `→` (`.ed-drawer-link`, Inter 24/800 `-0.03em`, 16px vertical padding, hairline bottom; active/hover teal), bottom row with `.ed-lang` + `.ed-btn-primary` "Inscriptions bientôt" → `#inscriptions`; open `.is-open` (opacity + translateY 0, .3s expo); `display:none !important` ≥1180px |

#### Hero & ledger

| Component | Classes | Spec |
| :--- | :--- | :--- |
| Hero section | `.ed-hero` | `min-height: min(100svh, 760px)`, flex column space-between, `padding-top: 60px`, overflow hidden, bottom hairline |
| Hero backdrop | `.ed-hero-bg` > `img` + `::after` | `hero-kinetic-bg.jpg` cover at 75% center, opacity .42, double linear scrim; GSAP parallax |
| Hero meta strip | `.ed-hero-meta` > 2 spans | Mono 11/700 `.14em` uppercase `#C7D2E2`, space-between wrap, padding 28/24, bottom hairline |
| Hero title | `.ed-hero-title` > `.ed-mask` > `.ed-mask-in` (+ `.ed-hero-title-accent`) | Inter `clamp(2.5rem, 6.2vw, 5.4rem)` / 0.92 / 900 / `-0.05em` uppercase white; accent span `#42D5CF`; two masked lines "SOLIWAYS" / "2027 / TANGER"; sits inside `.ed-hero-main` (`padding: clamp(28px, 5vh, 56px) 0`) |
| Hero bottom grid | `.ed-hero-bottom` | 2 cols `1.3fr / 0.7fr` gap `32px 56px` align end, top hairline, padding-top 32, margin-top 28 → 1 col ≤900px |
| Hero lead | `.ed-hero-lead` | `clamp(1rem,1.5vw,1.25rem)` / 1.65 `#C7D2E2`, max 58ch, `<strong>` lead line |
| Hero actions | `.ed-hero-actions` > `.ed-btn-primary` + `.ed-btn-outline` | 12px gap; primary links `#programme` / `#program` (`data-magnetic="0.22"`), outline links `#a-propos` / `#about` |
| Countdown ledger | `.ed-ledger` (`x-data="countdown"`, `aria-label`) > 4 × `.ed-ledger-cell` > `.ed-ledger-num` + `.ed-ledger-lbl` | Bottom-anchored ruled 4-col strip, bg `rgba(11,19,35,.88)`, top hairline, left dividers; each cell is a flex **row** (`align-items: baseline; justify-content: space-between; gap: 12px`) with padding `18px clamp(16px, 2.5vw, 32px)`; numerals Inter `clamp(1.5rem,2.5vw,2.3rem)` / 900 / tabular white — days & seconds carry `.ed-ledger-num--teal` (`#42D5CF`); labels mono 10.5/700 `.14em` uppercase muted; 2×2 ≤900px (cells 3–4 get top border, cell 3 loses left border) |

#### Buttons & shared editorial primitives

| Component | Classes | Spec & states |
| :--- | :--- | :--- |
| Primary button | `.ed-btn-primary` | Square, padding 16×28, `#0E7C82` fill, white Inter 12/800 `.1em` uppercase, 1px `rgba(66,213,207,.4)` border; hover `#0B6B72`; magnetic; used hero, drawer, CTA |
| Outline button | `.ed-btn-outline` | Square, padding 16×26, transparent, white Inter 12/800 `.1em`, 1px `rgba(240,244,252,.28)`; hover white bg + `#0B1323` ink; used hero "À propos", program "Voir le programme complet →", themes "Voir les six thématiques en détail →", gallery "Voir les éditions précédentes →", CTA "Voir la page Inscription" |
| Container / section | `.ed-wrap`, `.ed-section`, `.ed-section--alt` | 1240px container with `clamp(20px, 4vw, 56px)` gutter; section padding `clamp(52px, 6vw, 84px) 0`, bottom hairline; alt = flat `#0D1424` |
| Section header block | `.ed-section-top` > `.ed-kicker` + `<div>` (`.ed-h2` + `.ed-p`) | Grid `minmax(0, 0.28fr) / minmax(0, 0.72fr)`, gap `16px 40px`, margin-bottom `clamp(28px, 4vw, 48px)`; kicker mono 11/700 `.16em` teal (inline blue/violet variants), `padding-top: 6px`; H2 `clamp(1.75rem, 3.2vw, 2.75rem)`/1.04/900/`-0.04em`; paragraph `clamp(1rem, 1.35vw, 1.15rem)`/1.72 `#A5B2C5` max 64ch, `margin-top: 20px`; 1 col ≤900px |
| Hero-adjacent labels | — | Optional second `.ed-kicker` with inline blue/violet color in Vision / Audience / Partners / Sponsors / FAQ blocks |

#### Marquee, stats, pillars, vision

| Component | Classes | Spec |
| :--- | :--- | :--- |
| Kinetic marquee | `.ed-marquee` > `.ed-marquee-track` > `.ed-marquee-item` + `.ed-marquee-sep` | Full-bleed `#101828` band, 20px vertical padding, bottom hairline, `aria-hidden="true"`; track flex gap 44px, width max-content, `ed-scroll 28s linear infinite`, paused on hover; 14 items (7 × 2 duplicated: Développement Web, Intelligence Artificielle, AI Agents, Cybersécurité, Freelance & Entrepreneuriat IT, AI Automation — n8n, Hackathon Web) in Inter `clamp(1rem,2vw,1.5rem)`/800/`-0.02em` uppercase `#C7D2E2`, separators `/` teal |
| Impact stats row | `.ed-stats-row` (`data-reveal-group`) > 4 × `.ed-stat` (`data-reveal-item`) > `.ed-stat-num` + `.ed-stat-cap` | 4 ruled cols top+bottom borders, margin-top 56px; cell padding 28px 20px, left dividers (first no divider/pad-left 0); numeral Inter `clamp(1.8rem,3.2rem)`/900/`-0.04em` white (inline accents: `#42D5CF` 4 Jours, `#7EA4E8` 6 Thèmes, `#A78BFA` 1 Hackathon); caption mono 11/`.1em` uppercase muted margin-top 10px; 2×2 ≤820px |
| Pillars | `.ed-pillars` (`data-reveal-group`) > 3 × `article.ed-pillar` (`data-reveal-item`) > `.ed-pillar-idx` + `h3` + `p` | 3 ruled cols, top hairline, margin-top 56px; cell `36px 28px 28px`, left dividers, hover `rgba(22,32,54,.55)`; index mono 12/700 teal (02 blue `#7EA4E8`, 03 violet `#A78BFA` inline); H3 `clamp(1.6rem,2.6vw,2.2rem)`/800/`-0.03em`; body 15/1.7 `#A5B2C5`; 1 col ≤820px |
| Vision split | `.ed-vision-split` (`data-reveal`) | 2 cols `1.3fr / 0.7fr` gap `40px 56px` centered → 1 col ≤880px; left: blue kicker "Notre Vision", inline H3 `clamp(1.6rem,3vw,2.6rem)`/800/1.12/`-0.035em` white, paragraph; right `.ed-emblem-box` |
| Emblem box | `.ed-emblem-box` | 1px line border, bg `#162036`, padding 40px, flex column centered gap 18px; `<picture>` logo `logo-darkmode.webp/.png` 180px tall with drop-shadow `0 0 24px rgba(37,166,172,.35)`; quote mono 11/`.1em` uppercase `#C7D2E2` (inline) |

#### Program ledger (4-day tabs)

| Component | Classes | Spec & states |
| :--- | :--- | :--- |
| Tabs bar | `.ed-tabs[role="tablist"]` > `.ed-tab-line` + Alpine `x-for` buttons `.ed-tab-btn[role="tab"]` | 4 equal cols, top+bottom hairlines, margin-bottom 48px; absolute 3px teal `.ed-tab-line` (width 25%, `translateX(activeDay*100%)`, .45s expo, `aria-hidden`); buttons padding 22×20, left dividers, transparent bg, text `#91A2B8`; hover `rgba(22,32,54,.45)` + white; `[aria-selected="true"]` bg `rgba(37,166,172,.08)` + white; content: `.ed-tab-num` mono 11/700 `.14em` teal, `.ed-tab-date` Inter 19/800 `-0.02em`, `.ed-tab-sub` 12.5 `#91A2B8`; ≤820px 2×2, line hidden, selected gets 2px bottom teal border |
| Day panel | `#program-panel.ed-day-panel[role="tabpanel"]` | 2 cols `0.3fr / 0.7fr` gap `32px 56px` → 1 col ≤820px. Left: giant `.ed-day-big-num` Inter `clamp(3.6rem, 7vw, 6rem)`/900/0.86/`-0.06em` `rgba(66,213,207,.35)` + inline mono date eyebrow 11/`.14em` `#42D5CF` (`margin: 18px 0 0`). Right: inline H3 title `clamp(1.7rem,3.6vw,2.9rem)`/900/`-0.04em` white, `.ed-p` description, `.ed-day-bullets` (top hairline, margin-top 28px, items flex align-start gap 16, padding 16px 0, bottom hairline, 15.5/1.6 `#C7D2E2`, `.idx` mono 12/700 teal `01…`), bottom link wrapper + `.ed-btn-outline` |
| Program data | Inline `x-data` | 4 days with FR/EN copy, bullets; Day 2 has 7 bullets (6 workshops + Forum), Day 4 6 bullets |

#### Themes — asymmetric editorial atelier cards (live, markup + CSS matched)

Markup per card (FR/EN identical structure): `<a href="/themes" class="ed-atelier-card ed-atelier-card--wide|--med|--third|--full" style="--card-accent:…" data-reveal-item>` → `.ed-atelier-media` (`img` + `.ed-atelier-scrim`) → optional `.ed-atelier-top` (`.ed-atelier-tag` > `.ed-atelier-dot` + text, `.ed-atelier-arrow-btn` "→") → `.ed-atelier-body` (`.ed-atelier-eyebrow`, `h3.ed-atelier-title`, `p.ed-atelier-desc`).

| Aspect | Spec (current CSS + markup) |
| :--- | :--- |
| Grid | `.ed-atelier-grid`: 12 cols, `gap: 18px` |
| Card | `.ed-atelier-card` square, `background: #080f1d`, border `rgba(148,163,184,.2)`, overflow hidden, flex column `justify-content: flex-end`, `min-height: 360px`, `--card-accent` defaults to `--sw-teal-ui`; transition border-color .35s / transform .45s expo / box-shadow .45s; hover: border → `var(--card-accent)`, `translateY(-4px)`, `box-shadow: 0 28px 64px -26px rgba(0,0,0,.92), 0 0 0 1px color-mix(in srgb, var(--card-accent) 28%, transparent)`; `::after` 3px bottom bar in accent, `scaleX(0→1)` from left (.5s expo) |
| Size modifiers | `--wide` span 7, min-h **300px** · `--med` span 5, min-h **300px** · `--third` span 4, min-h **265px** · `--full` span 12, min-h **240px**, 2-col internal grid `minmax(0,0.95fr) minmax(0,1.05fr)` (body left, media right) |
| Media | `.ed-atelier-media` absolute inset 0, z 0, overflow hidden; full card: relative (inset auto), **order 2**, min-height 280px, `border-left: 1px solid rgba(148,163,184,.16)`; `img` cover + `transition: transform .9s expo, filter .55s ease`; card hover: `scale(1.07)` + `brightness(1.08) saturate(1.1)` |
| Scrim | `.ed-atelier-scrim` absolute inset 0, z 1, `linear-gradient(180deg, rgba(8,15,29,.12) 0%, rgba(8,15,29,.45) 48%, rgba(8,15,29,.94) 100%)`; full card: `linear-gradient(90deg, rgba(8,15,29,.65) 0%, rgba(8,15,29,.08) 40%, transparent 100%)` |
| Top chips | `.ed-atelier-top` absolute top/left/right 18px, z 3, flex between, `pointer-events: none`; `.ed-atelier-tag` inline-flex gap 8px, padding 6×12, bg `rgba(11,19,35,.82)`, border `rgba(255,255,255,.18)`, `backdrop-filter: blur(10px)`, mono 10.5/700 `.12em` uppercase white, contains `.ed-atelier-dot` (6px square accent with `box-shadow: 0 0 10px accent`); `.ed-atelier-arrow-btn` 36px square, same bg/border, white "→" 16px; card hover fills chip with accent, border accent, ink `#06222A`, `translate(2px, -2px)` (.35s expo) |
| Body | `.ed-atelier-body` relative z 3, padding `26px 26px 28px`, flex column gap 10; full card: **order 1**, `justify-content: flex-end`, padding `36px 40px`, `background: linear-gradient(145deg, rgba(16,24,40,.96) 0%, rgba(11,19,35,.98) 100%)`; `.ed-atelier-eyebrow` mono 11/700 `.14em` uppercase `var(--card-accent)`; `.ed-atelier-title` Inter `clamp(1.35rem, 2.2vw, 1.9rem)` / 800 / 1.08 / `-0.035em` white (wide & full: `clamp(1.6rem, 2.8vw, 2.3rem)`); `.ed-atelier-desc` 14.5 / 1.62 `--sw-ink-2` max 52ch |
| Responsive | ≤1060px: wide/med/third → span 6, min-h 360px; full → 1 col, media order 1 (min-h 240px, border-bottom instead of border-left), body order 2 (padding 28px). ≤680px: all cards span 12, min-h 320px |
| Live card map (FR/EN) | 01 Développement Web `--wide` accent `#42d5cf`, tag "Atelier 01 · 14 Avril", eyebrow "Track & Hackathon" · 02 Intelligence Artificielle `--med` `#7ea4e8`, tag "Atelier 02", eyebrow "14 Avril" · 03 AI Agents `--third` `#a78bfa`, tag "Atelier 03" · 04 Cybersécurité `--third` `#34d399`, tag "Atelier 04" · 05 Freelance & Entrepreneuriat IT `--third` `#ffd98a`, tag "Atelier 05" · 06 AI Automation — n8n `--full` `#42d5cf`, eyebrow "14 Avril", **no `.ed-atelier-top`** (so no tag/dot/arrow chip), body ends with an inline-styled teal "Découvrir l'atelier →" line (`margin-top:8px`, mono 11/700 `.12em` uppercase `#42d5cf`) |
| Image weight | Six 1344×756 JPGs (420–644 KB each, ~2.9 MB total) loaded lazily; markup declares 1600×900 |

Footer link under grid: wrapper `margin-top:36px` + `.ed-btn-outline` → `/themes` ("Voir les six thématiques en détail →"; EN `/en/themes`).

#### Split lists, gallery, partners, CTA, FAQ, footer

| Component | Classes | Spec |
| :--- | :--- | :--- |
| Split layout | `.ed-split` | `0.44fr / 0.56fr` gap `36px 64px`, align start → 1 col ≤900px |
| Sticky left column | `.ed-sticky` | `position: sticky; top: 96px` → static ≤900px; holds kicker + `.ed-h2` (`margin-top:16px` inline) + `.ed-p` |
| Ruled list | `ul.ed-ruled-list` (`data-reveal-group`) > `li` (`data-reveal-item`) > `.idx` + span | Top hairline, li flex align baseline gap 20, padding 22px 0, bottom hairline, Inter `clamp(1.05rem,1.5vw,1.25rem)`/700 `#F0F4FC`; hover padding-left 14px + teal text (.3s expo); `.idx` mono 11/700 teal. Used by Audience `#equipe` (6 items) and Why participate `#pourquoi-participer` (6 items) |
| Gallery | `.ed-gallery` > `figure.ed-shot.ed-shot--wide` + `div.ed-shot--side` > 2 × `figure.ed-shot` | 12 cols gap 24px; wide span 7 media 16/13; side span 5 column gap 24, each media 16/11; figure border `rgba(148,163,184,.2)` bg `#0B101C`, `cursor: zoom-in`, `data-parallax` (`20` / `-16`), `data-lightbox-src` (WebP) + `data-lightbox-alt`; `<picture>` WebP + JFIF fallback; image hover `scale(1.05)` .75s expo; `figcaption` top hairline padding 14×18 flex between mono 11/`.08em` uppercase `#C7D2E2` with `[+]`; ≤900px full width |
| Lightbox | `#sw-lightbox.sw-lightbox` > `.sw-lightbox-inner` > `.sw-lightbox-close` + `.sw-lightbox-img` + `.sw-lightbox-cap` | Fixed full-screen `rgba(6,10,20,.94)` + blur 12, z 200; inner max `min(1120px,100%)`; image max-height 78vh, 1px strong border; close 40×40 square absolute top −18/right 0, bg `--sw-bg` white; caption mono 12/`.08em` uppercase `#C7D2E2` centered margin-top 12; opacity transition .25s; `role="dialog" aria-modal="true" aria-hidden` |
| Partners | `.ed-partners` > 2 × `a.ed-partner` > `<picture>` | 2 bordered cells, top+bottom hairlines, padding 48×32, left divider, hover `rgba(22,32,54,.55)`; logo height 84px contain; SOLICODE Tanger → solicode.co, Artvot → artvot.com; 1 col ≤720px |
| Sponsors section | `.ed-section.ed-section--alt` inline `padding:56px 0` | `.ed-section-top` inline `margin-bottom:0`, violet kicker `08 — Sponsors`, `.ed-h2` inline `font-size:clamp(1.8rem,4vw,3.2rem)` "Nos sponsors seront annoncés prochainement." |
| CTA finale | `.ed-cta` > `img.ed-cta-bg` + `.ed-wrap.ed-cta-inner` (`data-reveal`) | Section padding `clamp(56px, 8vw, 96px) 0`, bottom hairline, overflow hidden; aurora image absolute `inset -10% 0`, height 120%, opacity .45, GSAP scrub; `::after` vertical navy scrim; content in 1240px wrap: teal kicker "09 — Inscriptions · Ouverture le 20 mars 2027", `.ed-cta-title` Inter `clamp(2.2rem, 5vw, 4.2rem)`/0.96/900/`-0.045em` uppercase "Rejoignez<br><span teal>SOLIWAYS 2027</span>", `.ed-p` inline `#C7D2E2` (`margin-top:24px`), action row inline flex wrap gap 14 margin-top 36: `.ed-btn-primary` mailto "Être prévenu de l'ouverture →" (`data-magnetic="0.22"`) + `.ed-btn-outline` `/inscription` |
| Practical info + FAQ | `.ed-split` > `aside` (`data-reveal`) with `dl.ed-facts` + `.ed-faq` (`x-data="faqAccordion"`, `data-reveal`) | `dl.ed-facts`: top hairline; each row flex between gap 20 padding 16px 0, bottom hairline, 14px; `dt` mono 11/700 `.1em` uppercase muted; `dd` 700 white right-aligned max 280px (Dates inline `#42D5CF`, Inscriptions inline `#FFD98A`). FAQ: top hairline; each `.ed-faq-item` bottom hairline, `.is-open`; `.ed-faq-btn` full-width flex between gap 18, padding 22px 0, transparent, white Inter `clamp(1rem,1.4vw,1.15rem)`/700, hover/open teal; `.ed-faq-plus` mono 20 teal (rotates 45° when open, .35s expo); `.ed-faq-wrap` grid rows 0fr→1fr (.4s expo) > `.ed-faq-inner` overflow hidden > `.ed-faq-body` padding 0 0 24, 15/1.72 `#A5B2C5` max 68ch; 8 FAQ items (first open by default); item 7 contains inline teal underlined mailto link |
| Footer | `footer.ed-footer` > `.ed-wrap` > `.ed-footer-grid` + `.ed-footer-bottom` | bg `#0B101C`, padding 64px 0 36px; grid `1.4fr 1fr 0.9fr 1fr` gap 36 (>2 cols ≤900, 1 col ≤560); col 1: logo-nav-dark inline 34px + paragraph 14/1.7 `#91A2B8` max 34ch inline; cols titled `h3` mono 11/700 `.14em` uppercase muted (`Navigation`, `Informations`, `Contact`); `ul` grid gap 8 14px; links `#C7D2E2` → hover teal; inline teal for English version & email; bottom bar margin-top 52, padding-top 24, top hairline, flex between wrap gap 14, mono 11 `#91A2B8`: copyright + "Haut de page ↑" anchor to `#accueil` |
| Back to top | `button.ed-totop` inside `x-data="scrollTop"` with `x-cloak x-show="visible" x-transition` | 44×44 square fixed right/bottom 24, z 80, bg `--sw-bg`, 1px `rgba(66,213,207,.45)`, teal `↑`; hover fills `#42D5CF` with `#06222A`; appears > 400px, smooth scroll to top |

**Landing section order (FR / EN IDs):** header drawer → `#accueil` / `#home` hero + ledger → marquee → `#a-propos` / `#about` (section-top, vision split, stats row, pillars) → `#programme` / `#program` (tabs + day panel, alt) → `#thematiques` / `#themes` (atelier grid) → `#equipe` / `#team` (split + ruled audience list, alt) → `#pourquoi-participer` / `#why-join` (split + ruled reasons) → `#galerie` / `#gallery` (contact-sheet gallery, alt) → `#partenaires` / `#partners` → `#sponsors` (alt, shared ID) → `#inscriptions` / `#registration` (CTA finale) → `#pratique` / `#practical` (facts + FAQ) → footer → lightbox → FAB.

<!-- APPEND -->
