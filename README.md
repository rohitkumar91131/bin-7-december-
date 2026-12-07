# Bin Gallery

Local Python/Streamlit gallery for the Telegram backup manifests. Metadata lives in Supabase; thumbnails and original chunks are fetched from Telegram on demand.

## Setup

1. Run `schema.sql` once in the Supabase SQL Editor.
2. Copy `.env.example` to `.env`. Add the Supabase URL and service-role key, and Telegram API ID/hash from `my.telegram.org`. Keep `.env` private.
3. Install and launch:

   ```bash
   cd /home/rohit-kumar/Desktop/bin/telegram-gallery
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   streamlit run app.py
   ```

4. In the sidebar choose **JSON manifests → Supabase**. The default is the existing `~/telegram-backup/manifests` folder.
5. Log in with the Telegram phone number and code. If Telegram requests two-step verification, enter its password.

The app filters by the original file's modified date (`mtime_ns`) in `Asia/Kolkata`. Supabase stores manifest metadata, checksums and Telegram message IDs. Media is cached locally under `.cache` after it is requested. The Telegram session is saved locally and must not be shared. The Supabase service-role key stays in this local Python process; do not publish this app with that key exposed.
