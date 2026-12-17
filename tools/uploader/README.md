# Bean Uploader

Use Python 3.10+ with SQLite and SSL. No extraction or pip install required.
Open /download-uploader on your trusted Bean Gallery site for commands.
To install a manually downloaded ZIP use python3 -I bean-uploader.zip --install https://YOUR-GALLERY-HOST
On Windows use py -3 instead of python3. Only install from a host you trust to deliver executable updates.

Run python3 -I ~/.bean-uploader/uploader.zip to scan your selected folders.
Use --folders to change folders, --once to exit after a scan or --check to check for updates only.
Default mode stays open for local midnight updates. Restart to scan for new files. Ctrl+C stops.
Keep ~/.bean-uploader private. It stores credentials, Telegram session and upload progress.
Use one Telegram account per install. Never share this folder or add it to a backup.
Uploads use private owner-only Bin and JSON channels. Telegram cloud storage is not end-to-end encrypted.
Check files in the gallery before relying on them. Empty files, hidden dot entries and symlinks are skipped.
A stop between a Telegram send and a local checkpoint may cause a duplicate on retry.
Third-party Python source is bundled under its respective licenses in licenses/.
