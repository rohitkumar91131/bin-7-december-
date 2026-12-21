# Node Telegram file upload

## Upload flow

The EJS page accepts one or more local files. For each file it creates a Node upload job, then sends the raw file bytes to the loopback server with XHR. Node streams the request directly to a private staging file, checks the actual byte count against the declared size and configured maximum, hashes the staged content, uploads the file to the chosen Bin chat, publishes an `ubuntu-linked-backup-v1` JSON manifest to the selected JSON chat and inserts the metadata into SQLite.

The source upload is removed from staging after success or failure. File names are reduced to a safe basename. Upload jobs report `created`, `receiving`, `sending`, `publishing`, `complete` or `failed` through the status API. The default per-file limit is 1.9 GB and can be changed with `BEAN_MAX_UPLOAD_BYTES`. Telegram API limits may reject a smaller file depending on its type/account.

## API

- `POST /api/v1/uploads` with `{ name, size, mime, mtimeNs }` creates a job.
- `PUT /api/v1/uploads/:uploadId/content` accepts a raw binary request body and performs the Telegram upload/manifest write.
- `GET /api/v1/uploads/:uploadId` reports job progress/state.

The local page uploads files sequentially so one account's Telegram work stays ordered. Browser upload progress covers transfer into Node; status polling reports Telegram transfer progress.

## Tests

`tests/telegram-upload.test.js` covers filename normalization, size validation, short bodies, successful upload, manifest contents, local index update, failed Telegram send and duplicate content submission. `tests/api.test.js` checks create/status/content route behavior. Fakes are used for Telegram calls; a live upload must be tested with a connected account.

Run `npm test`.

## Remaining uploader work

This migrates the browser file picker upload to Node. Watched-folder automatic backup, resumable large-file chunks, repair thumbnails and the Instagram/YouTube download queue still need backend worker migration.
