# Sync occasion

When the user says **“read sync occasion md file”**, read this file and carry out the workflow below in this repository. A more specific request, such as a date, a single pack or a review only, takes precedence. By default, integrate all new or changed occasion packs and verify the result.

## 1. Find what changed

- Check `git status --short`. Scan `public/` recursively, including untracked folders, loose images, design references and ZIP contents. Look for nested layouts such as `public/<edition>/public/<theme>/`.
- Compare candidates with [the occasion calendar](public/general/OCCASION-ICONS.md), [the date resolver](public/seasonal-theme.js), [the palettes](public/seasonal.css) and the installed pack files. Match by theme, filenames and content hashes. An old ZIP beside an installed pack is often a duplicate. Compare artwork separately from edited Markdown so an old brief never reverses a correction.
- Treat supplied files as artwork and design references. Inspect archives in a temporary directory, reject unsafe paths and links, and never run bundled scripts. Leave the original archives, unrelated files, everyday assets and packaged uploader untouched.
- Skip unchanged packs. If everything is already synced, report that and stop without creating a commit.

## 2. Sort and map the artwork

1. Group files by occasion using the brief, filenames and visual inspection. Use a contact sheet for ambiguous icons. Separate brand, settings, gallery, folder, backup, loading and sync artwork. Preserve custom folder images and user media.
2. Put each pack directly in `public/<theme-id>/` with its own `<THEME>-UI-DESIGN-REFERENCE.md`. Keep existing pack paths stable. Use [Lust](public/lust/LUST-UI-DESIGN-REFERENCE.md) and [Loneliness](public/loneliness/LONELINESS-UI-DESIGN-REFERENCE.md) as examples.
3. Match exact case, extensions and suffixes against `SEASONAL_ASSETS` in [src/main.js](src/main.js). For example, `sync-icon(1).webp` and `recycle-bin-icon(2).webp` are intentional names. Keep pack files at the level used by the resolver. Preserve transparency, GIF animation and distinct alternates.
4. Check that each file decodes and matches its role. Recent packs have 29 WebPs and 3 GIFs including an alternate. Use the actual mapping to determine coverage. Keep a working default for missing art and list any gaps. Never overwrite different artwork based on filename alone.

## 3. Choose the best date

Use the following order for each pack. Select and implement the date directly when the choice is clear.

1. Use the user's explicit date and recurrence. Preserve previously agreed dates when refreshing artwork. Lust is June 6 annually, a custom app date. Cheer Up the Lonely Day is July 11 annually.
2. For a new named occasion, check the brief and verify the date against a reliable source for the relevant region. Prefer the organizer or an official calendar. Link the source in the pack reference. Use an annual India calendar date for a fixed annual observance. For moving festivals, verify each supported year or use a tested calendar rule. Avoid repeating a single year's date indefinitely.
3. For an original theme with no established observance, choose a fitting unused annual date based on the theme or artwork. Label it **custom app date** and document the reason. Never present a symbolic choice as an official holiday.
4. Check conflicts against existing and incoming dates, including annual dates in fixed years. Keep existing assignments. Move an unassigned custom theme to a suitable free date. If two mandated dates conflict, flag that conflict for the user and finish the other packs.

## 4. Connect the pack to the app

- Add or update the pack in [public/seasonal-theme.js](public/seasonal-theme.js). Match the exact folder, unique occasion ID and browser theme color. Use the resolver's Asia/Kolkata year for annual dates, for example the JavaScript template literal `` `${year}-06-06` ``. Use a full date for a one-year entry. Keep one effective pack per day.
- Use the existing page-load resolver on the gallery and uploader. Preserve scheduled-date priority, Keep icons choices, expiry and the normal fallback. Check the favicon, brand, dynamically created controls, waiting and sync images, and the live uploader version badge.
- Scope the palette in [public/seasonal.css](public/seasonal.css) to the matching `html[data-occasion]` value. Reuse shared components. Keep the gallery header transparent without a divider so the page background shows through. Use opaque `--sticky-bg` for the search toolbar without backdrop blur. Keep search below the visible player's measured height and at the top when it closes.
- Hide the Folders panel when Home has no folders. Keep navigation and actions available inside an empty folder. Preserve mobile layout, readable contrast, reduced motion and original media colors.

## 5. Correct and link the Markdown

- Update or create the pack reference with the actual name, ID, date, recurrence, time zone, source or custom rationale, exact paths, palette, asset roles, fallback behavior and current UI rules. Replace obsolete proposals, manual-only instructions and inaccurate claims. Distinguish optional artwork from active controls.
- Update [OCCASION-ICONS.md](public/general/OCCASION-ICONS.md) with the date and a relative link to the pack reference. Update the [README](README.md) theme count and links. Keep [general UI guidance](public/general/UI-DESIGN-REFERENCE.md) and affected theme references consistent when shared behavior changes. Verify all edited links.

## 6. Verify and finish

- Extend [the seasonal tests](tests/seasonal-theme.test.js). Check just before, at and after both IST midnight boundaries, multiple years for recurring dates, neighboring occasions, saved preferences and expiry.
- Run `npm test`, `npm run build` and `git diff --check`. Use a simulated date in an isolated browser to check the built gallery and uploader, desktop and mobile, correct colors and icons, asset requests, search on scroll and the normal theme after expiry. Leave the system clock and production dates unchanged.
- Review the diff and stage only relevant files. Follow [AGENTS.md](AGENTS.md) and the user's Git instructions. Commit and push completed changes with today's Asia/Kolkata date in the commit message. Exclude source ZIPs, temporary previews and unrelated edits.
- Summarize each pack, chosen date and reason, recurrence, assets, documentation, test results, commit and push status. Mention unresolved conflicts, missing files or unverified behavior.
