"""Register the deployed Vercel URL as the Telegram bot webhook."""
import os
import httpx
from dotenv import load_dotenv

load_dotenv()
token = os.environ["TELEGRAM_BOT_TOKEN"]
secret = os.environ["TELEGRAM_WEBHOOK_SECRET"]
base = os.environ["VERCEL_BASE_URL"].rstrip("/")
response = httpx.post(f"https://api.telegram.org/bot{token}/setWebhook", json={
    "url": base + "/api/telegram/webhook",
    "secret_token": secret,
    "allowed_updates": ["message", "channel_post"],
    "drop_pending_updates": False,
}, timeout=30)
response.raise_for_status()
print(response.json())
