# Node media streaming and disk cache

## Behavior

Originals and thumbnails are fetched by the Node Telegram client from the selected Bin chat. Teleproto writes each Telegram part to a temporary cache file instead of buffering large originals in Node memory. Original parts are sorted and combined in order. The final file is atomically renamed into the cache and streamed to the HTTP response.

- `GET /api/v1/files/:fileId/original` streams an inline original.
- `GET /api/v1/files/:fileId/original?download=1` streams it as an attachment.
- `GET /api/v1/files/:fileId/thumbnail` streams the newest saved thumbnail asset.

Thumbnails expire after 30 days and originals after 7 days. The local cache has a default 2 GiB cap, configurable with `BEAN_MEDIA_CACHE_LIMIT_BYTES`; old cache files are removed when the cap is exceeded. The cache files use stable hash-based names rather than user-supplied paths.

## Tests

`tests/telegram-gallery.test.js` checks original-part ordering, thumbnail choice, local disk cache reuse, and invalid/missing asset requests. `tests/api.test.js` checks the streamed HTTP body and attachment header. Large originals are stored to disk by Teleproto's `outputFile` option.

Run `npm test`.

## Current boundary

The EJS list now shows thumbnail and original links. Full in-modal PDF/video/CSV/document preview and browser upload queue are separate feature steps. File actions also remain to migrate.
