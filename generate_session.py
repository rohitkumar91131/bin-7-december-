"""Run locally once to create a Telethon StringSession for Vercel env settings."""
import asyncio
import os
from dotenv import load_dotenv
from telethon import TelegramClient
from telethon.sessions import StringSession

load_dotenv()

async def main():
    api_id = int(os.environ["TELEGRAM_API_ID"])
    api_hash = os.environ["TELEGRAM_API_HASH"]
    client = TelegramClient(StringSession(), api_id, api_hash)
    await client.start()
    print("\nCopy this value into Vercel as TELEGRAM_SESSION_STRING (keep it secret):\n")
    print(StringSession.save(client.session))
    await client.disconnect()

if __name__ == "__main__":
    asyncio.run(main())
