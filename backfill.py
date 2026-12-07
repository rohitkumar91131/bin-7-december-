"""One-time import of historical JSON manifests from the Telegram JSON chat."""
import asyncio
import json
import os
import tempfile
from pathlib import Path
from dotenv import load_dotenv
from telethon import TelegramClient
from telethon.sessions import StringSession
from manifest_sync import get_client, upsert_manifest

load_dotenv()

async def main():
    api_id, api_hash = int(os.environ["TELEGRAM_API_ID"]), os.environ["TELEGRAM_API_HASH"]
    session = os.environ["TELEGRAM_SESSION_STRING"]
    chat_id = int(os.getenv("TELEGRAM_JSON_CHAT_ID", "-1005818508537"))
    client = TelegramClient(StringSession(session), api_id, api_hash, request_retries=3)
    await client.connect()
    if not await client.is_user_authorized():
        raise RuntimeError("StringSession is not authorized; run generate_session.py again")
    db = get_client()
    offset, known = 0, set()
    while True:
        page = (db.table("telegram_manifest_sync").select("message_id").eq("json_chat_id", chat_id)
                .range(offset, offset + 499).execute().data or [])
        known.update(int(x["message_id"]) for x in page)
        if len(page) < 500:
            break
        offset += 500
    try:
        async for message in client.iter_messages(chat_id, reverse=True):
            if not message.document or int(message.id) in known:
                continue
            name = getattr(message.file, "name", None) or ""
            if name and not name.lower().endswith(".json"):
                continue
            content = await client.download_media(message)
            if not content:
                continue
            try:
                obj = json.loads(bytes(content).decode("utf-8"))
                result = await asyncio.to_thread(upsert_manifest, obj,
                    Path(name or f"manifest-{message.id}.json").name, chat_id, int(message.id))
                known.add(int(message.id))
                print(f"Synced message {message.id} batch {result[0]}")
            except Exception as exc:
                print(f"Skipped message {message.id}: {exc}")
    finally:
        await client.disconnect()

if __name__ == "__main__":
    asyncio.run(main())
