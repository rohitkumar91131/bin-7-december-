# Theme & Icon Pack — Test-Before-Deploy Guide

Whenever a new occasion theme, manual theme, or icon pack is generated or updated (across `25-december-mr-bean-icon-space` and `bin-7-december-`), **every check and test in this document MUST pass before committing or pushing (deploying)**.

> **Hard Rule:** Zero skipped tests, zero visual regressions, zero deploy on failure. Fix every failing icon, CSS, layout, contrast, or behavior test first, re-run the full suite, and only then commit and push.

---

## 1. End-to-End Workflow Overview

1. **Generate assets** in `25-december-mr-bean-icon-space/<theme-folder>/` (all 47 canonical roles + `<THEME>-UI-DESIGN-REFERENCE.md`) and register the entry in `occasions.json`.
2. **Run Icon Pack Automated Tests** (Section 2) — verify all 47 files, RGBA transparency, dimensions, GIF framing/size, JSON manifest integrity, and visual contact sheet.
3. **Implement App Theme & CSS** in `bin-7-december-` (`public/seasonal-theme.js`, `public/seasonal.css`, optional atmosphere/animation module, docs).
4. **Add & Run Theme + CSS Regression Tests** in `tests/seasonal-theme.test.js` (Section 3 & Section 4).
5. **Run Full Build, Full Test Suite & Diff Check** (`npm run build && npm test && git diff --check`).
6. **Run Mandatory Live Browser Visual & Interaction Tests** (Section 5) — inspect all 5 critical UI states in headless Chrome before deploying.
7. **Deploy (Commit & Push)** in strict order (Section 6) — `icon-space` first, `bin-7-december-` second.

---

## 2. Icon Pack Verification Tests (`25-december-mr-bean-icon-space`)

Every icon pack MUST cover all **47 canonical roles** defined in `studio/roles.mjs` (**45 transparent `.webp` icons + 2 animated `.gif` files**) and be registered in `occasions.json`.

### Required Automated Icon Validation Script

Run this check against the generated `<theme-id>` and `<theme-folder>` before moving to CSS:

```bash
python3 - <<'PY'
import json
from pathlib import Path
from PIL import Image

REPO = Path("/home/antigravity/rohitkumar91131/25-december-mr-bean-icon-space")
THEME_ID = "<theme-id>"  # e.g. "new-years-eve"

manifest = json.loads((REPO / "occasions.json").read_text(encoding="utf-8"))
entry = next((o for o in manifest["occasions"] if o.get("id") == THEME_ID), None)
assert entry is not None, f"Missing {THEME_ID} in occasions.json"

folder = REPO / entry["folder"]
assert folder.is_dir(), f"Missing folder: {folder}"

icons = entry.get("icons", {})
assert len(icons) == 47, f"Expected 47 canonical roles, got {len(icons)}"

webp_count = 0
gif_count = 0
for role, filename in icons.items():
    fp = folder / filename
    assert fp.is_file(), f"Missing asset for {role}: {fp}"
    im = Image.open(fp)
    if filename.endswith(".webp"):
        webp_count += 1
        assert im.size == (512, 512), f"{filename}: expected 512x512, got {im.size}"
        assert im.mode == "RGBA", f"{filename}: expected RGBA transparency, got {im.mode}"
        # Verify zero solid square background (all 4 corners must be transparent)
        corners = [im.getpixel((0, 0))[3], im.getpixel((511, 0))[3],
                   im.getpixel((0, 511))[3], im.getpixel((511, 511))[3]]
        assert all(a == 0 for a in corners), f"{filename}: opaque corner detected {corners}"
    elif filename.endswith(".gif"):
        gif_count += 1
        assert im.size[0] == im.size[1], f"{filename}: GIF must be 1:1 square, got {im.size}"
        assert getattr(im, "n_frames", 1) >= 12, f"{filename}: too few frames"
        size_bytes = fp.stat().st_size
        assert size_bytes <= 2_500_000, f"{filename}: GIF too heavy ({size_bytes:,} bytes > 2.5 MB)"
        if filename == "mr-bean-sync-v2.gif":
            assert "transparency" in im.info, f"{filename}: sync GIF must have transparent background"

assert webp_count == 45 and gif_count == 2, f"Expected 45 WebP + 2 GIF, got {webp_count} + {gif_count}"

# Verify design reference markdown exists
refs = list(folder.glob("*-UI-DESIGN-REFERENCE.md"))
assert refs, f"Missing <THEME>-UI-DESIGN-REFERENCE.md in {folder}"

print(f"PASS: {THEME_ID} — 45 transparent 512x512 WebP + 2 animated GIFs + manifest + design reference verified.")
PY
```

### Mandatory Visual Inspection of Generated Icons
- Build a contact sheet of all 45 `.webp` icons on a background matching the theme's `--bg` and inspect every icon visually:
  - Every role metaphor is immediately recognizable (`favicon`, `gallery`, `likes`, `sync`, `settings-open/closed`, `folder-*`, `work-*`, `recycle-bin`, `hidden`, `download-*`, etc.).
  - Zero unintended text if the brief specifies `Image text: None`.
  - Zero solid square boxes or jagged cut-out edges.
- Extract and inspect at least one mid-animation frame from `waiting.gif` and `mr-bean-sync-v2.gif`:
  - `waiting.gif` has zero zoom distortion and sky/overlay effects NEVER cover the subject's face.
  - `mr-bean-sync-v2.gif` rotates cleanly on a transparent background with crisp edges.

---

## 3. Mandatory CSS Design Safety Rules (`public/seasonal.css`)

Every theme scoped under `html[data-occasion="<theme-id>"]` MUST obey these architectural CSS rules. Each rule prevents a real production UI bug previously caught in Bean Gallery:

### 3.1 Palette & Surface Tokens
- Define all required CSS custom properties under `html[data-occasion="<theme-id>"]`:
  - `--bg`, `--sticky-bg` (**must be 100% opaque**), `--panel`, `--panel-solid` (opaque fallback when `--panel` uses glassmorphism/alpha), `--panel-raised`, `--inset`, `--input-bg`, `--text`, `--muted`, `--line`, `--control-line`, `--accent`, `--accent-hover`, `--on-accent`, `--secondary`, `--secondary-hover`, `--selected-bg`, `--link`, `--page-gradient`, `--primary-gradient`, `--folder-gradient`, `--brand-mark`, `--badge-bg`, `--initial-bg`, `--loading-bg`, `--viewer-bg`.
- Keep gallery `<header>` transparent with **no divider** so the page background shows through seamlessly.
- Keep `#toolbar` **100% opaque** (`background: var(--sticky-bg); backdrop-filter: none; -webkit-backdrop-filter: none;`) so scrolled gallery cards never bleed behind search controls.

### 3.2 Stacking Context & Z-Index Safety (Settings Menu vs Toolbar)
- Background atmospheric layers (`body::before`, `body::after`, `.occasion-atmosphere-canvas`) **MUST use `z-index: -1` and `pointer-events: none`**.
- **NEVER** set `position: relative; z-index: 1` (or any stacking-context-creating property) on `body > header` or `body > main`.
  - `src/overrides.css` relies on `header { z-index: 6 }` being above `#toolbar { z-index: 3 }` and below `.veil { z-index: 10 }`. Overriding `header`/`main` z-index traps `#settingsMenu` behind `#toolbar`.

### 3.3 Card Glassmorphism & Three-Dot Menu Safety (`.card` vs `.media-menu`)
- **NEVER** apply `backdrop-filter`, `filter`, or persistent `transform` directly on `.card`.
  - `.card` has `overflow: hidden` and contains `.media-menu` (`position: fixed`). Putting `backdrop-filter` on `.card` turns `.card` into the containing block for `position: fixed` descendants, clipping the three-dot menu completely invisible when tapped!
- For glassmorphism cards, put translucent `background: var(--panel)` and thin `border` on `.card`, and apply `backdrop-filter: blur(...)` only on **`.card .info`** (which does not contain `.media-menu`).

### 3.4 Sticky Modal Header Opacity Safety (`.modalbar` vs Scrolled Content)
- Whenever `--panel` is translucent (`rgba(...)`), **`.modalbar`**, **`.media-editor header`**, and **`.csv-scroll td`** **MUST** use a 100% opaque background (`background: var(--panel-solid)`).
- Standard scrollable `.modalbox` containers (`:not(.work-detail-modal):not(.occasion-selector-box):not(.share-target-box)`) MUST set `padding-top: 0` with flush sticky `.modalbar` (`margin-left: -24px; margin-right: -24px; padding: 20px 24px 12px;`) so scrolled `Photo Details` and action buttons never bleed through or peek above the sticky modal header.

### 3.5 Button Specificity & Contrast Safety
- **NEVER put an `#id` inside `:not(#id)` on a global `button:not(...)` rule!** An ID inside `:not(...)` inflates the entire selector to ID specificity `(1, x, y)`, which overrides component buttons (`#workPanel .work-row-body`, `#workPanel .work-check`, `#workPanel .work-row-delete`, `#occasionSelectorModal .occasion-option`, `#beanDateModal .bean-cal-day`) and breaks Work task readability!
- Primary button overrides (`html[data-occasion="<id>"] button:not(...)`) MUST stay strictly class-only `(0, x, y)` and exclude:
  - `:not(.music-player button)` — music player controls stay circular/pill-shaped and styled via `#musicPlayer button` (ID selector specificity cleanly beats shared seasonal rules).
  - `:not(body.uploader-page button)` — uploader OS tabs stay styled via `body.uploader-page #platforms button` with distinct resting vs `[aria-pressed="true"]` states.
- `#sync` — style via `html[data-occasion="<id>"] #sync` placed **after** the primary button rule (never via `:not(#sync)`) so it keeps a contrasting backdrop and its icon stands out clearly.
- Active navigation counts (`#likesTab[aria-selected="true"] #likesCount`, `#openWork[aria-selected="true"] #workCount`) MUST explicitly match `--on-accent` contrast against the active tab fill.
- Download Uploader primary CTA MUST use `html[data-occasion="<id>"] body.uploader-page a.primary[href]:not(#viewTelegram)` so its text color cleanly beats the shared `a[href]:not(#viewTelegram)` link color rule.
- `#downloadUploader svg rect` stroke/fill must harmonize with the theme without hardcoding any version number (per `AGENTS.md`).

### 3.6 Reduced Motion & Performance
- Every CSS `@keyframes` animation and ambient JS canvas MUST stop/hide under `@media (prefers-reduced-motion: reduce)`.
- Any canvas animation module (`src/occasion-atmosphere.js`) MUST:
  - Activate only for its target occasion ID.
  - Pause `requestAnimationFrame` when `document.hidden` is true.
  - Remove the `<canvas>` and cancel timers cleanly when switching away from the occasion.

---

## 4. Required Unit & CSS Tests (`tests/seasonal-theme.test.js`)

For **every** newly generated theme `<theme-id>`, add a dedicated `test(...)` block in `tests/seasonal-theme.test.js` that verifies **all** of the following:

1. **Activation & Schedule (IST / `Asia/Kolkata`):**
   - For scheduled annual themes: check `18:29:59Z` (before IST midnight → not active), `18:30:00Z` (at IST midnight → active), `18:29:59Z` next day (end of IST day → still active), and `18:30:00Z` next day (transition to neighboring occasion or `null`) across **multiple years** (e.g., `2026, 2027, 2028, 2035`).
   - For one-time dated themes: verify exact start/end IST boundaries and verify it does **not** repeat the following year.
   - For manual-only themes: verify it **never** auto-activates on sample dates across the year, and **does** activate cleanly via `window.beanSelectOccasion("<theme-id>")` with `mode === "manual"`.
   - Verify `pack.occasion`, `pack.folder`, `pack.name`, `pack.color`, and `document.documentElement.dataset.occasion`.
2. **CSS Palette & Structural Regression Assertions:**
   - Assert `html[data-occasion="<theme-id>"]` exists in `public/seasonal.css`.
   - Assert every required hex token from the theme brief (`--bg`, `--sticky-bg`, `--accent`, `--text`, etc.) is present and exact.
   - Assert background/particle layers use `z-index: -1` and that no rule overrides `body > header` stacking context.
   - Assert `.card` does **not** have `backdrop-filter` directly applied (protecting the three-dot `.media-menu`).
   - Assert no global `button:not(...)` rule contains an `#id` inside `:not(...)` (protecting Work rows, Occasion Selector, and Bean Calendar).
   - If the theme uses glassmorphism/translucent `--panel`, assert `.modalbar` uses opaque `var(--panel-solid)`.
   - Assert reduced-motion rules exist for any custom `@keyframes`.
3. **Atmosphere / JS Animation Unit Tests (if applicable):**
   - Assert `shouldRunAtmosphere("<theme-id>", false) === true` and `shouldRunAtmosphere("<theme-id>", true) === false` (reduced motion).

### Mandatory CLI Verification Gate

Run all three commands in `bin-7-december-`. Every command MUST exit with code `0`:

```bash
npm run build
npm test
git diff --check
```

And in `25-december-mr-bean-icon-space`:

```bash
git diff --check
```

> **Note:** `npm run build` must run **before** `npm test` because `tests/api.test.js` serves `dist/index.html`.
> **Uploader rule (`AGENTS.md`):** Theme/gallery-only changes MUST NOT modify `tools/uploader/VERSION`, `public/bean-uploader.zip`, or `public/uploader-release.json`. If uploader files were also changed, run `python3 -I tools/test_uploader.py` as well.

---

## 5. Mandatory Live Browser Visual Verification Gate

Before committing or pushing, serve the freshly built `dist/` on `127.0.0.1` and capture headless Chrome screenshots (using **async** `execFile`, never `execFileSync` on the same event loop as the HTTP server!) to visually inspect **all 6 UI states**:

| # | State to Capture | Viewport | Pass Criteria |
| --- | --- | --- | --- |
| 1 | **Gallery Desktop** (`/`) | `1280×820` | Deep theme background & particles/animation visible; transparent header with no divider; music bar circular buttons sharp & readable; brand halo & icon crisp. |
| 2 | **Gallery Mobile** (`/`) | `390×844` | Clean mobile wrapping; music player & header fit without horizontal overflow; legible text contrast. |
| 3 | **Settings Menu Open over `#toolbar`** | `1280×820` | `#settingsMenu` floats **completely above** `#toolbar` (zero clipping behind search bar); `#toolbar` opaque; `#sync` button contrasts with its icon; active `Likes` / `Work` count sharp and readable. |
| 4 | **Three-Dot `.media-menu` Open on a `.card`** | `900×640` | Tapping `⋮` displays `.media-menu` (`Rename`, `Replace`, `Download JSON`, `Delete`) floating **freely outside** `.card`'s boundary (zero `overflow: hidden` clipping). |
| 5 | **Scrolled Preview `#modal` + Uploader Guide** (`/download-uploader.html`) | `1100×760` & `1280×820` | Scrolled `#modal` hides `Photo Details` & buttons cleanly behind opaque flush `.modalbar` (zero bleed-through); uploader `Download ZIP` button has high-contrast text; inactive vs active OS tabs clearly distinct. |
| 6 | **Work Tab (`#workPanel`) & Occasion Selector** | `1280×820` | `.work-row` cards stay dark/themed surface with razor-sharp `.work-row-title` & `.work-row-meta` text (NEVER solid primary-button fill!); `.work-check` & `.work-row-delete` stay transparent; `.occasion-option` rows legible. |

> Save all temporary screenshots and generator scripts in the conversation scratch directory — **never commit temporary scripts, PNG previews, or ZIPs** into either repository.

---

## 6. Deployment Gate (Commit & Push)

Proceed to deploy **ONLY** after Sections 2, 3, 4, and 5 are **100% green**:

1. **Inspect `git status --short`** in both repositories to confirm only intended files are modified/added.
2. **Deploy `25-december-mr-bean-icon-space` first** (so raw GitHub icon URLs and `occasions.json` are live before the app points to them):
   ```bash
   git -C /home/antigravity/rohitkumar91131/25-december-mr-bean-icon-space add occasions.json <theme-folder>/
   git -C /home/antigravity/rohitkumar91131/25-december-mr-bean-icon-space commit -m "Add <Theme Name> theme pack (45 transparent WebP icons + 2 animated GIFs) — <DDth Month YYYY IST>"
   git -C /home/antigravity/rohitkumar91131/25-december-mr-bean-icon-space push origin main
   ```
3. **Deploy `bin-7-december-` second**:
   ```bash
   git -C /home/antigravity/rohitkumar91131/bin-7-december- add public/seasonal-theme.js public/seasonal.css tests/seasonal-theme.test.js public/general/OCCASION-ICONS.md README.md <any-other-changed-files>
   git -C /home/antigravity/rohitkumar91131/bin-7-december- commit -m "Add <Theme Name> theme, CSS, and tests — <DDth Month YYYY IST>"
   git -C /home/antigravity/rohitkumar91131/bin-7-december- push origin main
   ```
4. **Post-Push Confirmation:**
   - Verify `git status -sb` reports `## main...origin/main` (clean, nothing ahead/behind) in both repositories.
   - Report the exact commit hashes, icon validation result (`45 WebP + 2 GIF`), test pass count (`npm test`), build result, and all 5 browser visual checks in the final summary.
