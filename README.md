# Mr. bean · local Node.js + EJS app

The Ubuntu desktop version runs the existing gallery client from a local Express + EJS app on `http://localhost:1990`. Telegram login, file index and media cache remain in that browser profile's IndexedDB; the local Node process serves the UI and does not hold Telegram credentials. The gallery still uses the existing Bean Uploader for desktop file uploads.

## One-command Ubuntu install

From Ubuntu, run:

```sh
curl -fsSL https://raw.githubusercontent.com/rohitkumar91131/bin-7-december-/main/install-ubuntu.sh | bash
```

The installer provisions Node.js 22+, Git and Python, downloads this app, builds it, registers a per-user systemd service and opens localhost:1990. It needs `sudo` for system packages. To open it later, run `~/.local/bin/bean-gallery`; service logs are available with `journalctl --user -u bean-gallery -f`. To stop it, run `systemctl --user stop bean-gallery`.

For a checkout already on disk:

```sh
npm ci && npm run build && npm start
```

The server binds to `127.0.0.1:1990` by default. Set `PORT` or `HOST` to override it. `/health` returns a simple local readiness check.

## Existing web/PWA version

The deployed app is a static Vite site. It connects from the user's browser to Telegram with MTProto, reads the two backup chats, parses `ubuntu-linked-backup-v1` JSON manifests, and fetches thumbnail/original messages from the Bin chat.

## Data and login

- No Supabase, MongoDB, Bot API token, Vercel function, or server-side Telegram session is used.
- The user's Telegram session, API ID/hash, and parsed file index are stored in that browser's IndexedDB. Thumbnail blobs are cached there too; opening and downloading fetch the original. For missing previews the grid can also fetch a small file up to 512 KiB or the first part of a CSV.
- The login form asks for the Telegram API ID/hash and phone number. The code and optional two-step password are requested by Telegram during sign-in. These values are used in the browser and are not sent to this app's server.
- The signed-in Telegram account must be able to access the Bin and JSON backup chats. The app finds chats named **Bin** and **JSON**, and lets you choose them from Settings if needed. The selected chat IDs are saved in IndexedDB on that browser; existing installs automatically migrate the previous IDs without asking you to choose again.
- The app creates or reuses a private **Folders** channel for the complete folder tree and sync metadata. Each top-level folder gets its own private Telegram channel, named after the folder; nested folders share that top-level folder channel. Channel IDs and optional custom folder icons are stored in the folder manifest so another device can find and scan the same channels and show the same icons.
- Click **Sync latest + history** to check recent manifests and import older ones. If the history scan is interrupted, it resumes after the next automatic Telegram reconnect. New JSON posts are checked every 5 minutes while the gallery stays open; the optional PWA sync can also run while it is closed.
- The site can be installed as a PWA. In a supported browser, install Mr. bean, connect Telegram, then choose **Enable 2–3h sync**. Periodic Background Sync is best effort: the browser and operating system choose when to run it, and they may delay or skip a run. It reuses the Telegram session and IndexedDB data already stored for this site; logging out or clearing the local index disables it.
- The card grid loads more files as you scroll. Dates appear on the cards; there is no date-range filter. Tapping a thumbnail opens the original, and **Full HD download** downloads it.
- Search file names and folder paths. Add `photo`, `video`, `pdf`, or `html` to filter by type; the last search is saved in this browser and restored when the app is reopened.
- Search `csv` or `.csv` for CSV files. Open a card for a paginated UTF-8 table with the first row as headers. V13 saves table thumbnails for new CSVs. For older CSVs the gallery may download the first part to build a browser-cached thumbnail.
- Open a PDF card to read it in the in-app PDF.js viewer, or open `.html` / `.htm` files in the in-app HTML viewer. The viewer runs with scripts and external requests blocked.
- Home shows images, videos, PDFs and HTML by default. Search by name, extension or path to find other formats. Results keep the newest uploads first. The modal displays paginated text, highlighted code, audio controls, ZIP entries and bounded Office document extracts. Unsupported formats and files over 450 MiB show a thumbnail or file details. Office extracts do not preserve print layout.
- Use **Copy Repair Thumbnails Command** in Settings with Bean Uploader v19 or newer to repair missing previews from matching local backups. See the [uploader guide](tools/uploader/README.md) for scope and dependencies.
- Use the heart on a card to save it in the **Likes** view. Likes are synced through a private Telegram channel named **Likes Private Channel**; the app reuses a channel with that name or creates one on first connection. Like and unlike changes sync when connected and are checked every 5 minutes, so devices signed into the same Telegram account share the list. **Clear local index** clears this browser's local likes; the channel remains the shared copy.
- Use a card's **⋮** menu to rename, replace, or delete a file in the shared backup. Delete removes the file's Telegram media messages and posts a deletion operation to the JSON chat so synced galleries hide it too. These actions require permission to edit/delete Bin messages and post in the JSON chat.
- Use **Move to folder** from the selection actions to move the file's JSON manifest to its top-level folder channel. **Move to folder & hide from Home** also marks it hidden from the Home list. The app removes the source JSON message from the main JSON chat after posting the file manifest to the destination channel; when a message contains other files, it reposts their remaining records first. The original media stays in Bin. Moving back to Home transfers the manifest back to the main JSON chat.
- Replace edits the existing Telegram media message(s) in the Bin chat and updates the JSON manifest, so the Telegram message stays in the same position. Older manifests that point to edited messages will also show the replacement.
- Use **Hide** on a media card to send that file's JSON record to a private Telegram **Hidden** channel. The actual media stays in Bin. Open Hidden from Settings to download, restore, or delete it. The app creates the channel the first time you hide a file and records hide/restore actions in the JSON chat so other gallery sessions stay in sync.
- Viewed thumbnails are cached in IndexedDB for 30 days. Originals up to 450 MiB are cached for 7 days; expired cache entries are removed on connect.
- **Clear local index** removes saved gallery metadata and media cache from that browser. Log out removes the saved Telegram session and API ID/hash but keeps the index.
- For originals above 450 MiB, use Download original in the preview or Full HD download on the card. Where the save picker is available, a single download writes verified Telegram parts directly to disk. Other browsers and subsequent files in a batch use browser-managed blobs, subject to available memory and storage. Keep the tab open until the transfer finishes.

Do not sign in on a shared browser profile. The local Telegram session is an account credential, and the saved API hash is available to scripts running on this site's origin. Log out and clear the browser's site data if access to the profile changes.

## Deploy on Vercel

Vercel serves the built `dist/` output as static files. The Vite build also emits the root-scoped `sw.js` module and PWA manifest. Keep the project root set to this repository root. Push `main` and Vercel will build/deploy the static client.

## Local development

```bash
npm install
npm run dev
```

Use HTTPS (the Vercel URL) for reliable browser storage and Telegram WebSocket access.

## Bean Uploader

Settings → Copy Run Command and a two-second hold on Settings both copy the same command on every platform.

```sh
python3 -I "$HOME/.bean-uploader/uploader.zip"
```

V10 uses the installed ZIP directly. On Android it still uses the legacy mobile SQLite history
under `~/telegram-backup/data` without installing or replacing the old Python script.
Stop the old process before running the ZIP. On Windows use PowerShell with Python 3.10+ available as `python3`.

Settings → Download Uploader opens the public `/download-uploader` guide.
The guide uses the current HTTPS origin for both installation and updates. Use a stable production domain.
The executable ZIP includes Python sources and dependencies. It creates separate private state in
`~/.bean-uploader` and writes one `ubuntu-linked-backup-v1` manifest per completed file.
The uploader preserves originals and adds previews for new uploads using [the V4 preview module](tools/uploader/previews.py). See [the uploader guide](tools/uploader/README.md) for dependencies. The older desktop script is independent.
Existing archives from Telegram Backup Resume are not converted by this installer.

To publish changes, increment the integer in `tools/uploader/VERSION` and build in a clean Python 3.10+ environment.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r tools/uploader/requirements.txt
.venv/bin/python tools/build_uploader.py
.venv/bin/python -I tools/test_uploader.py
npm run build
```

Deploy the updated sources, `public/bean-uploader.zip` and `public/uploader-release.json` together.
Clients accept only a higher version from the original HTTPS origin. SHA-256 detects inconsistent files.
The same site provides both files, so anyone with deployment access can distribute executable updates.
Protect deployment credentials. Never include local sessions, progress databases or user configuration in releases.

## Google editors

Open Excel, CSV, TSV or ODS files in Sheets, Word, ODT or RTF in Docs, and PowerPoint or ODP in Slides. The modal uses the corresponding Google product icon. By default the button downloads the original and opens the Google editor home page in a new tab. Use its folder icon and Upload to choose the downloaded file. Google may ask you to sign in. No Telegram link or login data is sent to Google.

To bring edits back, download the edited document from Google and choose **Save edited copy to Telegram** in the gallery modal. Confirm the name and destination. The upload queue stores the copy in the original gallery folder or Home. The original stays unchanged. Saving from Hidden and Recycle Bin is disabled.

### Optional one-click Drive import

A deployment owner can enable direct conversion by enabling the Google Drive API, configuring the OAuth consent screen and creating a Web OAuth client with the site's exact JavaScript origin. Set the public client ID in `VITE_GOOGLE_CLIENT_ID` at build time and redeploy. Never set a client secret. See [Google's browser token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model) and [Drive upload and conversion](https://developers.google.com/workspace/drive/api/guides/manage-uploads).

Direct mode requests only `drive.file` on a button click. It uploads the selected document to the user's Drive, saves the new Drive ID locally for reopening, and keeps the access token in memory for the transfer. If a popup is blocked, click the editor link again. Unlink removes the local reference only. Google exports are subject to [Drive export limits](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export). Legacy Office files return in modern Office formats. CSV and TSV export the first sheet only.
