# Bean Gallery — Christmas UI Redesign

**Theme name:** Christmas at Bean's Gallery  
**Design direction:** Premium festive dark mode · evergreen forest · warm gold lights · cranberry accents  
**Scope:** Complete seasonal UI theme, including the gallery, folders, settings, all dialogs, media previews and uploader page.  
**Base reference:** `UI-DESIGN-REFERENCE.md` (existing Bean Gallery implementation).

This is the target design specification for the Christmas theme, not a description of the currently deployed app. Apply it to the existing application without changing its functionality or replacing its normal theme permanently.

## 1. Visual concept

Create the feeling of a cozy Christmas evening: a deep evergreen and burgundy ambient background, warm champagne-gold highlights, ivory text, subtly frosted glass and playful Christmas-themed Mr. Bean icons.

- Preserve the recognizable Bean Gallery identity, favicon, media-first experience and existing feature set.
- Use forest green for surfaces, gold for primary actions and selected states, and cranberry for limited festive highlights and clear destructive states.
- Use tasteful Christmas lights, tiny snowflakes or soft gold glows only in the background and brand area. Avoid decorative clutter around every media card.
- Do not make the entire screen bright red or green. Keep photos, videos and documents in their original colors.
- No new promotional banners, unnecessary Christmas labels, music, autoplay sound, or mandatory festive pop-ups.
- Keep the application dark, compact and usable during long backup or file browsing sessions.

## 2. Design tokens

Replace the normal violet-led palette only when the Christmas theme is active. Use the following values as the canonical Christmas palette.

| Role | Christmas value | Usage |
| --- | --- | --- |
| Background `--bg` | `#091B16` | Solid fallback and base |
| Panel `--panel` | `#142F25` | Gallery cards, standard panels |
| Raised panel `--panel-raised` | `#1C3A2E` | Menus, dialog surfaces, folder tiles |
| Inset `--inset` | `#0D211B` | Summaries, wells, placeholder |
| Input `--input-bg` | `#0B2119` | Search, filters, forms |
| Text `--text` | `#FFF8E9` | Main readable text |
| Muted `--muted` | `#BDCBBF` | Secondary text and metadata |
| Border `--line` | `#355447` | Default separators and edges |
| Control border `--control-line` | `#6A8A78` | Input boundaries and outlined controls |
| Primary `--accent` | `#F2C66D` | Primary buttons, selected tabs, focus |
| Primary hover `--accent-hover` | `#FFDB8B` | Hover and pressed highlights |
| On primary `--on-accent` | `#19251B` | Text and symbols on gold |
| Secondary `--secondary` | `#274638` | Neutral/secondary actions |
| Selected fill `--selected-bg` | `#304638` | Selected cards and settings rows |
| Breadcrumb/link `--link` | `#F6D991` | Current paths and links |
| Christmas red `--festive-red` | `#B92E45` | Small decorative accents, active heart fill |
| Danger `--danger` | `#95283B` | Destructive button fill |
| Danger hover `--danger-hover` | `#AC3247` | Destructive hover |
| Error/like text `--error` | `#FF9DAA` | Errors and like emphasis |
| Success `--success` | `#80E1AA` | Connected, upload completed, success |
| Warning `--warning` | `#FFD68B` | Queue warnings, retry |
| Information `--info` | `#A8DCF1` | Info and neutral sync status |
| Viewer canvas `--viewer-bg` | `#080D0B` | Unmodified media display |
| Snow `--snow` | `#F8FCFF` | Small background decorations |
| Overlay `--overlay` | `rgba(3, 10, 7, .79)` | Modal backdrop |

Gold replaces violet as the primary/selection color. Red still means destructive/error or a liked item when used inside the relevant control, not active selection. Always pair semantic colors with a label, icon or explicit state indicator.

### Background gradient

Apply one consistent viewport-covering background behind the application, including on the uploader page. The flat fallback must render immediately.

```css
background-color: #091B16;
background-image:
  radial-gradient(ellipse at 5% 0%, rgba(44, 113, 75, .32), transparent 42%),
  radial-gradient(ellipse at 100% 0%, rgba(159, 39, 62, .28), transparent 35%),
  radial-gradient(ellipse at 85% 100%, rgba(204, 155, 61, .09), transparent 48%),
  linear-gradient(135deg, #112E24 0%, #091B16 55%, #27141A 100%);
```

- Green dominates the upper-left and middle; burgundy is restrained to the far right/bottom corners.
- Gold ambient highlights must remain subtle, with no bright area behind text.
- Do not repeat the gradient on every individual card.
- Avoid `background-attachment: fixed` on mobile; use a fixed non-interactive decorative layer if necessary.
- No external background image is required. The design remains complete when decoration is disabled.

### Surfaces and elevation

| Surface | Treatment |
| --- | --- |
| Gallery header | Transparent with no divider so the page background continues behind the brand |
| Search toolbar | Solid `#0A1D16` without backdrop blur |
| Standard card | `#142F25`, 1px `#355447` border, 14px radius |
| Folder tile | Subtle internal gradient `#1C3A2E → #142F25`, 14px radius |
| Dropdown / dialog | `#142F25` or `#1C3A2E`, 16px radius, stronger shadow |
| Inset / command field | `#0D211B`, 10px radius |
| Selected card | 2px gold outline without changing layout dimensions, subtle selected tint |
| Hovered card | Gold-tinted border and lift of at most 2px on hover-capable devices |
| Error card | Neutral dark surface with pale error label and danger-colored outline |

Use shadows sparingly: `0 8px 24px rgba(0,0,0,.25)` for cards; `0 18px 54px rgba(0,0,0,.44)` for floating surfaces. Keep glow limited to selected controls and the brand.

## 3. Typography

Keep the existing system font stack to avoid loading remote fonts and preserve readability.

- App font: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
- Base: 15px / 1.5; primary title: 22px / 1.2, weight 750; mobile title: 18–20px.
- Section headings: 16–18px, weight 700.
- Regular controls: 14–15px, weight 650 (or nearest supported weight).
- Filename: 14px, weight 600. Metadata and date badges: 12–13px.
- Uploader: 16px / 1.6; fluid hero title `clamp(26px, 4vw, 38px)`.
- Commands/code: `ui-monospace, SFMono-Regular, Consolas, monospace`.
- Use tabular numerals on file counts, dates, versions, progress and storage numbers.
- Display the existing app name. Do not add a cursive Christmas heading to everyday screens.
- Allow filenames and paths to wrap or truncate appropriately. Full values must be available in detail or preview views.

## 4. Layout and spacing

Use the existing component hierarchy; no new navigation model.

- Max content width: 1500px; horizontal padding: `clamp(16px, 4vw, 52px)`.
- Main spacing rhythm: 4, 8, 12, 16, 24, 32px.
- Inputs and buttons: 10px radius, normal padding 10px 14px; minimum interactive target 44×44 CSS px.
- Standard media grid: `repeat(auto-fill, minmax(190px, 1fr))`; 16px gap.
- At 560px and below: exactly two equal gallery columns using `repeat(2, minmax(0, 1fr))`; 10px gap; 12–16px side padding.
- Media thumbnails stay square, `object-fit: cover`; full previews remain `object-fit: contain`.
- The brand header scrolls with the page. The search toolbar sticks to the top, directly below the music player when visible. Its offset tracks the player’s full height as controls wrap and returns to zero when the player closes.
- Ensure no body-level horizontal scroll at 320px viewport width. Scroll overflowing tables/code inside their own containers.

## 5. Complete component redesign

### 5.1 App header and account/settings control

- Keep the brand row with the round Christmas favicon, app name and settings control.
- Favicon: 40–44px desktop, 36–40px mobile, subtle gold ring and soft glow; no recoloring of the artwork itself.
- Brand text ivory; if a small decorative dot or detail already exists, make it gold.
- Settings icon uses the Christmas closed/open variants according to the existing state. Button: dark green surface, warm gold hover/focus border.
- Optional single string of tiny warm lights within the header's decorative background; non-interactive, not overlapping logo, text or controls.
- Keep the header compact and reserve space for the Christmas music player above it.

### 5.2 Settings menu

- Use evergreen raised surface, gold-tinted section separators, 16px radius and readable ivory text.
- Preserve all existing actions, order, switches, event listeners and labels: folder setup, video download, frontend update, uploader download, copy/run commands, folder creation/icons, sort and resume, preview visibility, changes, hidden files, recycle bin, storage, background sync, clear index and logout.
- Each row: icon 26–32px, label, existing status/toggle at the right, minimum target 44px.
- Hover row: `#274638`; selected/checked row: `#304638` with gold state indicator.
- Switch off: muted outline and neutral thumb; on: gold track with dark thumb/mark. Keep accessible on/off state and label.
- Keep destructive actions visually separated from ordinary actions using danger styling; retain original confirmation behavior.
- Limit menu to available viewport height, scroll internally; on mobile use a viewport-contained popover anchored to the account control.

### 5.3 Gallery toolbar

- Search: dark inset surface, 1px control border, ivory input, muted placeholder and clear button if already present.
- Date filter: same visual family as search; readable selected dates and gold focus outline.
- Gallery/Likes tabs: a green segmented control. Active tab gold with dark text; inactive tabs ivory on green. Keep original counts with tabular numerals.
- Likes indicator remains cranberry/pink, with a distinct filled-heart state.
- Sync button: existing Christmas sync art inside a dark button or gold-outlined control; animation only during the existing sync activity state.
- Selection mode: same compact toolbar, gold selected-item count and explicit bulk actions. Danger actions remain red.
- Desktop: retain the existing arrangement and allow wrapping when space is limited.
- Mobile: search spans both columns at top; Gallery/Likes share a row; date and sync occupy remaining compact grid slots, with selection actions wrapped below as required. Existing icon-only controls must retain accessible names.

### 5.4 Status and feedback

- Connected/completed: success green, text/icon plus status.
- Syncing/activity: gold or ice-blue progress indication, existing animated Christmas sync GIF when applicable.
- Telegram queue: green inset panel with clear numeric queue progress; warning amber for waiting/retry; error pink for failures.
- New items suggestion: subtle gold border, readable message and existing action controls.
- Loading/empty state: center the Christmas `waiting.gif` in an appropriately sized region only while relevant. Show a real status message; no fake progress.
- Toasts: dark elevated panel, semantic 3px left border, icon and message; keep existing dismissal and live-region behavior.
- Do not use red/green color alone to distinguish status. Preserve `aria-live` announcements without announcing decorative motion.

### 5.5 Folder navigation and recycle bin

Hide the Folders panel when Home has no folders. Keep navigation and actions available inside an empty folder.

- Folder panel: evergreen surface with a restrained top border and gold breadcrumbs.
- Folder cards: 56–72px Christmas folder icon depending on available space; label below or beside according to existing layout. Preserve folder initials as legible overlays with dark backing where needed.
- Desktop folders use existing flexible layout. Mobile folder controls can wrap or become icon-only with accessible labels.
- Back, create, rename and move controls use their matching seasonal art, neutral surfaces and gold hover/focus.
- Delete uses matching Christmas icon but danger semantic styling with the existing confirmation.
- Recycle bin panel: evergreen background; restore is neutral/gold; permanent delete stays red.
- Folder icon settings dialog: selected icon tile shows gold outline + check mark; preserve custom images, mappings and previews.
- Keep path navigation, drag/drop or move functionality, folder counts and file operations unchanged.

### 5.6 Media gallery cards

- 14px corners, square media preview and green metadata area; keep image content unobstructed.
- Date badge: compact dark translucent pill with ivory text over the existing thumbnail badge position; use sufficiently opaque dark backing over bright media.
- Filename and metadata below preview; long filenames do not change grid width.
- Like: cranberry filled heart when active; hide, select and more controls keep their original meanings and hit areas.
- Selected state: gold 2px outline and explicit checkbox/check mark. On dark selected gold checkboxes use dark check art for contrast.
- Marquee selection overlay: translucent gold, e.g. `rgba(242, 198, 109, .12)` with gold border; never alter the selected file set just for theme.
- Context menus: dark raised green surface, warm gold highlighted row, clear danger text for deletion.
- Placeholder: inset green, subtle static or low-motion skeleton; lazy loading behavior unchanged.
- No snowflake, Santa hat, colored overlay or glow on actual thumbnails.

### 5.7 Preview dialog and media viewers

- Modal overlay: `rgba(3, 10, 7, .79)`; dialog panel evergreen with a restrained gold-tinted border and 16px radius.
- Keep title/status, file metadata, download/share and existing edit/export actions.
- Header and footer controls can wrap; remaining space belongs to the media.
- Viewer canvas `#080D0B`; never tint images, videos, audio artwork, PDFs or rendered HTML.
- Preserve browser/video playback controls, zoom, navigation and media aspect ratio.
- CSV/table headers use deep evergreen (e.g. `#185347`) with ivory text; rows alternate between subtle neutral green surfaces; horizontal scroll inside the table.
- Keep original document readability (including white paper backgrounds), syntax highlighting and PDF/HTML rendering. Do not force a dark or green filter on document content.
- On small screens, viewer uses available `100dvh` height with a `100vh` fallback and safe-area padding; media area scrolls independently.
- Preserve keyboard close, Escape, focus restoration, dialog labeling and existing scroll lock.

### 5.8 All other dialogs and forms

Apply the same dialog, field and action system to Telegram login/folder picker, video download, new item routing, folder icon management, changes, file details, sharing and media editor.

- Heading ivory, descriptive text muted, field labels visible.
- Inputs: dark inset, 10px radius, 1px accessible boundary; focus: gold outline.
- Primary submit: gold gradient, dark text; cancel/secondary: green outlined; destructive submit: deep red with ivory text.
- Display validation messages using pale error text plus icon/message, not color alone.
- Long lists, file pickers and previews scroll within the viewport. Preserve labels, validation, network calls and confirmation semantics.
- Media editor canvas stays neutral; no seasonal overlays affect exported files.

### 5.9 Uploader/download page

Treat the separate uploader page in `src/uploader.css` as part of the Christmas redesign.

- Use the same viewport gradient, typography family and Christmas favicon.
- Preserve the existing narrower centered layout and page content. Do not add a landing-page marketing section.
- Main content card: evergreen raised panel, 16–18px radius, strong soft shadow.
- Primary download/upload action: warm gold with dark text and existing icon.
- Commands: inset dark panel, monospace text, separate copy action with accessible feedback.
- Version, file details and supporting copy in muted ivory/green gray.
- Upload/backup progress: gold progress fill on dark green track; completed progress becomes success green; failure uses danger text and existing retry behavior.
- Ensure comfortable scroll, wrapping and button sizing on mobile.
- Theme the uploader through the same activation mechanism; do not leave it violet while the gallery is Christmas-themed.

## 6. Buttons and interaction states

| State | Design |
| --- | --- |
| Primary | `linear-gradient(180deg, #FFDC8D, #F2C66D)`, dark text |
| Primary hover | `#FFDB8B`, subtle gold shadow |
| Secondary | `#274638`, ivory text, visible border |
| Ghost / icon | Transparent green family, hover `#274638` |
| Destructive | `#95283B`, ivory text, hover `#AC3247` |
| Selected / pressed | Gold outline, check/pressed indication and selected tint |
| Focus visible | 2px solid `#F2C66D`, 3px offset |
| Disabled | Reduced contrast/opacity, disabled semantics and no interaction |
| Busy | Existing progress indicator/status, prevent duplicate operations as existing behavior requires |

Do not recolor all icons via CSS filters. Keep the original artwork's colors. Buttons must have an obvious purpose; do not add decorative buttons.

Recommended transitions: 140–180ms for hover, background and border; 180–240ms for popover/dialog enter; no large layout shifts. Only apply card lift for fine-pointer hover.

## 7. Christmas assets

Use the Christmas asset pack already produced for Bean Gallery. Resolve existing logical paths through the app's occasion asset configuration and `OCCASION-ICONS.md`; do not assume the archive is itself a deployed directory.

The Christmas static pack contains the following exact WebP names:

| Area | Files |
| --- | --- |
| Brand/settings | `favicon.webp`, `settings-open(1).webp`, `settings-closed(1).webp`, `logout-icon(1).webp` |
| Gallery | `gallery-icon.webp`, `likes-icon.webp`, `sync-icon(1).webp`, `hidden-icon.webp`, `hide-preview-icon.webp`, `show-preview-icon(1).webp`, `resume-gallery-icon(2).webp` |
| Folders | `folder-icon.webp`, `folder-add-icon.webp`, `folder-back-icon.webp`, `folder-move-icon.webp`, `folder-delete-icon.webp`, `folder-rename-icon.webp`, `folder-icons-icon.webp`, `choose-folders-icon.webp` |
| Backup/tools | `changes-icon.webp`, `storage-icon(1).webp`, `clear-index-icon.webp`, `recycle-bin-icon(2).webp`, `upload-status-icon(1).webp`, `sort-new-files-icon(1).webp`, `background-sync-icon.webp`, `copy-run-command-icon.webp`, `delete-all-files-icon.webp`, `download-uploader-icon.webp` |

The animated Christmas pack contains:
- `waiting.gif`
- `mr-bean-sync-v2.gif`
- `mr-bean-sync-v2(1).gif`

All three must remain actual GIFs with their continuous loop behavior, not converted to static WebP or video. Present the waiting animation only in the existing relevant waiting state; present sync animations according to the existing sync state. Preserve filenames and file roles, including parenthetical suffixes.

Use transparent icon artwork, size by CSS with `object-fit: contain`, and avoid stretching. Ordinary fallback files remain available under `public/general/` as described by the current reference. Preserve user-selected custom folder icons.

## 8. Decorative motion and accessibility

- Optional snow: maximum 12 small, low-opacity flakes on desktop and 6 on mobile; decorative layer behind content, `pointer-events: none`, `aria-hidden="true"`. Prefer static snow or an unobtrusive finite introductory animation (maximum 4 seconds).
- Optional warm lights: small static gold dots, no flashing or pulsing contrast changes.
- Do not use continuous full-screen animation, animated gradients, or confetti over media. No audio.
- Follow `prefers-reduced-motion: reduce`: disable decorative animations, card movement and transition motion. For continuous GIFs, provide an available static first-frame alternative from the same artwork when reduced motion is enabled, while retaining the original GIF files and status text. If a static alternative cannot be installed, hide the animation and keep the status text visible.
- Keep keyboard navigation, accessible names, focus visibility, `aria-expanded`, `aria-pressed`, `aria-checked`, selection state and existing live regions.
- Aim for WCAG AA: 4.5:1 for normal text, 3:1 for large text and actionable visual boundaries. Test translucent surfaces and controls over actual backgrounds.
- Respect system high-contrast/forced-colors modes and ensure native form controls remain usable.
- Avoid heavy blur on weak mobile GPUs; if unsupported, use the solid surface color.

## 9. CSS implementation reference

Use the following as a scoped starting point. Variable names common to the current design (`--bg`, `--panel`, `--muted`, `--line`, `--accent`, `--danger`) are retained. Additional names are proposed theme tokens: map them to the actual existing selectors after inspecting the source files. Do not invent or replace feature selectors.

```css
html[data-occasion="christmas"] {
  color-scheme: dark;
  --bg: #091B16;
  --panel: #142F25;
  --panel-raised: #1C3A2E;
  --inset: #0D211B;
  --input-bg: #0B2119;
  --text: #FFF8E9;
  --muted: #BDCBBF;
  --line: #355447;
  --control-line: #6A8A78;
  --accent: #F2C66D;
  --accent-hover: #FFDB8B;
  --on-accent: #19251B;
  --secondary: #274638;
  --selected-bg: #304638;
  --link: #F6D991;
  --festive-red: #B92E45;
  --danger: #95283B;
  --danger-hover: #AC3247;
  --error: #FF9DAA;
  --success: #80E1AA;
  --warning: #FFD68B;
  --info: #A8DCF1;
  --viewer-bg: #080D0B;
  --snow: #F8FCFF;
  --overlay: rgba(3, 10, 7, .79);
  --sticky-bg: #0A1D16;
  --primary-gradient: linear-gradient(180deg, #FFDC8D, #F2C66D);
  --page-gradient:
    radial-gradient(ellipse at 5% 0%, rgba(44,113,75,.32), transparent 42%),
    radial-gradient(ellipse at 100% 0%, rgba(159,39,62,.28), transparent 35%),
    radial-gradient(ellipse at 85% 100%, rgba(204,155,61,.09), transparent 48%),
    linear-gradient(135deg, #112E24 0%, #091B16 55%, #27141A 100%);
  --folder-gradient: linear-gradient(145deg, #1C3A2E, #142F25);
  --card-shadow: 0 8px 24px rgba(0,0,0,.25);
  --floating-shadow: 0 18px 54px rgba(0,0,0,.44);
  --radius-control: 10px;
  --radius-card: 14px;
  --radius-dialog: 16px;
}

html[data-occasion="christmas"] body {
  color: var(--text);
  background-color: var(--bg);
  background-image: var(--page-gradient);
  background-repeat: no-repeat;
  background-size: cover;
  min-height: 100vh;
  min-height: 100dvh;
}

html[data-occasion="christmas"] :where(
  button, a[href], input, select, textarea, [tabindex]
):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
```

The root attribute is a proposed activation contract, not an assertion about the app's current HTML. If the existing occasion engine already exposes another root attribute/class, use that mechanism consistently instead. Avoid two independent theme states.

### Existing CSS migration map

| Existing recurring value | Christmas equivalent |
| --- | --- |
| `#111318` | `var(--bg)` |
| `#1b1e26` | `var(--panel)` |
| `#f4f5f8` | `var(--text)` |
| `#9ba3b4` | `var(--muted)` |
| `#2b303a` | `var(--line)` |
| `#8a74ff` | `var(--accent)` |
| `#9c3c50` | `var(--danger)` |
| `#101218` | `var(--input-bg)` |
| `#353945` | `var(--secondary)` |
| `#272b35` | `var(--folder-gradient)` (background only), or `var(--panel-raised)` |
| `#14171e` / `#252834` | `var(--inset)` / `var(--panel-raised)` by role |
| `#514b73` | `var(--accent)` for selected/hover outlines; otherwise `var(--control-line)` |
| `#ff718b` | `var(--error)` for text; active heart art can retain cranberry |
| `#d8d2ff` / `#b7aaff` | `var(--text)` / `var(--link)` by role |

Do not globally search-and-replace hex values: media/document syntax, nonseasonal themes and semantic colors may also use them. Apply scoped overrides after normal styles, including any late rules in `src/overrides.css`. Use `--on-accent` rather than ivory whenever a primary button or tab has a gold fill.

## 10. Activation and integration plan

1. Inspect `index.html`, `src/style.css`, `src/overrides.css`, `src/uploader.css`, the uploader markup and existing occasion logic before editing.
2. Add one shared seasonal stylesheet (suggested: `src/christmas.css`) and load it after the existing page styles on both gallery and uploader pages. Adapt build paths to the actual project.
3. Let the existing occasion selection/date resolver activate the Christmas root state and associated icon/GIF pack together. Do not add a separate hardcoded date resolver or change the configured occasion dates. The current reference says only assets change with occasions; extend that behavior so Christmas also activates this design.
4. Set the theme state as early as practical to avoid a flash of the normal violet palette. When Christmas ends or another occasion is selected, remove the Christmas scope and restore that occasion's own assets and normal styling.
5. Reuse actual classes, IDs, event handlers and HTML structure; only add theme hooks or decorative elements if needed. Do not change network requests, file metadata, authentication or data schemas.
6. Apply scoped component overrides for every section above. Check hardcoded colors that are not already driven by shared tokens.
7. Ensure the Christmas icons and GIFs resolve without 404s; retain normal asset fallbacks. Keep user settings and folder-specific icons intact.

## 11. Responsive and visual acceptance checklist

- [ ] Desktop at 1280px and 1440px: header/toolbar aligned, grid uses available width, menus and previews not clipped.
- [ ] Tablet at 768px: cards wrap and controls remain reachable, no overlapping sticky elements.
- [ ] Mobile at 320, 360, 390 and 560px: two gallery columns, usable search/date/tabs/sync, no body horizontal overflow, labels for icon-only actions.
- [ ] All 29 Christmas icon files plus the three GIFs resolve through correct logical mappings; GIFs remain animated and loop.
- [ ] Default, hover, focus, selected, disabled, busy, liked, hidden, error, success and warning states are visually distinct.
- [ ] No violet accent remains in Christmas chrome unless intentionally within an icon or media/document content.
- [ ] Folder actions, gallery search/date filter, likes, selection/bulk actions, hidden files, recycle bin, previews, sharing, Telegram login and sync, uploader behavior all still work.
- [ ] All dialogs contain scrollable content, accessible focus and dismiss behavior; filenames and paths do not spill.
- [ ] Reduced-motion and keyboard-only use remain practical. Decorative layers never capture clicks.
- [ ] Verify contrast of real text, labels, buttons and focus outlines, including translucent backgrounds.
- [ ] Normal theme and other occasion themes remain unchanged after theme switch; no leftover seasonal styles or GIFs.
- [ ] No console errors or missing assets. No extra network dependency for Christmas fonts or decoration.

## 12. Final design intent

The interface should look genuinely Christmas-themed even when no festive icon is visible: rich forest-green glass, restrained burgundy ambiance, warm golden interactions, ivory typography and subtle holiday detail. At the same time, the gallery remains a practical file-management application rather than a Christmas greeting card.

**Implementation boundary:** This document is an implementation-ready design brief based on the supplied UI reference and existing Christmas assets. The full application source and live UI were not supplied; the proposed theme hook, CSS selectors beyond the known tokens, visual fit and actual runtime behavior must be validated in the project before deployment.
