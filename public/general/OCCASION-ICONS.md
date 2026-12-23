# Occasion icon packs

Keep the everyday app icons in this `general` folder. The app uses these files by default.

## Add a pack

1. Create a folder directly inside `public/` for the occasion. Keep the folder name stable once it is used.
2. Put the occasion versions of the app icons in that folder. Keep each icon's pack filename consistent across all occasion folders. The current packs use WebP files; names such as `sync-icon(1).webp` are intentional.
3. Add the occasion's India calendar date and exact folder name to `SEASONAL_PACKS` in `src/main.js`. Dates use `YYYY-MM-DD` and apply only to that year.
4. Add any new source-icon to pack-file pairing to `SEASONAL_ASSETS` in `src/main.js`. Keys are the everyday icon filenames from this folder; values are the corresponding files inside each occasion pack.
5. Keep everyday source filenames and existing occasion folder names unchanged. Update every occasion pack with any new mapped file so the date switch has a matching asset.

## Current dates

| Date | Folder |
| --- | --- |
| 2027-01-01 | `happy new year icons` |
| 2027-01-26 | `republic-day-2027-pack` |
| 2027-03-23 | `holi-2027-pack` |
| 2027-04-01 | `april-fools-2027-pack` |
| 2027-10-29 | `diwali-2027-pack` |
| 2027-12-25 | `christmas theme icons` |

App images and the favicon switch on these dates. Each occasion also enables its own palette and scoped UI skin from `public/seasonal.css` on the gallery and uploader pages. The shared component layout and behavior stay consistent while colors and restrained brand decoration follow that occasion's design brief.
