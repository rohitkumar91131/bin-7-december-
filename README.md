# Bin Gallery

Python gallery for two Telegram chats:

- **Bin chat `-1005959711219`** holds original file parts and preview/thumbnail assets. The gallery downloads these on demand and verifies SHA-256 checksums.
- **JSON chat `-1005818508537`** holds backup manifest JSON files. `worker.py` imports their metadata into Supabase, watches new posts, and scans every five minutes to recover messages missed during a disconnect.

The gallery shows thumbnail cards, filters by the original file's modified date (`mtime_ns`, displayed in `Asia/Kolkata`), searches paths, and opens the full original file in a modal. It refreshes Supabase data every 30 seconds.

## Setup

1. Run [`schema.sql`](schema.sql) once in the Supabase SQL Editor.
2. Copy `.env.example` to `.env` and fill in the Supabase URL/service-role key and Telegram API ID/hash. Keep `.env` private.
3. Install dependencies:

   ```bash
   cd /home/rohit-kumar/Desktop/bin/telegram-gallery
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```

4. Authorize the background worker once from a terminal. Enter the Telegram phone number, login code and (if enabled) 2FA password when prompted:

   ```bash
   python worker.py --login
   ```

5. Start the always-on JSON listener and the gallery in separate terminals:

   ```bash
   python worker.py
   streamlit run app.py
   ```

   The first worker run backfills JSON documents already in the JSON chat. New manifests sync automatically as they arrive. The Streamlit sidebar performs a separate Telegram login for downloading media from the Bin chat; the worker and gallery use separate local session files.

## Run the worker with systemd

After step 4, install the included user service:

```bash
mkdir -p ~/.config/systemd/user
cp bin-gallery-worker.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now bin-gallery-worker.service
```

Check it with `systemctl --user status bin-gallery-worker.service` and read logs with `journalctl --user -u bin-gallery-worker.service -f`.

## Data and credentials

- Supabase stores manifest metadata, checksums and Telegram message IDs. Image/file bytes remain in Telegram and are cached locally under `.cache/` after they are requested.
- The Telegram sessions are local files and must not be shared or committed.
- The Supabase service-role key is used by the local Python processes and bypasses RLS. Do not expose it in browser code or publish this app with the key embedded.
- The worker only accepts JSON with schema `ubuntu-linked-backup-v1` and the configured Bin chat ID. It treats manifest content as data.
