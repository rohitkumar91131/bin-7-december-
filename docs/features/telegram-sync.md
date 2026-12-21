# Node Telegram chat selection and manifest sync

## Feature behavior

The backend lists the signed-in account's dialogs, stores Bin/JSON chat IDs in SQLite, and reads JSON backup manifests directly through the Node MTProto client. `latest` scans the most recent 60 messages. `history` walks 100-message pages from the latest message toward older history and persists the current offset so the scan can resume after a process restart.

The manifest parser accepts `ubuntu-linked-backup-v1`. Each part and asset is grouped by the stable SHA-256 ID used by the existing app (`path`, original size and nanosecond mtime). It records Telegram message IDs, part numbers, checksums, dates, MIME type and upload time in the indexed SQLite payload. Repeated manifests merge parts/assets by their stable IDs. JSON decode errors and unsupported schemas are skipped. Gallery hide/delete/restore operations update the local hidden flag.

Sync runs as a bounded single task in the Node process. `GET /api/v1/sync` exposes state, counts and errors; `POST /api/v1/sync` accepts `{ "mode": "latest" }` or `{ "mode": "history" }`. A second active sync request is rejected. This task state is in memory; the history cursor and imported records are durable in SQLite.

## API

- `GET /api/v1/chats` returns chat IDs and display names.
- `GET /api/v1/chats/selection` returns saved Bin/JSON IDs.
- `PUT /api/v1/chats/selection` accepts `{ binId, jsonId }`, checks both dialogs exist, and rejects using the same chat twice.
- `POST /api/v1/sync` starts latest or history scan.
- `GET /api/v1/sync` returns sync state.

## Tests

`tests/telegram-gallery.test.js` checks chat listing/selection validation, initial state, unsupported sync mode, background latest scan, JSON/schema skips, part and thumbnail metadata import, hidden operation handling, stable-ID merge across manifests, and missing chat selection. `tests/api.test.js` exercises chat and sync routes with fakes. Live Telegram access requires the account's own API credentials and is not faked as a network success.

Run `npm test`.

The EJS local screen uses these endpoints for chat selection, sync and indexed gallery queries. Folder channel discovery, folder state manifests, likes/work channels, full gallery operations and original/thumbnail streaming are separate feature steps.
