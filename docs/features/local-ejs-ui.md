# Local EJS UI

## Gallery layout

The brand header scrolls with the page. The search toolbar sticks to the top, directly below the music player when visible. Its offset tracks the player’s full height as controls wrap and returns to zero when the player closes.

The transparent gallery header shows the page background without a divider. The sticky search toolbar uses opaque `--sticky-bg` without backdrop blur. The default comes from `src/style.css`. Occasion palettes override it in `public/seasonal.css`.

## Original browser interface

The local root route renders the original production gallery interface from `dist/index.html` through the EJS view. This keeps the same visual layout, labels, controls, settings menu, gallery cards, Likes, Hidden and Recycle Bin surfaces as the browser app. The Vite build continues to provide the original CSS, icons and frontend bundle.

The backend also exposes local Node APIs under `/api/v1` for auth, Telegram sync, indexed file search, media cache, uploads, file actions, Likes and folders. Some controls in the original frontend still use its browser-side Telegram implementation; those workflows are not fully wired to the local APIs yet. The UI parity change does not imply full backend migration parity.

## Routing

- `GET /` reads the built production page and renders it in `views/app.ejs`.
- `GET /legacy` serves the same built production page directly as a migration fallback.
- Static assets and Vite bundles are served from `dist/`.

The EJS wrapper inserts only the locally built static markup. No user-controlled data is interpolated into the page template.

## Tests

`tests/api.test.js` checks the original gallery labels and key controls on `/`, the static fallback route, and API behavior. `npm run build` verifies the CSS and frontend bundles.

Run `npm test && npm run build`.
