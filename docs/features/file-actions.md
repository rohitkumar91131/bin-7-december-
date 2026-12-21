# Node file actions and Hidden view

## Actions

The EJS gallery can hide, restore, rename and remove a file from the local gallery. Each action is published as an `ubuntu-linked-backup-v1` operation manifest to the selected JSON Telegram chat, then applied to the SQLite index. Hide/restore changes the hidden flag. Rename publishes the renamed file's current manifest parts/assets plus a rename operation; the old stable ID is hidden and the new one is indexed. Remove publishes a delete operation and removes the index record. Original media remains in Bin for this remove action, matching the existing gallery's JSON-delete behavior.

Renames keep the current folder path, accept a filename only and reject path separators, NUL/control injection and duplicate paths. Every operation receives a UUID and timestamp. The operation manifest is appended through Telegram, not applied optimistically before Telegram confirms it.

## API

- `POST /api/v1/files/:fileId/actions` with `{ type: "hide" | "restore" | "rename" | "delete", name? }`.
- `GET /api/v1/files?hidden=1` lists hidden files; normal gallery queries omit them. `hidden=all` is available for diagnostics.

## Tests

`tests/telegram-gallery.test.js` covers unsupported actions, hide, repeated hide rejection, restore, invalid rename, successful rename with a new stable ID, and delete. `tests/data-store.test.js` covers hidden/all list modes and duplicate path checks. `tests/api.test.js` covers action route wiring and parses the inline EJS script for syntax errors.

Run `npm test`.

## Remaining actions

Replace, move between Home/folders, likes, bulk selection, Recycle Bin, folder management and cross-device hidden-channel behavior remain to migrate.
