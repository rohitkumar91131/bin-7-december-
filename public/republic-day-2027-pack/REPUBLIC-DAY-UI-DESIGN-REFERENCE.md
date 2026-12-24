# Bean Gallery — Republic Day UI Redesign

**Theme:** Tricolour Dawn  
**Direction:** deep navy · warm saffron · ivory and emerald  
**Scope:** Entire gallery, folder navigation, settings, previews, dialogs, status feedback and uploader/download page.  
**Basis:** Existing `UI-DESIGN-REFERENCE.md` and completed Republic Day icon and GIF pack.

This is an implementation-ready seasonal design specification, not a description of the currently deployed application. Preserve all ordinary app behavior and other occasion themes.

## 1. Visual identity

A dignified Republic Day theme built around a deep midnight-blue interface, restrained saffron light on one side and emerald light on the other, with ivory foreground text and a blue Ashoka-Chakra-inspired visual rhythm. The Indian tricolour should be recognizable through color balance without turning every panel into a flag.

- Keep all existing navigation, labels, feature order, app branding and media-first layout.
- Use a single clear accent for primary/selected/focus states; decorative colors are separate. Do not replace the app's actual state with festive copy.
- Keep actual thumbnails, document rendering and exported files unmodified. Apply the redesign to UI chrome only.
- Do not introduce promotional banners, unnecessary headings, autoplay audio, or new mandatory interactions.
- Seasonal date activation follows the existing occasion resolver, not an independently hardcoded date.

**Decorative treatment:** A restrained saffron–ivory–green line at the top of the brand area, or muted tricolour ambient ribbons behind content. Keep any actual national flag artwork correctly oriented and intact; do not stretch, crop, recolor or use the flag as a disposable action surface. No flag confetti or flashing patriotic effects.

## 2. Canonical color palette

| CSS property | Value | Role |
| --- | --- | --- |
| `--bg` | `#0B1827` | Main viewport background |
| `--panel` | `#14283A` | Standard cards and panels |
| `--panel-raised` | `#1D3747` | Menus, folder tiles and dialog surfaces |
| `--inset` | `#0E202F` | Inset and command areas |
| `--input-bg` | `#0C1C2B` | Inputs, search, filters |
| `--text` | `#FFF8EC` | Main text |
| `--muted` | `#BFCCD6` | Supporting text and metadata |
| `--line` | `#3A5262` | Default edges/dividers |
| `--control-line` | `#8297A5` | Interactive boundaries |
| `--accent` | `#FFB76C` | Primary action, focus and selected outline |
| `--accent-hover` | `#FFD099` | Primary action hover |
| `--on-accent` | `#17222B` | Text and icons on accent |
| `--secondary` | `#294353` | Secondary button background |
| `--selected-bg` | `#37463E` | Selected card/menu tint |
| `--link` | `#FFD6A5` | Breadcrumb and links |
| `--festive-detail` | `#5EC98A` | Limited decorative highlight |
| `--danger` | `#9A3046` | Destructive button |
| `--danger-hover` | `#AC3A50` | Destructive hover |
| `--error` | `#FFA8B4` | Error and liked-state emphasis |
| `--success` | `#83E3A5` | Success and connected |
| `--warning` | `#FFD58E` | Retry and waiting |
| `--info` | `#9CCFF9` | Information |
| `--viewer-bg` | `#070F19` | Neutral viewer canvas |

Use `--accent` for actions and selection instead of the normal violet accent. `--on-accent` must be used for readable text/icons on the filled accent. Maintain red/pink destructive and error feedback; success is green; pair all semantic colors with real labels, icons, checks or accessible state.

### Background

One viewport-covering layered gradient, not a separate colorful background on each card:

```css
background-color: #0B1827;
background-image:
    radial-gradient(ellipse at 4% 0%, rgba(225, 121, 33, .31), transparent 44%),
    radial-gradient(ellipse at 100% 4%, rgba(38, 143, 81, .27), transparent 42%),
    radial-gradient(ellipse at 84% 100%, rgba(40, 96, 181, .12), transparent 48%),
    linear-gradient(135deg, #202A36 0%, #0B1827 56%, #102B27 100%);
```

Keep ambient color behind panels and limit opacity so content remains calm. No external image is required. Avoid fixed background attachment on mobile; use a non-interactive background layer if needed. Gradients must not animate continuously.

### Surfaces and elevation

| Component | Treatment |
| --- | --- |
| Gallery header | Transparent with no divider so the page background continues behind the brand |
| Search toolbar | Solid `#0B1827` without backdrop blur |
| Standard media card | `--panel`, 14px radius, 1px `--line` |
| Folder tile | `linear-gradient(145deg, #1D3747, #14283A)`, 14px radius |
| Settings / context menu | `--panel-raised`, 16px radius, elevated shadow |
| Input / code well | `--input-bg` or `--inset`, 10px radius, visible control border |
| Modal | `--panel`, 16px radius, `rgba(0,0,0,.78)` backdrop |
| Active/selected | `--selected-bg` plus a 2px accent outline (no layout jump) and check/pressed state |
| Media preview | `--viewer-bg` and unmodified file |

Use `0 8px 24px rgba(0,0,0,.25)` card shadow and `0 18px 54px rgba(0,0,0,.44)` floating shadow. Reserve stronger glow for brand and selected controls.

### Core color contrast check

Computed contrast ratios for the solid palette pairs (not a substitute for testing the live UI, translucent layers or all states):

| Pair | Ratio | Target minimum |
| --- | --- | --- |
| Body text on panel | 14.26:1 | 4.5:1 |
| Muted text on raised panel | 7.59:1 | 4.5:1 |
| On-primary text on accent | 9.42:1 | 4.5:1 |
| On-primary text on hover | 11.33:1 | 4.5:1 |
| Destructive text on danger | 6.89:1 | 4.5:1 |
| Destructive text on hover | 5.72:1 | 4.5:1 |
| Error text on panel | 8.26:1 | 4.5:1 |
| Control edge against field | 5.69:1 | 3:1 |
| Focus accent against panel | 8.78:1 | 3:1 |
| Link against panel | 11.05:1 | 4.5:1 |

## 3. Type and layout

- Keep platform font: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`. Do not load external display fonts.
- Default 15px/1.5. Brand 22px, weight 750 (18–20px on mobile); heading 16–18px/700; control label 14–15px/600–700; metadata 12–13px. Filename 14px/600.
- Uploader 16px/1.6 with `clamp(26px, 4vw, 38px)` title where applicable. Commands/code stay monospace. Use tabular numerals for counts, dates, versions and progress.
- Preserve existing hierarchy and a max content width of 1500px, `clamp(16px, 4vw, 52px)` side padding, 4/8/12/16/24/32px spacing scale.
- Controls 10px radius, 10px 14px padding, minimum 44×44px hit target. Main panels 14px radius; larger dialogs 16px.
- Gallery grid: `repeat(auto-fill, minmax(190px, 1fr))`, 16px gap. At 560px or below, `repeat(2, minmax(0, 1fr))`, 10px gap, 12–16px page padding.
- Square gallery previews (`aspect-ratio: 1 / 1; object-fit: cover`); full preview `object-fit: contain`. Keep long paths and filenames within available width.
- The brand header scrolls with the page. The search toolbar sticks to the top, directly below the music player when visible. Its offset tracks the player’s full height as controls wrap and returns to zero when the player closes.

## 4. Component-by-component design

### App header and settings

Keep a dignified blue/ivory ring around the Republic Day favicon, and use a thin abstract three-color edge detail. Preserve the existing brand title.

- Keep the round favicon (40–44px desktop, 36–40px mobile), brand text and account/settings control in the existing brand row.
- Use seasonal settings-open/settings-closed artwork according to the current state. Neutral panel background with accent focus ring.
- Settings menu uses a raised surface, icon-led rows with 26–32px art and 44px minimum targets; current rows get accent indicators, muted rows use neutral text, and destructive actions remain red.
- Preserve all menu operations: folder setup, video download, frontend update, uploader/download, copy/run command, add folder and folder icons, sort/resume, preview toggle, changes, hidden, recycle bin, storage, background sync, clear index and logout.
- Enabled toggles: accent track and dark thumb/check; disabled/off toggles use neutral surfaces and explicit state. Retain aria labels, checked/expanded state and existing confirmations.
- Anchor dropdown to the account button; constrain height to viewport, scroll internally, keep focus and outside-click behavior.

### Gallery toolbar and bulk actions

- Search and date filter use dark inset fields, visible control border, clear button if already present, readable placeholder and accent focus.
- Gallery/Likes tabs retain their counts and labels; active tab uses accent fill and dark text/check, inactive tab uses secondary fill and ivory text. A liked item uses filled heart/pink emphasis, not the selected accent alone.
- Sync control uses the seasonal art. Animate the GIF only during the existing active sync state.
- Selection count becomes accent-highlighted. Bulk move, other actions, cancel and destructive controls stay present. Use explicit selected count and selected outline; dangerous actions must remain clearly red.
- Desktop keeps current toolbar order; at small widths search spans the toolbar, Gallery/Likes and date/sync use a compact wrapping grid. Icon-only buttons retain accessible names.

### Status, progress, loading and toasts

Saffron represents active operations, emerald success, and neutral blue information. Avoid using green for errors; errors and destructive actions retain their established red semantics.

- Connection/activity text remains accurate. Existing Telegram queue, background-sync indicator, new item suggestion and errors remain in their respective locations.
- Progress track uses inset color; fill uses accent while active and success when complete. Keep real counters, percentages or indeterminate status rather than fabricated progress.
- Loading/empty state displays the existing status message plus the correct seasonal waiting image only in the relevant context.
- Toasts use raised panel, text/icon and a 3px semantic edge; preserve existing duration, dismiss behavior and accessible announcements.
- Ensure status and errors can be distinguished without relying solely on color.

### Folder navigation, icon management and recycle bin

Hide the Folders panel when Home has no folders. Keep navigation and actions available inside an empty folder.

Navy tiles with a subtle saffron selection outline and muted green secondary detail. Preserve tricolour folder icons and any Chakra artwork without CSS filters.

- Preserve breadcrumbs, folder list/grid, folder initial overlays, existing counts and back/new/move/rename/delete controls; links/current folder use `--link` and explicit current state.
- Folder icons 56–72px where layout permits; use existing placement. Initial overlay legible on dark backing, do not cover important art.
- Selected folder gets accent outline + explicit current/selected indicator. Hover changes only neutral tint and edge.
- Folder icon picker: season art for ordinary defaults; custom user-selected folder icons remain unchanged. Selected choice shows accent outline/check.
- Recycle bin stays distinct as a labeled panel; restore is primary/secondary, permanent deletion danger. Existing confirmations must remain.

### Media gallery

- Use standard card surface, square untouched image/video preview, readable metadata block and date badge with dark opaque-enough backing.
- Preserve file selection, like, hide, context menu, lazy loading and metadata display. Maintain accessible checkboxes and icon-only labels.
- Selected cards use 2px accent outline and checkbox/check; marquee drag uses a translucent accent wash (about 12% opacity) and accent border, with no change to its selection logic.
- Hover can lift at most 2px on fine-pointer devices. Do not shift layout, hide action controls or obscure thumbs.
- Context menu uses raised panel; focused menu row uses selected tint and accent outline; destructive entries are pink/red and labeled.
- Inset placeholders remain neutral; skeleton motion optional and disabled under reduced motion. Long filenames truncate visually only where existing behavior provides readable full name in detail/preview.

### Full preview and file details

Dark navy canvas, simple saffron focus and blue-green dialog chrome. National motifs must never sit over photographs, PDFs or documents.

- Keep original viewer sizing and title/status, metadata, download, share, editing and export actions. Backdrop is dark; viewer canvas near-black; media gets maximum available space.
- Images/video/audio/PDF/CSV/HTML/document previews must retain original content and native controls. No color filter or seasonal watermark, including export.
- CSV/table header uses the raised panel with text; rows alternate subtle surfaces and scroll horizontally inside the table. Keep original document paper and syntax colors for legibility.
- Large dialogs scroll within viewport; mobile uses available `100dvh` with `100vh` fallback. Keep Escape, focus trap/restore, scroll lock and close button.

### Forms and other dialogs

- Apply raised/inset surfaces consistently to Telegram login and folder picker, video download, new item routing, folder icon management, changes, file details, sharing, and media editor.
- Main headings use text, secondary hints use muted, field labels remain explicit, validation uses error label plus border/icon.
- Primary submit has accent fill/dark text, cancel secondary, delete destructive. No theme change to validation, login, clipboard, transfers, network requests or editing semantics.
- Long fields wrap/scroll; no horizontal page overflow. Keep actual form labels and button roles.

### Uploader and download page

Navy upload/download surface, saffron primary button and clear green completed progress; avoid large flags behind text.

- Match the full viewport gradient and font family in `src/uploader.css`; preserve the existing narrow centered layout and all content.
- Raised main card, 16–18px corners; accent download/upload action and dark text. Commands remain inset monospace with existing copy operation and accurate feedback.
- Version and supporting copy muted; progress accent fill, success green and error red. Keep retry behavior, status labels and file details.
- Theme state must match gallery and assets, with wrapping, scroll and comfortable controls on mobile.

## 5. Interaction specification

| State | Appearance / behavior |
| --- | --- |
| Primary | Accent gradient from `#FFD099` to `#FFB76C`, dark on-accent text |
| Primary hover | `--accent-hover` with restricted shadow |
| Secondary | `--secondary` and main text, visible control border |
| Ghost / icon | Transparent or inset surface, highlight on hover |
| Danger | `--danger` with ivory text; `--danger-hover` on hover |
| Selected | Accent outline, selected tint and check/pressed state |
| Keyboard focus | 2px accent outline, 3px offset; never remove |
| Disabled | Neutral tint, reduced visual emphasis, disabled semantics |
| Busy | Real progress and disabled duplicate submission where current behavior requires |

Transitions 140–180ms for color/border; 180–240ms for dialogs. Apply hover lift only with `(hover: hover) and (pointer: fine)`. Do not animate gradient backgrounds or move button hit targets.

## 6. Exact seasonal asset mapping

Use the existing Republic Day icons and GIFs; asset source: `republic-day-2027-pack.zip`. This identifies the previously delivered pack, not a hardcoded deployment path. Resolve logical mappings using the project's `OCCASION-ICONS.md` and existing occasion selector. Keep ordinary fallback under `public/general/`.

### Static WebP assets (29)

- `background-sync-icon.webp`
- `changes-icon.webp`
- `choose-folders-icon.webp`
- `clear-index-icon.webp`
- `copy-run-command-icon.webp`
- `delete-all-files-icon.webp`
- `download-uploader-icon.webp`
- `favicon.webp`
- `folder-add-icon.webp`
- `folder-back-icon.webp`
- `folder-delete-icon.webp`
- `folder-icon.webp`
- `folder-icons-icon.webp`
- `folder-move-icon.webp`
- `folder-rename-icon.webp`
- `gallery-icon.webp`
- `hidden-icon.webp`
- `hide-preview-icon.webp`
- `likes-icon.webp`
- `logout-icon(1).webp`
- `recycle-bin-icon(2).webp`
- `resume-gallery-icon(2).webp`
- `settings-closed(1).webp`
- `settings-open(1).webp`
- `show-preview-icon(1).webp`
- `sort-new-files-icon(1).webp`
- `storage-icon(1).webp`
- `sync-icon(1).webp`
- `upload-status-icon(1).webp`

### Animated assets (3)

- `mr-bean-sync-v2(1).gif`
- `mr-bean-sync-v2.gif`
- `waiting.gif`

All three remain real GIF files, looping as delivered. Preserve suffixes, filename spelling and logical role. Do not replace with non-animated WebP or rename the originals. Use `object-fit: contain` sizing without recoloring, stretching or cropping; maintain user-specific folder icon overrides. For reduced motion provide a static first-frame fallback for display or hide moving art while keeping the real text status.

## 7. Accessibility and motion

- Decorative layers are optional, behind content, `pointer-events: none`, `aria-hidden="true"`; max 12 small decorative points desktop, 6 mobile, or static details. No animation lasting indefinitely other than the existing activity indicators where relevant.
- Respect `prefers-reduced-motion: reduce`, including decorative particles, transformations, transitions and contextual GIF alternatives.
- No flashing, autoplay sound, fake status, intrusive overlay or dependency on animation to complete a task.
- Maintain keyboard navigation, focus restoration, dialog labels, aria-expanded/pressed/checked, live regions and semantic control roles.
- Test 4.5:1 text contrast (3:1 large text and actionable boundaries), including translucent surfaces. Keep native user agent behavior in forced-colors mode.
- Avoid blur performance cost on weak devices; a solid surface must look deliberately designed.

## 8. Scoped CSS implementation starter

The root marker shown is a **proposed contract**; reuse the project's existing occasion class/attribute if different. Inspect actual `index.html`, `src/style.css`, `src/overrides.css`, `src/uploader.css` and existing occasion configuration. This block provides tokens and background; actual component bindings must use real selectors from the project.

```css
html[data-occasion="republic-day"] {
  color-scheme: dark;
  --bg: #0B1827;
  --panel: #14283A;
  --panel-raised: #1D3747;
  --inset: #0E202F;
  --input-bg: #0C1C2B;
  --text: #FFF8EC;
  --muted: #BFCCD6;
  --line: #3A5262;
  --control-line: #8297A5;
  --accent: #FFB76C;
  --accent-hover: #FFD099;
  --on-accent: #17222B;
  --secondary: #294353;
  --selected-bg: #37463E;
  --link: #FFD6A5;
  --festive-detail: #5EC98A;
  --danger: #9A3046;
  --danger-hover: #AC3A50;
  --error: #FFA8B4;
  --success: #83E3A5;
  --warning: #FFD58E;
  --info: #9CCFF9;
  --viewer-bg: #070F19;
  --sticky-bg: #0B1827;
  --overlay: rgba(0,0,0,.78);
  --primary-gradient: linear-gradient(180deg, #FFD099, #FFB76C);
  --folder-gradient: linear-gradient(145deg, #1D3747, #14283A);
  --page-gradient:
    radial-gradient(ellipse at 4% 0%, rgba(225, 121, 33, .31), transparent 44%),
    radial-gradient(ellipse at 100% 4%, rgba(38, 143, 81, .27), transparent 42%),
    radial-gradient(ellipse at 84% 100%, rgba(40, 96, 181, .12), transparent 48%),
    linear-gradient(135deg, #202A36 0%, #0B1827 56%, #102B27 100%);
  --card-shadow: 0 8px 24px rgba(0,0,0,.25);
  --floating-shadow: 0 18px 54px rgba(0,0,0,.44);
  --radius-control: 10px;
  --radius-card: 14px;
  --radius-dialog: 16px;
}

html[data-occasion="republic-day"] body {
  color: var(--text);
  background-color: var(--bg);
  background-image: var(--page-gradient);
  background-size: cover;
  background-repeat: no-repeat;
  min-height: 100vh;
  min-height: 100dvh;
}

html[data-occasion="republic-day"] :where(
  button, a[href], input, select, textarea, [tabindex]
):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
```

### Existing color migration

| Original app value | Scoped replacement |
| --- | --- |
| `#111318` | `--bg` |
| `#1b1e26` | `--panel` |
| `#f4f5f8` | `--text` |
| `#9ba3b4` | `--muted` |
| `#2b303a` | `--line` |
| `#8a74ff` | `--accent` |
| `#9c3c50` | `--danger` |
| `#101218` | `--input-bg` |
| `#353945` | `--secondary` |
| `#272b35` | `--folder-gradient` for background or `--panel-raised` for solid surface |
| `#14171e` / `#252834` | `--inset` / `--panel-raised` by actual role |
| `#514b73` | `--accent` for selection/hover, `--control-line` for boundary |
| `#ff718b` | `--error` for emphasis, existing filled heart for likes |
| `#d8d2ff` / `#b7aaff` | `--text` / `--link` by role |

Do not globally replace all matching hex values: content, syntax highlighting and other themes must remain intact. Apply occasion-scoped overrides after existing styles, including late overrides.

## 9. Integration, activation and restoration

1. Identify the current occasion resolver and existing logical icon mappings. Extend it so Republic Day activates a skin and asset variant together; keep existing configured dates/timezone and priority behavior.
2. Use a single common seasonal stylesheet with separate scoped token blocks, or one file per theme imported after the ordinary gallery/uploader CSS. Suggested dedicated file `src/republic-day.css`; use project conventions.
3. Set theme marker early to minimize flash of standard violet. Do not add a second independent occasion state or rely on the filename alone to activate a theme.
4. Bind actual component selectors to the tokens and states in this document. Retain all existing IDs, classes and event handlers unless a minimal additive theme hook is necessary.
5. If an asset is missing, use the existing fallback. If a theme is inactive, its scoped styling and GIF display must not leak into other occasions.
6. On occasion end or theme change, restore the normal palette/other active occasion and normal/other assets via the existing resolver. Do not alter database, backups, accounts, storage, security or file-processing code.

## 10. Acceptance checklist

- [ ] Desktop 1280/1440px, tablet 768px, mobile 320/360/390/560px: no unintended horizontal scroll or clipping; gallery stays two columns on mobile; sticky controls work.
- [ ] Search, date, gallery/likes, folder navigation, selection and bulk operations, hidden/recycle bin, preview, download/share and all settings retain behavior.
- [ ] Telegram login, queue statuses, sync, background sync, uploader/download page, commands and progress operate exactly as before.
- [ ] All 29 WebPs and 3 GIFs mapped, load correctly, GIFs retain their animation; ordinary/custom assets fall back properly.
- [ ] Default, hover, focus, disabled, active, liked, selected, busy, success, warning and error states clear.
- [ ] Actual media and exported documents retain original colors and content.
- [ ] Dialogs, menus, long names and tables stay inside viewport; keyboard operation and reduced-motion mode work.
- [ ] The theme looks distinctly Republic Day even without icon art; colors remain legible on all backgrounds.
- [ ] Normal theme and other occasion styling are unchanged after switching; no missing icons, console errors, or stale theme markers.

**Scope boundary:** This specification is based on the supplied UI description and verified seasonal pack filenames. It is not a tested source-code patch; inspect actual class names, scheduling configuration and runtime behavior before delivery. No new holiday dates are assumed.
