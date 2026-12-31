# Occasion icon packs

Keep the everyday app icons in this `general` folder. The app uses these files by default.

## Add a pack

1. Create a folder directly inside `public/` for the occasion. Keep the folder name stable once it is used.
2. Put the occasion versions of the app icons in that folder. Keep each icon's pack filename consistent across all occasion folders. The current packs use WebP files; names such as `sync-icon(1).webp` are intentional.
3. Add the occasion's India calendar date and exact folder name to `packs` in `public/seasonal-theme.js`. Use a fixed `YYYY-MM-DD` for a single year or the current India year for an annual date.
4. Add any new source-icon to pack-file pairing to `SEASONAL_ASSETS` in `src/main.js`. Keys are the everyday icon filenames from this folder; values are the corresponding files inside each occasion pack.
5. Keep everyday source filenames and existing occasion folder names unchanged. Update every occasion pack with any new mapped file so the date switch has a matching asset.
6. Set an opaque `--sticky-bg` in the pack’s `public/seasonal.css` rule and record it in the design reference. Keep the gallery header transparent without a divider. Check that the sticky search toolbar stays opaque while scrolling.

## Current dates

| Date | Folder |
| --- | --- |
| 2026-12-25 | `christmas theme icons` |
| December 31 every year (IST) · New Year's Eve | `new-years-eve` |
| 2027-01-01 | `happy new year icons` |
| 2027-01-26 | `republic-day-2027-pack` |
| 2027-03-23 | `holi-2027-pack` |
| 2027-04-01 | `april-fools-2027-pack` |
| June 6 every year (IST) · Lust / Distorted Perception (custom) | `lust` |
| July 11 every year (IST) · Cheer Up the Lonely Day | `loneliness` |
| 2027-10-29 | `diwali-2027-pack` |

App images and the favicon switch on these dates. Each occasion also enables its own palette and scoped UI skin from `public/seasonal.css` on the gallery and uploader pages. The shared component layout and behavior stay consistent while colors and restrained brand decoration follow that occasion's design brief.
