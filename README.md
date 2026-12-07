# Bin Gallery (Vercel)

A Python FastAPI gallery deployed as a Vercel Function. Vercel needs a top-level ASGI variable named `app`, which is exported from `app.py`.

## Telegram flow

- **Bin chat `-1005959711219`** supplies previews and original file parts. The FastAPI routes fetch these through a Telegram user `StringSession`.
- **JSON chat `-1005818508537`** supplies backup manifests. A Telegram Bot API webhook calls `/api/telegram/webhook` immediately when a new JSON document is posted; the function downloads that small manifest and syncs its metadata to Supabase.
- Vercel does not keep a Python process running between requests. The webhook is the event-driven sync path. Telegram retries webhook updates when the endpoint returns a non-2xx response; imports are idempotent through `telegram_manifest_sync`.

The page shows thumbnail cards, searches paths, filters by original file modified date (`mtime_ns`, `Asia/Kolkata`), and streams the assembled original on demand. The gallery is password-protected. Original files larger than 450 MiB are refused because Vercel function scratch storage is limited.

## Deploy

1. Run [`schema.sql`](schema.sql) in Supabase SQL Editor.
2. In Vercel Project Settings → Environment Variables, add the runtime values listed in `.env.example`; skip `VERCEL_BASE_URL`, which is only for the local webhook-registration script. Keep the Supabase service-role key, Telegram session string, bot token and signing secrets private. `MANIFEST_DIR` is no longer used and can be removed.
3. Make a long random `GALLERY_PASSWORD` and `SESSION_SIGNING_SECRET`. `TELEGRAM_WEBHOOK_SECRET` must contain only letters, digits, `_` or `-`.
4. Generate the Telegram user session locally. Put `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` in a local `.env`, then run:

   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   python generate_session.py
   ```

   Copy the printed StringSession into Vercel as `TELEGRAM_SESSION_STRING`. This session lets server routes access the Bin chat; do not put it in frontend code or GitHub.
5. Deploy the latest commit. `vercel.json` sets the FastAPI function duration and bundles `public/index.html`.
6. Create a Telegram bot with BotFather, add it as an administrator to the JSON chat, and add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` to Vercel. Telegram sends channel posts to the configured webhook only when the bot can receive updates for that chat.
7. Set `VERCEL_BASE_URL` in a local `.env` to the deployed production URL, alongside the bot token and webhook secret, then register the webhook:

   ```bash
   python register_webhook.py
   ```

8. To import historical JSON messages from the JSON chat, deploy the app, sign in to the gallery, and click **Sync old JSON**. Vercel processes a small page per request and stores its cursor in `telegram_backfill_state`, so the browser can continue safely if interrupted. `TELEGRAM_SESSION_STRING` must be authorized for that JSON chat, and the SQL schema must have been run. This runs after deployment as a Vercel Function; it should not be added to the build command because every deployment would repeat work and a build is not a reliable job runner. New JSON manifests continue to sync through the Telegram webhook.

The local scripts `backfill.py` and `import_local_manifests.py` remain available for local/manual imports. The browser refreshes the gallery every 30 seconds.

## Local development

```bash
uvicorn app:app --reload
```

## Environment variables

See `.env.example`. `MANIFEST_DIR` is local-only for the one-time import and should not be added to Vercel. The existing `TELEGRAM_CHAT_ID` name is accepted as a fallback for the Bin chat ID; use `TELEGRAM_BIN_CHAT_ID` and `TELEGRAM_JSON_CHAT_ID` to make the two sources explicit.

## Security

The gallery cookie is HttpOnly and signed with `SESSION_SIGNING_SECRET`. Supabase access stays in Python server routes. Telegram user and bot credentials are server-side only. The webhook checks Telegram's configured secret-token header and verifies that updates came from the JSON chat. Never commit `.env` or a StringSession.
