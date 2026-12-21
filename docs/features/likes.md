# Node Likes and cross-device sync

## Behavior

Likes are stored in SQLite and synchronized through the existing private Telegram channel `Likes Private Channel`. Node reuses the channel by saved ID/title or creates it on first use. New events use the existing `BEAN_GALLERY_LIKE_V1 {json}` text format, so browser-era gallery clients can read them. Sync reads legacy JSON event records too, resolves the latest `updated_at` per file, and stores a Telegram message cursor.

The EJS screen includes a Likes view, Like/Unlike controls and a Sync Likes action. Likes are part of the indexed list filter; the browser does not download the full likes event stream to build the list. Rename carries a like to the new stable file ID; delete clears the local like.

## API

- `GET /api/v1/likes` returns liked file IDs and update timestamps.
- `POST /api/v1/likes/sync` reads Telegram like events.
- `POST /api/v1/files/:fileId/like` accepts `{ liked: true|false }`, publishes the event to Telegram and updates SQLite.
- `GET /api/v1/files?liked=1` uses a database filter.

## Tests

`tests/telegram-likes.test.js` checks channel reuse/create, first history scan, cursor persistence, invalid event skipping, like/unlike publication, filtered file list, missing file validation and concurrent sync rejection. `tests/data-store.test.js` covers likes persistence and SQL filtering. `tests/api.test.js` covers route wiring.

Run `npm test`.
