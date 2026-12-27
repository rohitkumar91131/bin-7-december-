# Mr. Bean Icon Space — Update Instructions (`16 New App Icons`)

Use this specification to update the **`rohitkumar91131/25-december-mr-bean-icon-space`** repository so every occasion pack and the Icon Studio (`studio/roles.mjs`) include all **16 new icons** recently added to **`rohitkumar91131/bin-7-december-`** (total **47 icon roles**: 31 existing + 16 new).

> The main web app (`bin-7-december-`) has already been updated in `src/occasion-icons.js`, `src/occasion-space.js`, and `index.html` to automatically load, cache in **IndexedDB**, and apply all 47 roles as soon as they are present in `occasions.json` and each occasion folder. Missing roles gracefully fall back to default app icons.

---

## 1. Exact Tasks to Perform in `rohitkumar91131/25-december-mr-bean-icon-space`

1. **Update `studio/roles.mjs`** — append the 16 new roles below to `ICON_ROLES` (exact `role`, `label`, `group`, and `preferred` filenames).
2. **Update `general/`** — copy/add the 16 everyday default source icons (12 Work PNGs from `bin-7-december-/public/work/*.png` + 4 Settings default PNGs) into `general/` so Studio previews have reference defaults for every role.
3. **Generate themed `.webp` icons for all 9 existing occasion folders** (matching each occasion's existing color palette, theme mood, and bold cartoon style):
   - `christmas theme icons` (`id: "christmas"`)
   - `happy new year icons` (`id: "new-year"`)
   - `republic-day` (`id: "republic-day"`)
   - `holi` (`id: "holi"`)
   - `april-fools` (`id: "april-fools"`)
   - `fauzi` (`id: "fauzi"`)
   - `lust` (`id: "lust"`)
   - `loneliness` (`id: "loneliness"`)
   - `diwali` (`id: "diwali"`)
   *(Plus any newly created occasion folders added later.)*
4. **Update `occasions.json`** — add the 16 new `"<role>": "<preferred>.webp"` key-value mappings inside each occasion's `"icons": { ... }` object.
5. **Verify** JSON validity (`jq . occasions.json`), file existence for every mapped filename in every folder, and transparent WebP format.

---

## 2. Complete Specification of the 16 New Icon Roles

### Group A: Work Tab, Tasks & Voice Notes (12 icons)

| # | `role` key (in `occasions.json` & `roles.mjs`) | `preferred` pack filename | App DOM path | UI usage & visual design brief |
| - | --- | --- | --- | --- |
| 1 | `work-icon.png` | `work-icon.webp` | `/work/work-icon.png` | **Work Tab** (main toolbar next to Gallery & Likes) — cartoon clipboard / checklist / briefcase with checkmark |
| 2 | `work-add-icon.png` | `work-add-icon.webp` | `/work/work-add-icon.png` | **Add New Task FAB (+)** & **New Tag (+)** — bold glossy cartoon `+` badge |
| 3 | `work-today-icon.png` | `work-today-icon.webp` | `/work/work-today-icon.png` | **Today View** & **Pending Status** — bright cartoon sun / today star badge |
| 4 | `work-upcoming-icon.png` | `work-upcoming-icon.webp` | `/work/work-upcoming-icon.png` | **Upcoming View**, **Date Filter** & **Bean Calendar** — cartoon flip calendar page |
| 5 | `work-all-icon.png` | `work-all-icon.webp` | `/work/work-all-icon.png` | **All Tasks View** — cartoon stacked checklist cards / inbox list |
| 6 | `work-done-icon.png` | `work-done-icon.webp` | `/work/work-done-icon.png` | **Done View**, **Completed Status** & **Save Task** — glossy green/accent checkmark circle |
| 7 | `work-daily-icon.png` | `work-daily-icon.webp` | `/work/work-daily-icon.png` | **Repeat Daily** & **In Progress** — cartoon checklist with circular refresh/repeat arrows |
| 8 | `work-tag-icon.png` | `work-tag-icon.webp` | `/work/work-tag-icon.png` | **Tag / Category Filter** & **Task Tag** — bold cartoon price/label tag |
| 9 | `work-notes-icon.png` | `work-notes-icon.webp` | `/work/work-notes-icon.png` | **Edit Task Header** & **Notes Chip** — cartoon lined notepad with pencil |
| 10 | `work-attach-icon.png` | `work-attach-icon.webp` | `/work/work-attach-icon.png` | **Attach File** & **Attachments Chip** — cartoon document sheet with paperclip |
| 11 | `work-voice-icon.png` | `work-voice-icon.webp` | `/work/work-voice-icon.png` | **Voice Notes**, **Speak Dictation** & **Voice AI High Accuracy** — cartoon retro studio microphone with comic sound sparkles |
| 12 | `work-delete-icon.png` | `work-delete-icon.webp` | `/work/work-delete-icon.png` | **Delete Task / Voice / Attachment** & **Delete Confirmation Modal** — cartoon red/accent trash bin |

### Group B: New Settings & Feature Icons (4 icons)

| # | `role` key (in `occasions.json` & `roles.mjs`) | `preferred` pack filename | App match (`data-occasion-role`) | UI usage & visual design brief |
| - | --- | --- | --- | --- |
| 13 | `occasion-selector-icon.png` | `occasion-selector-icon.webp` | `occasion-selector-icon.png` | **Occasion Selector** (Settings) — festive party mask / calendar sparkle / theme palette icon |
| 14 | `voice-ai-package-icon.png` | `voice-ai-package-icon.webp` | `voice-ai-package-icon.png` | **Voice AI Package** (Settings — offline Whisper model status) — cartoon AI chip / brain-wave box with download/offline badge |
| 15 | `download-video-icon.png` | `download-video-icon.webp` | `download-video-icon.png` | **Download Video · Instagram / YouTube** (Settings) — cartoon video reel / clapperboard with download arrow |
| 16 | `frontend-update-icon.png` | `frontend-update-icon.webp` | `frontend-update-icon.png` | **Frontend Update** (Settings) — cartoon rocket / sparkle update arrow |

---

## 3. Copy-Paste Patch for `studio/roles.mjs`

Add these entries to `ICON_ROLES` in `studio/roles.mjs` (keep all 31 existing entries intact):

```js
  // New Settings & Features
  { role: "occasion-selector-icon.png", label: "Occasion Selector", group: "Settings & Actions", preferred: "occasion-selector-icon.webp" },
  { role: "voice-ai-package-icon.png", label: "Voice AI Package", group: "Settings & Actions", preferred: "voice-ai-package-icon.webp" },
  { role: "download-video-icon.png", label: "Download Video", group: "Settings & Actions", preferred: "download-video-icon.webp" },
  { role: "frontend-update-icon.png", label: "Frontend Update", group: "Settings & Actions", preferred: "frontend-update-icon.webp" },

  // Work Tab, Tasks & Voice Notes
  { role: "work-icon.png", label: "Work Tab", group: "Work & Voice", preferred: "work-icon.webp" },
  { role: "work-add-icon.png", label: "Add Task (+)", group: "Work & Voice", preferred: "work-add-icon.webp" },
  { role: "work-today-icon.png", label: "Today / Pending", group: "Work & Voice", preferred: "work-today-icon.webp" },
  { role: "work-upcoming-icon.png", label: "Upcoming / Calendar", group: "Work & Voice", preferred: "work-upcoming-icon.webp" },
  { role: "work-all-icon.png", label: "All Tasks", group: "Work & Voice", preferred: "work-all-icon.webp" },
  { role: "work-done-icon.png", label: "Done / Save Task", group: "Work & Voice", preferred: "work-done-icon.webp" },
  { role: "work-daily-icon.png", label: "Repeat Daily / In Progress", group: "Work & Voice", preferred: "work-daily-icon.webp" },
  { role: "work-tag-icon.png", label: "Tag / Category", group: "Work & Voice", preferred: "work-tag-icon.webp" },
  { role: "work-notes-icon.png", label: "Task Notes / Edit", group: "Work & Voice", preferred: "work-notes-icon.webp" },
  { role: "work-attach-icon.png", label: "Task Attachments", group: "Work & Voice", preferred: "work-attach-icon.webp" },
  { role: "work-voice-icon.png", label: "Voice Notes / Speak / Voice AI", group: "Work & Voice", preferred: "work-voice-icon.webp" },
  { role: "work-delete-icon.png", label: "Delete Task / Confirm", group: "Work & Voice", preferred: "work-delete-icon.webp" },
```

---

## 4. Exact `occasions.json` `"icons"` Additions

Add these 16 keys inside each occasion's `"icons": { ... }` object in `occasions.json` once the `.webp` files exist in that occasion's folder:

```json
"occasion-selector-icon.png": "occasion-selector-icon.webp",
"voice-ai-package-icon.png": "voice-ai-package-icon.webp",
"download-video-icon.png": "download-video-icon.webp",
"frontend-update-icon.png": "frontend-update-icon.webp",
"work-icon.png": "work-icon.webp",
"work-add-icon.png": "work-add-icon.webp",
"work-today-icon.png": "work-today-icon.webp",
"work-upcoming-icon.png": "work-upcoming-icon.webp",
"work-all-icon.png": "work-all-icon.webp",
"work-done-icon.png": "work-done-icon.webp",
"work-daily-icon.png": "work-daily-icon.webp",
"work-tag-icon.png": "work-tag-icon.webp",
"work-notes-icon.png": "work-notes-icon.webp",
"work-attach-icon.png": "work-attach-icon.webp",
"work-voice-icon.png": "work-voice-icon.webp",
"work-delete-icon.png": "work-delete-icon.webp"
```

---

## 5. Art Direction & Asset Requirements

- **Format:** Transparent RGBA **WebP** (`*.webp`) for every occasion folder (and transparent PNG in `general/`).
- **Resolution:** `256×256` px square canvas with ~8–10% transparent padding so nothing clips in circular buttons or FABs.
- **Legibility at small sizes:** Work meta chips render at `15×15` px and Settings/Toolbar icons render at `22–42` px — keep silhouettes bold, thick outlines, minimal tiny details, and strong contrast against each occasion's `theme.bg` and `theme.panel`.
- **Per-occasion theme cohesion:** Match the existing icons already inside each folder (e.g. snowy/gold/red for `christmas theme icons`, tricolor saffron/white/green for `republic-day`, colorful gulal splashes for `holi`, warm diya/gold/magenta for `diwali`, rose-mauve for `lust`, moonlit slate-blue for `loneliness`, tactical amber/olive for `fauzi`, cosmic fireworks for `happy new year icons`, playful purple/jester accents for `april-fools`).
- **Keep existing 31 filenames unchanged** (including numbered variants like `sync-icon(1).webp`, `recycle-bin-icon(2).webp`, etc.) so cached clients never break.

---

## 6. Verification Checklist Before Pushing `25-december-mr-bean-icon-space`

1. Every occasion entry in `occasions.json` has all **47 icon keys** (31 original + 16 new).
2. Every filename referenced in `occasions.json` exists on disk inside `<folder>/<filename>`.
3. All `.webp` images have transparent backgrounds and crisp silhouettes at both `42px` and `16px`.
4. `studio/roles.mjs` lists all 47 roles cleanly and Icon Studio (`node studio/server.mjs`) displays all 4 groups without errors.
5. After pushing `25-december-mr-bean-icon-space`, open **Settings → Occasion Selector → Refresh** in Bean Gallery (`bin-7-december-`) — all 47 icons for the active occasion will automatically download into **IndexedDB** and apply immediately across Gallery, Settings, and Work tabs!
