# Bean Gallery — Lust Edition

- **Occasion:** Lust / Distorted Perception — custom app occasion every June 6 (IST)
- **Theme ID:** `lust`
- **Primary reference color:** `#573B48`
- **Deliverables:** 29 transparent WebP icons, 3 continuously looping GIFs, this implementation brief
- **Base design:** [General UI](../general/UI-DESIGN-REFERENCE.md) and the existing seasonal redesign pattern.

## 1. Visual direction

A dark, contemplative burgundy interface with fractured mirrors, repeating reflections, faceted glass and muted rose highlights. The visual metaphor explores how fixation can distort perception and create an illusion of desire everywhere. Keep the artwork symbolic, non-explicit and suitable for a general-purpose gallery; do not imply that desire itself is harmful or make clinical claims. Do not add sexual imagery to UI controls.

- Preserve the existing Bean Gallery brand, features, navigation, labels and behavior.
- Use original symbolic artwork to support the occasion. Keep existing legacy asset filenames, even where their names contain "mr-bean".
- All app chrome, icons and decorative elements use the burgundy family. Media content remains in its native colors.
- The theme must be recognizable through its palette even if no icon is visible.
- No banners, extra labels, intrusive decorations, audio, autoplay music, or new pop-ups.
- Prioritize clarity, accessible contrast and low-motion interaction.

## 2. Canonical design tokens

Use these values only while the Lust Edition is active. The primary color is the exact base `#573B48`; lighter and darker shades provide contrast and hierarchy.

| Token | Value | Purpose |
|---|---|---|
| `--theme-base` | `#573B48` | Canonical occasion tone |
| `--bg` | `#2C202A` | Main fallback |
| `--panel` | `#48303D` | Cards and standard panels |
| `--panel-raised` | `#573B48` | Raised surfaces |
| `--inset` | `#382734` | Wells and compact summaries |
| `--input-bg` | `#301F2B` | Fields |
| `--text` | `#F8EEF1` | Primary text |
| `--muted` | `#DEC9D0` | Secondary text |
| `--line` | `#846575` | Separators |
| `--control-line` | `#B28D9B` | Input outlines |
| `--accent` | `#D9B3C3` | Selected state and primary action |
| `--accent-hover` | `#F0CDDA` | Hover |
| `--on-accent` | `#371F2D` | Text on primary fill |
| `--secondary` | `#573B48` | Secondary button |
| `--selected-bg` | `#714F60` | Selected cards |
| `--link` | `#EAC6D1` | Breadcrumbs and links |
| `--viewer-bg` | `#1D141C` | Media viewer canvas |
| `--danger` | `#9A3445` | Destructive fill |
| `--danger-hover` | `#B94458` | Destructive hover |
| `--error` | `#FFD0D4` | Error text |
| `--success` | `#A9E2CB` | Completed/connected |
| `--warning` | `#F5D4A0` | Waiting/retry |
| `--info` | `#B9D5F2` | Informational status |
| `--overlay` | `rgba(26, 15, 23, .82)` | Modal backdrop |

Functional status colors are restrained exceptions to monochrome so users can distinguish errors, warnings and successful operations. Always supplement color with icons, labels or another explicit state indicator.

### Background

Use one continuous ambient background behind every app page, including uploader. No external background art or dependency is required.

```css
background-color: #573B48;
background-image:
  radial-gradient(ellipse at 50% 0%, rgba(218, 167, 190, .14), transparent 55%),
  radial-gradient(ellipse at 95% 95%, rgba(29, 14, 24, .42), transparent 55%),
  linear-gradient(145deg, #6C4B59 0%, #573B48 43%, #2C202A 100%);
```

The exact theme base appears in the middle of the gradient and raised surfaces. Avoid harsh black, purple accents, repeated textures on every card and highly saturated highlights. Avoid fixed-background jitter on mobile.

### Surface hierarchy

| Surface | Treatment |
|---|---|
| Gallery header | Transparent with no divider so the page background continues behind the brand |
| Search toolbar | Solid `#2C202A` without backdrop blur |
| Gallery cards | Panel fill, 1px line, 14px radius |
| Folder tiles | Lightly raised burgundy gradient, 14px radius |
| Menus/dialogs | Raised panel, 16px radius, soft dark shadow |
| Input fields | Inset surface, 10px radius, 1px visible outline |
| Selected item | 2px dusty-rose outline and selected tint |
| Hover | Pale outline, at most 2px lift on fine pointers |
| Error item | Neutral surface + explicit error label and contrast outline |

Card shadow: `0 8px 24px rgba(24,11,20,.27)`. Floating shadow: `0 18px 54px rgba(24,11,20,.48)`.

## 3. Typography

Maintain the existing system UI stack for everyday operation:

- App: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
- Base: 15px/1.5; brand: 22px/1.2, weight 750; mobile brand: 18–20px.
- Section headings: 16–18px, weight 700.
- Controls: 14–15px, weight 600–700. Filename: 14px/600; metadata: 12–13px.
- Uploader: 16px/1.6; page title: `clamp(26px,4vw,38px)`.
- Commands: `ui-monospace, SFMono-Regular, Consolas, monospace`.
- Use tabular numerals on file counts, dates, versions, bytes and progress.
- Optional editorial occasion artwork may use a light serif and generous letter spacing. Never apply thin serif text to dense controls or metadata.
- Do not load remote fonts. Maintain the existing app name without adding an occasion banner.

## 4. Layout

- Existing component hierarchy, max width 1500px, padding `clamp(16px,4vw,52px)`.
- Spacing scale: 4, 8, 12, 16, 24, 32px.
- Controls: 10px radius, approximately 10px 14px padding, minimum 44×44 CSS px touch targets.
- Desktop media grid: `repeat(auto-fill,minmax(190px,1fr))`, gap 16px.
- At 560px and below: two columns, `repeat(2,minmax(0,1fr))`, gap 10px, side padding 12–16px.
- Cards: square thumbnails, `object-fit:cover`; full media previews: `object-fit:contain`.
- The header scrolls with the page. Search sticks to the top, below the music player when visible. The offset follows the player’s measured height.
- No body-level horizontal overflow even at 320px; constrain menus, tables and command panels internally.

## 5. Component design

### 5.1 Header and brand
Use the round mirrored heart favicon, 40–44px desktop, 36–40px mobile, with a subdued rose-silver ring. Brand text stays clear. Settings uses closed/open gear variants. Keep the existing header height, branding and account menu behavior.

### 5.2 Settings menu
Scrollable raised burgundy surface, 16px radius. Use corresponding seasonal art at 26–32px and preserve all labels, ordering, event listeners and controls: folder setup, video download, frontend update, uploader download, commands, folder creation/icons, sorting, resume, preview visibility, changes, hidden files, recycle bin, storage, background sync, clear index, logout.
- Neutral off switch with clear thumb; dusty rose on state with dark thumb and explicit semantics.
- Keep destructive rows separated; retain confirmations.
- Constrain height to viewport; mobile popover stays within available width.

### 5.3 Gallery toolbar
Search and date inputs are dark inset. Use a dusty-rose segmented Gallery/Likes active state, dark inactive surfaces, existing counters. Sync uses matching static artwork; animation appears only during actual sync activity.
- Selected count and bulk actions remain visible, including destructive styling.
- Desktop retains its existing arrangement and wrapping.
- Mobile search spans available width, Gallery/Likes share a compact row, date/sync occupy remaining slots, and bulk actions wrap below. Preserve accessible labels for icon-only controls.

### 5.4 Status and feedback
Use existing connection status, Telegram queue status, upload progress, loading, new-item suggestions and toasts.
- Connection/completion: success color plus label.
- Sync/progress: rose-silver indicator; waiting or retry: warning color plus status.
- Errors: error color + concrete message; retain existing retry and dismiss behavior.
- Waiting GIF appears only during actual waiting; no fake progress.
- Toasts: raised burgundy panel with semantic border, text and accessible live region.

### 5.5 Folder navigation and recycle bin
Hide the Folders panel when Home has no folders. Keep navigation and actions available inside an empty folder.

The folder panel uses raised burgundy cards and dusty-rose breadcrumbs. Folder artwork 56–72px, initial overlay legible, user-selected custom artwork retained.
- Add/back/move/rename/delete controls use correct filename mapping and existing functionality.
- Restore neutral/dusty rose; permanent delete danger colored, with confirmation.
- Folder icon picker marks selection using outline + check. Retain previews, drag/drop, paths and counts.

### 5.6 Media gallery
Media cards use square previews and burgundy metadata areas. Date pill has sufficiently opaque dark backing. Selection outline is 2px without layout shifts, plus existing checkboxes.
- Like/hide/select/context controls retain original meanings and hit areas.
- Selected marquee: `rgba(217,179,195,.16)` fill with dusty-rose border.
- Context menu raised burgundy, clear hover and destructive state.
- Low-motion placeholders. Preserve lazy-loading, filename truncation and thumbnail colors. Never tint the actual image/video.

### 5.7 Media viewer and preview dialog
Use overlay and raised burgundy chrome, 16px corners; viewer canvas near-black burgundy. Keep media controls, title, metadata, download/share, editing/export, zoom, keyboard close, focus restoration, scroll lock and native playback.
- Keep original colors of photos, videos, PDFs, documents, CSV/HTML and audio artwork.
- Tables: readable burgundy header, alternating rows, horizontal scrolling within container.
- Small screen viewer: use `100dvh` with `100vh` fallback and safe-area padding.

### 5.8 Other dialogs and forms
Apply same dialog style to Telegram login and folder picker, video download, new-item routing, folder icon manager, changes, file details, sharing and media editor.
- Visible field labels and outline, readable validation message, focus ring.
- Primary dusty-rose fill + dark text; secondary neutral outline; destructive red fill.
- Long lists and previews scroll inside the dialog. Preserve network requests, validations, authentication and metadata schemas.
- No decorative theme elements in exported media.

### 5.9 Uploader page
Apply theme to the separate uploader/download page as well (`src/uploader.css`).
- Same viewport gradient, favicon and typography family.
- Preserve narrow centered content and existing labels.
- Main content raised burgundy card, 16–18px radius; commands inset monospaced panels, existing copy behavior.
- Progress track dark; fill dusty rose; success and failure semantic colors.
- Ensure mobile scrolling and wrapping, not a new marketing landing page.

## 6. Interaction rules

| State | Treatment |
|---|---|
| Primary | `linear-gradient(180deg,#F0CDDA,#D9B3C3)`, dark text |
| Hover | `#F0CDDA`, modest shadow |
| Secondary | `#573B48`, light text, visible outline |
| Ghost | Transparent, hover raised burgundy |
| Destructive | `#9A3445`, light text; hover `#B94458` |
| Selected | Dusty-rose outline + check/pressed indicator |
| Focus | 2px `#F0CDDA`, 3px offset |
| Disabled | Reduced contrast, disabled semantics, no interaction |
| Busy | Existing real status/progress, prevent duplicate actions |

Transitions: 140–180ms for hover/border; 180–240ms for popover/dialog. No continuous background animation. Keep full keyboard navigation, explicit labels, tab order, `aria-expanded`, `aria-pressed`, `aria-checked`, and live-region feedback.

## 7. Asset inventory and mapping

The shared asset mapping loads the pack from `public/lust/`. Preserve normal fallbacks under `public/general/`, all original logical names and parenthetical suffixes.

| Area | Exact filenames |
|---|---|
| Brand/settings | `favicon.webp`, `settings-open(1).webp`, `settings-closed(1).webp`, `logout-icon(1).webp` |
| Gallery | `gallery-icon.webp`, `likes-icon.webp`, `sync-icon(1).webp`, `hidden-icon.webp`, `hide-preview-icon.webp`, `show-preview-icon(1).webp`, `resume-gallery-icon(2).webp` |
| Folders | `folder-icon.webp`, `folder-add-icon.webp`, `folder-back-icon.webp`, `folder-move-icon.webp`, `folder-delete-icon.webp`, `folder-rename-icon.webp`, `folder-icons-icon.webp`, `choose-folders-icon.webp` |
| Backup/tools | `changes-icon.webp`, `storage-icon(1).webp`, `clear-index-icon.webp`, `recycle-bin-icon(2).webp`, `upload-status-icon(1).webp`, `sort-new-files-icon(1).webp`, `background-sync-icon.webp`, `copy-run-command-icon.webp`, `delete-all-files-icon.webp`, `download-uploader-icon.webp` |

29 individual WebP assets: square 512×512, lossless WebP with transparent backgrounds. Keep aspect ratio, `object-fit:contain`, and original colors. Use a static icon or status text if an animation cannot play.

| GIF | Role |
|---|---|
| `waiting.gif` | Waiting/loading — faceted-glass hourglass |
| `mr-bean-sync-v2.gif` | Cloud sync — cloud and arrows |
| `mr-bean-sync-v2(1).gif` | Optional alternate sync artwork with circular arrows and a fractured mirror |

3 GIFs: 352×352, 12 frames each, 180ms/frame, 2.16s nominal full cycle, infinite loop. Only render continuous motion during the relevant activity. Do not convert to WebP or video. The legacy filenames are intentional; the artwork uses original symbolic objects rather than a recognizable character.

## 8. Motion and accessibility

- No flashing, full-page moving gradient, forced audio or looping decoration behind text.
- With `prefers-reduced-motion:reduce`, hide animated GIFs in favor of same-named available static control icons or meaningful status text; retain loading state and all user feedback.
- Target WCAG AA (4.5:1 ordinary text, 3:1 large text and meaningful control boundaries); verify actual composited contrast in the live UI.
- Preserve semantically useful success, danger and warning colors plus non-color labels.
- Honor forced-colors/high contrast and native control behavior.
- Do not add keyboard traps; preserve original focus restoration and accessible dialog labels.
- Keep decoration noninteractive, `pointer-events:none`, `aria-hidden="true"` if any is introduced.

## 9. Scoped CSS starting point

```css
html[data-occasion="lust"] {
  color-scheme: dark;
  --theme-base: #573B48;
  --bg: #2C202A;
  --panel: #48303D;
  --panel-raised: #573B48;
  --inset: #382734;
  --input-bg: #301F2B;
  --text: #F8EEF1;
  --muted: #DEC9D0;
  --line: #846575;
  --control-line: #B28D9B;
  --accent: #D9B3C3;
  --accent-hover: #F0CDDA;
  --on-accent: #371F2D;
  --secondary: #573B48;
  --selected-bg: #714F60;
  --link: #EAC6D1;
  --viewer-bg: #1D141C;
  --danger: #9A3445;
  --danger-hover: #B94458;
  --error: #FFD0D4;
  --success: #A9E2CB;
  --warning: #F5D4A0;
  --info: #B9D5F2;
  --overlay: rgba(26,15,23,.82);
  --sticky-bg: #2C202A;
  --primary-gradient: linear-gradient(180deg,#F0CDDA,#D9B3C3);
  --folder-gradient: linear-gradient(145deg,#573B48,#48303D);
  --page-gradient:
    radial-gradient(ellipse at 50% 0%,rgba(218,167,190,.14),transparent 55%),
    radial-gradient(ellipse at 95% 95%,rgba(29,14,24,.42),transparent 55%),
    linear-gradient(145deg,#6C4B59 0%,#573B48 43%,#2C202A 100%);
  --card-shadow: 0 8px 24px rgba(24,11,20,.27);
  --floating-shadow: 0 18px 54px rgba(24,11,20,.48);
  --radius-control: 10px;
  --radius-card: 14px;
  --radius-dialog: 16px;
}
html[data-occasion="lust"] body {
  color: var(--text);
  background-color: var(--theme-base);
  background-image: var(--page-gradient);
  background-repeat: no-repeat;
  background-size: cover;
  min-height: 100vh;
  min-height: 100dvh;
}
html[data-occasion="lust"] :where(
  button, a[href], input, select, textarea, [tabindex]
):focus-visible {
  outline: 2px solid var(--accent-hover);
  outline-offset: 3px;
}
```

### Existing CSS migration

| Existing token/value | Scoped equivalent |
|---|---|
| `#111318` | `var(--bg)` |
| `#1b1e26` | `var(--panel)` |
| `#f4f5f8` | `var(--text)` |
| `#9ba3b4` | `var(--muted)` |
| `#2b303a` | `var(--line)` |
| `#8a74ff` | `var(--accent)` |
| `#9c3c50` | `var(--danger)` |
| `#101218` | `var(--input-bg)` |
| `#353945` | `var(--secondary)` |
| `#272b35` | `var(--folder-gradient)` (background) or raised panel |
| `#14171e` / `#252834` | `var(--inset)` / `var(--panel-raised)` by role |
| `#514b73` | Accent for selected/hover, control-line otherwise |
| `#ff718b` | Error for error text; retain recognizable like state |
| `#d8d2ff` / `#b7aaff` | Text / link by role |

Do not globally replace colors: ordinary themes, media viewer content and code highlighting must remain intact. Adapt to the actual selectors and existing variables, including late overrides in `src/overrides.css`.

## 10. Occasion activation and integration

June 6 is a custom date for this app. On opening or refreshing the gallery or uploader, `public/seasonal-theme.js` checks the date in Asia/Kolkata. From midnight on June 6 until midnight on June 7 each year, it sets `data-occasion="lust"` and activates the burgundy palette in `public/seasonal.css`.

The existing Keep icons option can extend this theme after June 6. The choice belongs to that year’s date. A scheduled occasion takes priority over an extension.

## 11. Acceptance checklist

- [ ] Desktop 1280/1440px and tablet 768px: toolbar, header, folders and grid use space correctly.
- [ ] Mobile 320/360/390/560px: two gallery columns, no body horizontal overflow, reachable controls.
- [ ] All 29 WebP files and 3 GIFs resolve with exact filenames and no 404s.
- [ ] GIFs loop only during actual waiting/sync activity; reduced motion fallback works.
- [ ] All states: default, focused, hover, selected, busy, disabled, liked, hidden, warning, success, error.
- [ ] Actual media content is unchanged, unfiltered and fully usable.
- [ ] Folder actions, navigation, sorting, likes, search, date filters, selection, bulk actions and recycle bin work.
- [ ] Telegram login, queue, sync, backup, sharing and uploader retain functionality.
- [ ] Dialogs, menus and long content scroll within viewport; keyboard-only interaction works.
- [ ] Real contrast is verified, including input outlines and focus rings.
- [ ] No unintentional violet accent in seasonal chrome, no excessive decoration, no screen-wide animation.
- [ ] Normal theme and other occasion themes restore correctly; no leftover palette/animation.
- [ ] No new runtime errors, no missing files and no unnecessary external dependencies.
