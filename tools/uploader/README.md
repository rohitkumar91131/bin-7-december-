# Bean Uploader

Use Python 3.10+ with SQLite and SSL. No extraction or pip install required.
Open /download-uploader on your trusted Bean Gallery site for commands.

## Force update and MongoDB mirror

`--force-update` installs the newest release immediately when idle. If an uploader run or desktop Telegram transfer is active, it queues the request and follows live transfer, verification and upgrade status in the terminal. It finishes the file currently uploading and installs the update before starting another queued file. Ctrl+C closes the status view while the update continues. The existing `--check` keeps its normal update-check behavior.

On Ubuntu with systemd, run `--enable-mongodb-sync` once to configure one MongoDB URI and enable the 10-minute user timer. The URI prompt is visible in the terminal while typing or pasting. Include the database name in its path, for example `mongodb+srv://<username>:<password>@<cluster-host>/<database>?retryWrites=true&w=majority&appName=<app>`. MongoDB reads the database from the URI, so no second database prompt is needed. MongoDB can run locally or be reached over a trusted network. The initial sync walks all JSON manifests in the Telegram JSON channel; later runs process newer manifests and retry incomplete records. MongoDB stores JSON manifests and metadata including Telegram message IDs, sizes and hashes. Files and thumbnails stay in Telegram. Run `--sync-mongodb` for a manual sync. Requests during an active uploader run queue until it releases the Telegram session.
To install a manually downloaded ZIP use python3 -I bean-uploader.zip --install https://YOUR-GALLERY-HOST
On Windows use PowerShell. If necessary, define python3 for this session with Set-Alias python3 (py -3 -c 'import sys; print(sys.executable)'). Only install from a host you trust to deliver executable updates.

Run this command on every supported platform to check for updates and scan selected folders.

```sh
python3 -I "$HOME/.bean-uploader/uploader.zip"
```

## File previews and repair

V19 generates source-code cards, text extracts, Office previews, archive lists,
SQLite table names, audio waveforms and file information cards. Pillow with
WebP support and DejaVu Sans Mono enables raster text cards. The portable
fallback is an escaped SVG. FFmpeg handles supported audio and video formats,
Poppler renders PDFs and 7z is optional for RAR and 7z listings. File previews
can show private text from the file. They go to the same Bin as the original.

Use **Copy Repair Thumbnails Command** in Gallery Settings on the original
uploader device, or run

```sh
python3 -I "$HOME/.bean-uploader/uploader.zip" --redo-thumbnails
```

An idle uploader runs this once. If the uploader is busy, the next launch
handles the queued request after normal uploads. From V22, automatic runs check
up to 50 files per run and save progress after each check across restarts. The check can take time on large backups.
It uses this installation's completed records, selected folders and original
JSON channel. It skips missing or changed local files, moved or deleted
manifests and existing thumbnails. For eligible files it verifies part hashes,
then sends a still thumbnail and a small JSON update. It never resends the
original. Use **Sync latest + history** to see repairs in Gallery.
This command does not cover browser uploads or unrelated backup databases.

## Automatic desktop backup on Linux

On Ubuntu and other systemd desktops, v18 defaults to automatic backup.
After Telegram sign-in, press Enter to accept or type n for manual uploads.
Existing accounts with no service get automatic backup on the first normal run
after upgrading. An existing service keeps its ON or OFF state. The --check
and --once commands never enable a service. The service waits for any
manual scan to finish, then checks again 60 seconds after each run.

Turn automatic backup on after setup with

```sh
loginctl enable-linger && systemctl --user enable --now --no-block bean-uploader.service
```

This enables your user service manager at boot, including before login.
Stop automatic backup and disable it on restart with

```sh
systemctl --user disable --now bean-uploader.service
```

OFF leaves manual transfers, other user services, login lingering and uploaded files intact.
To change folders, turn automatic backup off, run with --folders and enable it again.

## Watch uploads

In Gallery Settings, use **Copy Current Upload Command** and paste it in a second terminal.

```sh
python3 -I "$HOME/.bean-uploader/uploader.zip" --current-upload
```

## Instagram and YouTube downloads

Install `yt-dlp` and `ffmpeg` (and optionally `gallery-dl` for Instagram carousels/posts) on Ubuntu, e.g. `pipx install yt-dlp gallery-dl && sudo apt install ffmpeg libnotify-bin`. In Bean Gallery, open Settings → **Download video · Instagram / YouTube** (or share a link directly from Android) and submit a supported link. The browser posts the request to the private Telegram `TASK` channel. Ubuntu checks that channel on every background cycle and manual run, automatically falling back between `yt-dlp`, `gallery-dl`, single-stream formats and installed browser cookies (`chrome`, `chromium`, `brave`, `firefox`, `edge`).

From V45, Ubuntu desktops show live native notifications (`notify-send` / D-Bus) when a new YouTube or Instagram video arrives to download, updating in-place with download percentage, speed/ETA, Telegram upload progress and completion or failure status.

The uploader keeps `pending.json`, `in_progress.json` and `completed.json` in `~/.bean-uploader/`, with owner-only permissions. Failed attempts are recorded in `completed.json` with `status: "failed"` and an error. Temporary download directories are cleaned up automatically after Telegram backup finishes.

V23 shows both Small and Large queues, including idle workers, preview creation,
verification, retry waits and JSON confirmation. It also shows active transfers
from the standalone Ubuntu backup script. Ctrl+C closes the view. A redirected
command prints one snapshot. Launching without options while a backup runs
opens the full dashboard.

On Linux desktops, the uploader waits 60 seconds between background checks of
selected folders while transfers are running. New files get a 30-second stability
check. From V24, each queue picks the most recently modified waiting file
first, both at startup and after rescans. Active transfers finish before the
next file in their queue starts.
Queue countdowns refresh every five seconds during rate limits and network retries.
Leave the backup running to resume automatically.

For the full scan and queue dashboard, run

```sh
python3 -I "$HOME/.bean-uploader/uploader.zip" --status
```

Uploader v15+ shows scan progress, active filenames, percentages and remaining bytes.
Ctrl+C closes only the status view. Redirecting output prints one snapshot.
An older installation needs a normal update and a fresh run to report progress.

Use --folders to change folders, --types to change the upload file types, --once to exit after a scan or --check to check for and install updates.
From V21, --check during a backup verifies any newer release without replacing the live ZIP.
The backup checks again at midnight or on the next launch.
The picker lists visible folders in your home and available Android shared storage.
Enter numbers like 1,3,5 or 2-4. Type all to select every folder in the current list and its subfolders. Use open 2 to browse a folder, back to return and clear to reset.
You can also enter an absolute path. Press Enter on a blank line and confirm with y.
Selecting a parent includes its subfolders. Only confirmed folders are scanned for uploads.
The default file filter uploads common images (including SVG and AVIF), video, audio, PDF,
office documents, spreadsheets, presentations, text, HTML and EPUB files. It skips source code,
dependency files and archives. Choose all files during setup, or run with --types to change this choice.
Default mode stays open for local midnight updates. Restart to scan for new files. Ctrl+C stops.
Keep ~/.bean-uploader private. It stores credentials, Telegram session and upload progress.
Use one Telegram account per install. Never share this folder or add it to a backup.
Uploads use private owner-only Bin and JSON channels. Telegram cloud storage is not end-to-end encrypted.
Check files in the gallery before relying on them. Empty files, hidden dot entries and symlinks are skipped.
A stop between a Telegram send and a local checkpoint may cause a duplicate on retry.
Third-party Python source is bundled under its respective licenses in licenses/.

Before uploading, the scan observes pending files together for 30 seconds. Temporary download names,
known companion markers and changing files are skipped. Restart after downloads finish. A paused
download with no marker can look complete. For best results use a separate download staging folder.
Network errors retry with 5–60 second backoff. Telegram flood waits use the requested delay.
Before publishing JSON, the uploader checks each part's Telegram message, file size and caption.
It retries missing parts up to three times. Unresolved files stay incomplete for the next launch.
Finished files are skipped on later scans. This check does not audit old backups.

V4 previews apply to new uploads. Install FFmpeg (ffprobe and libx264) and Poppler (pdftoppm)
on PATH before scanning to enable image, midpoint video and first-page PDF thumbnails.
The Termux setup command installs these dependencies. Availability depends on installed codecs.
HTML and plain text use built-in escaped text cards. Missing tools or unsupported media do not
prevent the original upload. Ordinary scans skip completed files. Use the repair command above for old previews.

Termux migration
Stop the old script and use the shared command above. Install only if the ZIP is missing.
V10 leaves existing scripts untouched. Keep both ~/.bean-uploader and ~/telegram-backup/data.
The original mobile channels must be accessible to the signed-in account. For shared storage,
the old files table (status done) is read only. The continuous database's completed table is
checked by relative path, size and exact mtime_ns and updated after JSON confirmation.
Existing partial chunks are checked against the original hash, Telegram caption and size.
V5 progress, configuration and session remain in ~/.bean-uploader. No old login is imported.

V7 supports --credentials to re-enter your API ID and API hash and continue the scan.
Use the same application at https://my.telegram.org/apps. Hash input is hidden.

V8 shows current file and part progress plus counts and sizes for this scan's upload queue.
Previously completed files, thumbnails and metadata are excluded. Sizes use decimal GB/MB.
Resumed parts count once as processed. A file counts as done after JSON confirmation.
Deferred files remain in the outstanding total until the next scan.

V9 splits the scan into two concurrent queues. Small handles files up to and including 10 MiB.
Large handles files above 10 MiB. Each queue works on one file at a time using the same account.
The terminal shows both queues and combined totals. Both share bandwidth and Telegram limits.

V11 releases the exclusive lock after the scan, before waiting for midnight updates.
A new launch retires the idle watcher. Active uploads remain protected. If an older
version reports a busy lock, stop the old process before updating. Never remove
running.lock to bypass a lock or clear Termux data.

V12 hides inaccessible folders from the picker and remembers denied paths during scans.
After granting storage permission, run with --folders and confirm your selection to retry those paths.

V13 generates CSV table thumbnails locally for new uploads using the first seven rows
and up to three columns. No extra packages are required. Search csv in Bean Gallery.

V14 reports the current scan folder, elapsed time, checked files, backup matches and pending size.
Scan totals are provisional until all download markers have been checked. Unindexed legacy history
uses a temporary lookup table without modifying the original files table.

## Browser folder picker

Run `python3 -I "$HOME/.bean-uploader/uploader.zip" --folders --web-picker` to open a temporary localhost folder picker. Press `>` to expand subfolders and tick the folders to include. Previously selected folders are checked when the picker opens, and the selected folder paths are listed below the tree as you change them. Use Clear all selections to reset the list. Unticking a subfolder under a selected parent saves an explicit exclusion, so the recursive scan skips it on later runs. After saving, the terminal lists the committed folders and exclusions, then scans locally and shows checked, backed up and pending counts with pending bytes. This preview does not upload files. The picker then exits; after it exits, start the automatic uploader service to rescan the selected folders and build a fresh pending upload queue.
