# Bean Gallery UI design reference

This document describes the current web app UI as implemented in `index.html`, `src/style.css`, `src/overrides.css`, and `src/uploader.css`. Use it when changing screens or making new interface assets. It records the existing design; it is not a new theme specification.

## App structure and components

- **App header:** brand row with round favicon, app name, and account/settings control.
- **Settings menu:** scrollable, icon led action list for folder setup, video download, frontend update, uploader download, commands, folder creation and icons, sorting and resume toggles, preview visibility, changes, hidden files, recycle bin, storage, background sync, clear index, and log out.
- **Gallery toolbar:** search field, date filter, Gallery and Likes tabs with count, sync button, selection count, and bulk actions. On narrow screens the search, tabs, date, and sync control rearrange into a compact grid.
- **Status and feedback:** connection/activity text, loading image, background sync status, Telegram queue status, new items suggestion, errors, and action toasts.
- **Folder navigation:** folder panel with breadcrumbs, folder cards, back/new/rename/delete actions, recycle bin panel, and folder icon settings dialog. Hide the Folders panel when Home has no folders. Keep navigation and actions available inside an empty folder. Folder cards can show an initial over their icon.
- **Media gallery:** responsive card grid with preview, date badge, filename and metadata, like/hide/select controls, context menu, and lazy loading. Selection supports card outlines, checkbox handles, marquee selection, and a context menu.
- **Preview dialog:** modal viewer for images, video, audio, PDF, CSV, HTML, and documents, with title/status, metadata, downloads, sharing, and relevant editing or export actions.
- **Other dialogs:** Telegram login and folder picker, video download form, new item routing, folder icon management, changes, file details, sharing, and media editor.
- **Uploader/download page:** a separate, narrower landing page with its own styles in `src/uploader.css`; its layout uses the same dark family and violet accent.

## Color palette

Core values come from the app CSS custom properties:

| Use | Value |
| --- | --- |
| Main background `--bg` | `#111318` |
| Panel/card `--panel` | `#1b1e26` |
| Main text | `#f4f5f8` |
| Muted text `--muted` | `#9ba3b4` |
| Borders `--line` | `#2b303a` |
| Primary/action accent `--accent` | `#8a74ff` |
| Danger action `--danger` | `#9c3c50` |
| Input background | `#101218` |
| Secondary button | `#353945` |

Other recurring UI colors include `#272b35` for folder tiles, `#14171e` for inset cards and menu summaries, `#252834` for placeholders/toasts, `#514b73` for hover/selection borders, `#ff718b` for likes and error emphasis, and pale violet `#d8d2ff` / `#b7aaff` for highlighted text and breadcrumbs. Overlays use translucent near-black. The CSV header uses deep green `#185347`; document and code previews have their own syntax colors. Keep semantic meanings consistent: violet for primary/current/selected, muted gray for supporting text, red/pink for destructive or error states.

## Typography

- Main app uses the system sans-serif stack: `system-ui, sans-serif`, at `15px/1.5` by default.
- Controls inherit the app font. The brand is `22px`, weight `750`; body labels and metadata are generally `12–13px`; regular action text is about `14–15px` and semibold (`600–700`).
- File paths and long names wrap or truncate depending on context. Use tabular numerals for version/date counters where applicable.
- Monospace is reserved for commands and code/document content (`ui-monospace, monospace` or `monospace`).
- The uploader page uses system sans-serif at `16px/1.6`, with fluid headings and the same violet-led dark palette.
- No bundled or remote display font is used; platform system fonts supply the typeface.

## Shape, spacing, and surfaces

- Global `box-sizing: border-box`; controls use rounded corners, usually `8–12px`. Main cards and panels use `14px`; larger dialogs use `16px` or more.
- Buttons are compact, semibold, and typically `10px 14px` padding. Common icon buttons use square touch targets around `44–50px`.
- Panels use a thin `--line` border and `--panel` fill. Menus and floating surfaces add a soft black shadow. Backdrops are translucent black.
- Main content is capped at `1500px`, centered, with responsive horizontal padding `clamp(16px, 4vw, 52px)`. Gallery cards use a fluid grid with a `190px` minimum and `16px` gaps on larger screens.
- Media thumbnails are square (`aspect-ratio: 1/1`) and use `object-fit: cover`; full previews use `object-fit: contain`.
- The gallery header is transparent with no divider. The search toolbar uses an opaque `--sticky-bg` without backdrop blur. The default is `#111318`. Each occasion supplies its own solid shade.
- The brand header scrolls with the page. The search toolbar sticks to the top, directly below the music player when visible. Its offset tracks the player’s full height as controls wrap and returns to zero when the player closes.
- Dialogs and menus sit above the page with explicit z-index layers.

## Responsive behavior and interaction

- Main compact breakpoint is `560px`: gallery becomes two columns, toolbar becomes a compact grid, tab labels hide while icons remain, and folder controls stack or become icon-only. Some focused components have `520px`, `480px`, or `440px` breakpoints.
- Hover states brighten buttons, lift gallery cards slightly, and turn borders violet. Selected cards use a violet outline; selected tabs/actions use the accent fill.
- Disabled actions reduce opacity. Loading states show centered status and waiting art. Error feedback uses pink/red borders and text.
- Menus, previews, upload areas, and long content are scroll constrained to the viewport. Long filenames and paths must remain readable without widening the layout.
- Preserve accessible labels, button semantics, `aria-expanded`, `aria-pressed`, and `aria-checked` state styling when extending interactive controls.

## Icon usage

Everyday UI icons live in `public/general/`. Seasonal packs replace app image assets and apply the matching scoped palette on their configured dates. Per-occasion design briefs live alongside their icon packs. The shared implementation is in `public/seasonal.css`; keep logical asset names and folder mappings aligned with [OCCASION-ICONS.md](./OCCASION-ICONS.md).
