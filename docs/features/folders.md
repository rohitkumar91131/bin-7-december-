# Node folders and file assignments

## Behavior

Folders and file assignments are stored in SQLite and synchronized as the existing `bean-gallery-folders-v1` record in the private Telegram `Folders` channel. Node scans the latest 100 JSON messages and selects the record with the highest revision. Every create, rename, delete or move increments the revision, posts a fresh compatible state manifest and updates SQLite after Telegram confirms it.

The EJS screen supports all-files/Home/folder filtering, new top-level folders, rename/delete, move files and hide-from-Home assignments. The backend schema preserves `parentId`, custom folder icon data and `root_channel_ids`; the API can create nested folders by passing `parentId`, though the current screen creates top-level folders only. Deletion rejects folders that still have children and clears assignments from an empty folder.

The gallery hides the Folders panel when Home has no folders. Use **Settings → New folder** to create the first one. Inside a folder, the panel stays visible even without subfolders so you can return Home or manage the folder.

## API

- `GET /api/v1/folders` returns the folder tree and assignments.
- `POST /api/v1/folders/sync` imports Telegram folder state.
- `POST /api/v1/folders` accepts `{ name, parentId? }`.
- `PATCH /api/v1/folders/:folderId` accepts `{ name }`.
- `DELETE /api/v1/folders/:folderId` deletes an empty leaf folder.
- `POST /api/v1/files/:fileId/move` accepts `{ folderId|null, hiddenFromHome }`.
- Gallery listing accepts `folderId` for folder/Home filters.

## Tests

`tests/telegram-folders.test.js` covers highest-revision sync, create, duplicate names, invalid names, nested folder deletion guard, rename, move, hidden-from-Home, compatible manifest output, channel creation and missing IDs. `tests/data-store.test.js` covers state persistence and folder/Home list filters. `tests/api.test.js` covers route wiring.

Run `npm test`.
