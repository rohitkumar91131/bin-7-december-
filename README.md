# Mr. bean · local Node.js + EJS app

The Ubuntu app runs Express at `http://localhost:1990`. Its root page now reuses the original gallery UI through EJS, preserving the same layout and controls as the browser version. Node has local API services for Telegram login, sync, indexed search, file actions, uploads, media caching, Likes and folders. Metadata lives in SQLite and media cache files live under XDG cache paths. The existing frontend bundle still handles some workflows directly in the browser, so the Node API migration is not complete yet.

The gallery background continues behind the brand header in the default theme and all occasion themes. [Lust Edition](public/lust/LUST-UI-DESIGN-REFERENCE.md) runs every June 6 (IST) as a custom app occasion. [Cheer Up the Lonely Day](public/loneliness/LONELINESS-UI-DESIGN-REFERENCE.md) runs every July 11 (IST). **New Year's Eve** runs every December 31 (00:00–23:59 IST) with midnight navy glassmorphism, golden gradients, and ambient fireworks & confetti. Search stays visible below the occasion music player as you scroll. See [Gallery layout](docs/features/local-ejs-ui.md#gallery-layout).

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

## Original UI and local services

- Telegram OTP and two-step password login, session restore, and logout.
- Select the Bin and JSON chats, sync latest manifests or scan all history, and resume sync progress from the API.
- SQLite/FTS search by name and path, MIME-type and folder filters, newest/oldest sorting, cursor paging, and hidden/liked views. The API returns bounded pages, not the entire index.
- Upload selected files through Node to Telegram, with upload progress and manifest indexing.
- Stream originals and thumbnails through Node into a disk cache with expiry and a configurable cache-size ceiling.
- Rename, hide, restore and remove indexed files; synchronize Likes and folder assignments through Telegram channels.
- Root `/` displays the original gallery UI, including its settings, folder, gallery, Likes, Hidden and Recycle Bin controls.
- Node API routes and service behavior are documented in [`docs/features`](docs/features/).

The current frontend still has browser-side Telegram calls. Its controls are not all connected to the Node APIs yet; the shared visual UI is in place, while full backend migration remains work to complete. `/legacy` serves the static build directly as a fallback.

## Data and Telegram

The local app stores the Telegram MTProto session, account credentials and index in the user's local app data. It does not use Supabase, MongoDB, a Telegram Bot token, Vercel functions, or browser IndexedDB for the local gallery. The session file is owner-only. Login asks for Telegram API ID/hash, phone and Telegram's one-time code; if enabled, it also asks for the two-step password.

The Telegram account needs access to the selected Bin and JSON backup chats. Start with **Sync latest** to import recent manifests or **Sync all history** for older items. A history scan can take time because Node reads the Telegram JSON chat; the UI/API reports scanned and imported counts. Original Telegram messages are fetched only when a file is opened or downloaded.

The app uses the `ubuntu-linked-backup-v1` manifest format. SQLite supports indexed 100,000-record queries without loading the full catalog into the EJS page. On the test host, the 100k fixture wrote in about 3.8 seconds and a search plus bounded page took about 6 ms; these timings vary by disk and CPU and do not describe Telegram/network sync speed.

## Developer checks

```sh
npm test
npm run build
```

The test suite covers API routes, data store, 100k search, auth, Telegram gallery sync/actions/media, uploads, Likes, and folders. Tests requiring a temporary localhost listener need loopback access. The Ubuntu installer needs network access and `sudo` to install system packages.

## Bean Uploader

The existing standalone Python uploader package and release are maintained separately. Follow [`tools/uploader/README.md`](tools/uploader/README.md) for its install command, settings, backup and repair-thumbnail details. Gallery-only changes leave the uploader package version unchanged.

## Google editors

The legacy web client supports opening Office and CSV files in Google editors and an optional direct Drive import. Those browser workflows are not part of the current local EJS feature set. The browser client never sends a Telegram session to Google.

### Likes across devices

Use the same Telegram account on both devices. A heart tap moves the selected file’s backup JSON into **Likes Private Channel**. Removing the heart returns that JSON to **Json**. The original media stays in **Bin**. For a shared JSON batch, the other files stay in their source channel. The app confirms the new uploads before removing the old JSON.

**Likes → Sync likes** checks both Likes and the returned manifests in Json. Existing like status messages remain readable. New transfers put the file ID and timestamp in the manifest caption. The browser queues offline changes in account-specific IndexedDB storage and retries on reconnect. The Ubuntu API caches likes in `likes.sqlite` alongside `gallery.sqlite`.

### Hidden across devices

Hiding a file moves its backup JSON manifest into the private **Hidden** channel (with a `BeanHidden` caption) while keeping the original media in **Bin**. Restoring it moves that JSON back into **Json** (with a `BeanUnhidden` caption). For a shared JSON batch, only the selected file moves and the remaining records stay in their source channel; new uploads are confirmed before removing the source message. Legacy `hidden-….json` records remain readable and restorable.
