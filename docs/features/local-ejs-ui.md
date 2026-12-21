# Local EJS UI

## What it shows

The root route is now a standalone EJS-rendered local screen. It contains Telegram login (API ID/hash, phone, code and 2FA), Bin/JSON chat selection, latest/history sync controls, indexed filename/path search, type filtering, sort order and paginated results. It displays sanitized account/status information and uses text nodes for filenames and folder paths.

The page's small browser script only calls the local `/api/v1/*` JSON routes. It does not import or instantiate teleproto and does not keep Telegram session data in IndexedDB or localStorage. Telegram credentials are submitted to the loopback Node server. The older browser gallery remains temporarily available at `/legacy` while its remaining features migrate; the local default `/` route is EJS.

## API dependencies

- Auth: status, code, verify, password and logout routes.
- Chats: list and save Bin/JSON selection.
- Sync: start latest/history and poll progress.
- Gallery: indexed paginated list with query/type/order.

## Tests

`tests/api.test.js` checks that `/` renders the local EJS screen, `/legacy` still serves the current web build, and local API routes respond. The frontend is checked by the Vite build and its route behavior by HTTP integration tests. Search and result rendering are covered with the backend list and pagination tests.

Run `npm test && npm run build`.

## Remaining UI migration

PDF/CSV/document modal previews, Work daily-series/attachments, folder icons/nested-folder editor, Recycle Bin, watched-folder uploader, video downloader and remaining settings still need migration. The Node local UI now covers core gallery, folder, Likes and Work flows; `/legacy` stays available while the remaining workflows move.
