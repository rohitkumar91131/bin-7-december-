# Mr. bean · local Node.js + EJS app

The Ubuntu app is a local Express service with an EJS interface at `http://localhost:1990`. The browser renders UI and calls the local `/api/v1` service; Node handles Telegram login, sync, search, file actions, uploads, media caching, Likes, Work and folders. Metadata lives in SQLite and media cache files live under XDG cache paths. This is the desktop app; the deployed static web/PWA client remains available separately.

## Install and run

On Ubuntu, run the one-command installer:

```sh
curl -fsSL https://raw.githubusercontent.com/rohitkumar91131/bin-7-december-/main/install-ubuntu.sh | bash
```

It installs Node.js 22+, Git and Python, downloads the app, installs dependencies, builds the EJS/Vite assets, registers a per-user systemd service, and opens `http://localhost:1990`. It uses `sudo` for system packages. Later, run `~/.local/bin/bean-gallery`; use `journalctl --user -u bean-gallery -f` for logs and `systemctl --user stop bean-gallery` to stop it.

For an existing checkout:

```sh
npm ci
npm run build
npm start
```

Node initializes/upgrades the SQLite schema automatically at startup. The service binds to `127.0.0.1:1990` by default; `HOST` and `PORT` can override it. `/health` and `/api/v1/health` report readiness. App data is in `~/.local/share/bean-gallery/`; cache is in `~/.cache/bean-gallery/`. `XDG_DATA_HOME` and `XDG_CACHE_HOME` override those locations. Directories are private to the Ubuntu user.

## Current local features

- Telegram OTP and two-step password login, session restore, and logout.
- Select the Bin and JSON chats, sync latest manifests or scan all history, and resume sync progress from the API.
- SQLite/FTS search by name and path, MIME-type and folder filters, newest/oldest sorting, cursor paging, and hidden/liked views. The API returns bounded pages, not the entire index.
- Upload selected files through Node to Telegram, with upload progress and manifest indexing.
- Stream originals and thumbnails through Node into a disk cache with expiry and a configurable cache-size ceiling.
- Rename, hide, restore and remove indexed files; synchronize Likes, Work tasks and folder assignments through Telegram channels.
- Responsive EJS UI, Work task editor, folder create/rename/delete/move, and local file pagination.

Each implemented service has its design, API and test notes in [`docs/features`](docs/features/). The legacy static client is still available at `/legacy` for comparison. It contains workflows that have not yet been ported to the EJS UI, including replacement, Recycle Bin, bulk selection, richer document previews, full Work series/attachments, watched-folder uploader, and settings/update/PWA actions. Do not treat the local EJS app as complete parity with every legacy workflow yet.

## Data and Telegram

The local app stores the Telegram MTProto session, account credentials and index in the user's local app data. It does not use Supabase, MongoDB, a Telegram Bot token, Vercel functions, or browser IndexedDB for the local gallery. The session file is owner-only. Login asks for Telegram API ID/hash, phone and Telegram's one-time code; if enabled, it also asks for the two-step password.

The Telegram account needs access to the selected Bin and JSON backup chats. Start with **Sync latest** to import recent manifests or **Sync all history** for older items. A history scan can take time because Node reads the Telegram JSON chat; the UI/API reports scanned and imported counts. Original Telegram messages are fetched only when a file is opened or downloaded.

The app uses the `ubuntu-linked-backup-v1` manifest format. SQLite supports indexed 100,000-record queries without loading the full catalog into the EJS page. On the test host, the 100k fixture wrote in about 3.8 seconds and a search plus bounded page took about 6 ms; these timings vary by disk and CPU and do not describe Telegram/network sync speed.

## Developer checks

```sh
npm test
npm run build
```

The test suite covers API routes, data store, 100k search, auth, Telegram gallery sync/actions/media, uploads, Likes, folders and Work. Tests requiring a temporary localhost listener need loopback access. The Ubuntu installer needs network access and `sudo` to install system packages.

## Bean Uploader

The existing standalone Python uploader package and release are maintained separately. Follow [`tools/uploader/README.md`](tools/uploader/README.md) for its install command, settings, backup and repair-thumbnail details. Gallery-only changes leave the uploader package version unchanged.

## Google editors

The legacy web client supports opening Office and CSV files in Google editors and an optional direct Drive import. Those browser workflows are not part of the current local EJS feature set. The browser client never sends a Telegram session to Google.
