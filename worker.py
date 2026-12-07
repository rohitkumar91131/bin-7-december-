"""Keep Supabase synchronized with manifest JSON files posted to Telegram."""
import argparse
import asyncio
import json
import logging
import os
import sys
import tempfile
from pathlib import Path

from dotenv import load_dotenv
from telethon import TelegramClient, events
from manifest_sync import get_client, upsert_manifest

load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("bin-gallery-worker")
APP = Path(__file__).resolve().parent


def env():
    api_id, api_hash = os.getenv("TELEGRAM_API_ID"), os.getenv("TELEGRAM_API_HASH")
    if not api_id or not api_hash:
        raise RuntimeError("Set TELEGRAM_API_ID and TELEGRAM_API_HASH in .env")
    return int(api_id), api_hash, int(os.getenv("TELEGRAM_JSON_CHAT_ID", "-1005818508537")), os.getenv(
        "TELEGRAM_WORKER_SESSION", str(APP / "telegram_worker_session"))


def imported_ids(json_chat_id: int) -> set[int]:
    db = get_client()
    ids, offset = set(), 0
    while True:
        page = (db.table("telegram_manifest_sync").select("message_id")
                .eq("json_chat_id", json_chat_id).range(offset, offset + 499).execute().data or [])
        ids.update(int(r["message_id"]) for r in page)
        if len(page) < 500:
            return ids
        offset += 500


async def is_manifest_message(message):
    if not message or not message.document:
        return False
    try:
        name = message.file.name or ""
    except Exception:
        name = ""
    return not name or name.lower().endswith(".json")


async def process_message(client: TelegramClient, message, json_chat_id: int):
    if not await is_manifest_message(message):
        return None
    name = getattr(getattr(message, "file", None), "name", None) or f"telegram-manifest-{message.id}.json"
    fd, temp_name = tempfile.mkstemp(prefix="bin-gallery-manifest-", suffix=".json")
    os.close(fd)
    try:
        downloaded = await client.download_media(message, file=temp_name)
        if not downloaded:
            raise RuntimeError("Telegram returned no manifest file")
        with open(temp_name, "r", encoding="utf-8") as f:
            obj = json.load(f)
        batch_id, nf, np, na = await asyncio.to_thread(
            upsert_manifest, obj, name, json_chat_id, int(message.id))
        log.info("Synced JSON chat message=%s batch=%s files=%s parts=%s assets=%s",
                 message.id, batch_id, nf, np, na)
        return int(message.id)
    finally:
        Path(temp_name).unlink(missing_ok=True)


async def main(login_only: bool = False):
    api_id, api_hash, json_chat_id, session = env()
    client = TelegramClient(session, api_id, api_hash, request_retries=5,
                            connection_retries=5, retry_delay=5)
    await client.connect()
    if not await client.is_user_authorized():
        if login_only or sys.stdin.isatty():
            log.info("Telegram worker login: enter the phone number, code and 2FA password when prompted.")
            await client.start()
        else:
            raise RuntimeError("Worker session is not authorized. First run: python worker.py --login")
    elif login_only:
        log.info("Worker Telegram session is already authorized.")
        await client.disconnect()
        return

    if login_only:
        log.info("Worker login saved locally. Start the listener with: python worker.py")
        await client.disconnect()
        return

    # Ensure Supabase is reachable before the worker starts monitoring Telegram.
    get_client()
    seen = await asyncio.to_thread(imported_ids, json_chat_id)
    scan_lock = asyncio.Lock()

    async def scan_history():
        async with scan_lock:
            log.info("Scanning JSON chat %s for unsynced manifests", json_chat_id)
            async for msg in client.iter_messages(json_chat_id, reverse=True):
                if int(msg.id) in seen:
                    continue
                try:
                    result = await process_message(client, msg, json_chat_id)
                    if result is not None:
                        seen.add(result)
                except Exception:
                    log.exception("Manifest sync failed for JSON chat message %s", msg.id)

    @client.on(events.NewMessage(chats=json_chat_id))
    async def on_new_manifest(event):
        try:
            result = await process_message(client, event.message, json_chat_id)
            if result is not None:
                seen.add(result)
        except Exception:
            log.exception("New manifest sync failed for message %s", event.message.id)

    await scan_history()  # backfill existing JSON documents once on startup

    async def reconcile():
        while True:
            await asyncio.sleep(300)
            await scan_history()  # recover messages missed during a network outage

    asyncio.create_task(reconcile())
    log.info("Listening for new manifest JSONs in chat %s; media comes from Bin chat %s",
             json_chat_id, os.getenv("TELEGRAM_BIN_CHAT_ID", "-1005959711219"))
    try:
        await client.run_until_disconnected()
    finally:
        await client.disconnect()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--login", action="store_true", help="Create the worker Telegram session, then exit")
    args = parser.parse_args()
    asyncio.run(main(login_only=args.login))
