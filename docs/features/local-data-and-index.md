# Local data store and indexed gallery API

## What this feature does

Node owns the local metadata store and serves gallery queries over HTTP. The first backend milestone uses Node's built-in SQLite module, so the Ubuntu install does not need a native addon build. SQLite runs in WAL mode with a busy timeout and indexes for recency, folder paths and MIME types. Search uses SQLite FTS5 with Unicode normalization and diacritic-insensitive matching.

The default paths follow the XDG desktop conventions:

- Metadata database: `~/.local/share/bean-gallery/gallery.sqlite`
- Thumbnail cache root: `~/.cache/bean-gallery/thumbnails/`
- Original media cache root: `~/.cache/bean-gallery/files/`

`XDG_DATA_HOME` and `XDG_CACHE_HOME` override these roots. The data/cache directories are created with owner-only permissions; the SQLite database is set to mode `0600`.

## Database records

`files` stores the stable file ID, display name, folder path, MIME type, byte size, modified timestamp, hidden state and a JSON payload for source manifest fields. `files_search` indexes name and folder path. `folders` and `sync_state` are present for the folder/sync workers that will be migrated in later feature steps.

`upsertFiles()` updates metadata and its FTS row in one transaction. `deleteFile()` removes both. Hidden files are excluded from ordinary list/count responses but remain available by ID for later Hidden workflows.

## API added in this milestone

- `GET /api/v1/health` reports service/database readiness and visible record count.
- `GET /api/v1/files` supports `q`, `type`, `folder`, `limit`, `cursor` and `sort=newest|oldest`. It returns at most 200 rows, with a default of 60, plus a keyset cursor and `hasMore` flag.
- `GET /api/v1/files/:fileId` returns one indexed metadata record or 404.
- Existing `GET /` still renders the current UI through the EJS template.

Search terms are quoted before going into FTS5, so user punctuation cannot become raw FTS syntax. Invalid cursors return 400. The API does not return an entire 100,000-file index in one response.

## Tests

`tests/data-store.test.js` covers XDG path selection, schema-backed upsert/get/count/delete, FTS update and diacritic search, file filters, page limits, deterministic cursor paging, hidden record behavior, sync-state serialization and invalid inputs. `tests/api.test.js` covers health, search/list, detail 404, invalid cursor, EJS root rendering and the legacy health route. `tests/scale.test.js` inserts 100,000 fixture records, searches the FTS index and asserts the API store returns only a 60-row page with a continuation cursor. The test measures insert and search times and guards the local search/page operation under two seconds on the test host.

Run with `npm test`. The 100,000-record fixture measures query latency on the test host; Telegram sync and media performance will need their own tests when those workers are implemented.

## Current boundary

This is the local store and API foundation only. The existing UI still contains browser-side Telegram calls until the auth, sync, media, upload and action features each have backend implementations and their own docs/tests. Do not treat this milestone as completion of the Node-only requirement.
