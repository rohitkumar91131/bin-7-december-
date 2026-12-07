from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import mimetypes
import os
import shutil
import tempfile
import time
from pathlib import Path
from urllib.parse import quote

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask
from telethon import TelegramClient
from telethon.sessions import StringSession

from manifest_sync import get_client, upsert_manifest

load_dotenv()
ROOT = Path(__file__).resolve().parent
INDEX = ROOT / "public" / "index.html"
BIN_CHAT_ID = int(os.getenv("TELEGRAM_BIN_CHAT_ID", os.getenv("TELEGRAM_CHAT_ID", "-1005959711219")))
JSON_CHAT_ID = int(os.getenv("TELEGRAM_JSON_CHAT_ID", "-1005818508537"))
MAX_ORIGINAL_BYTES = 450 * 1024 * 1024
BACKFILL_PAGE_SIZE = 12
app = FastAPI(title="Bin Gallery", docs_url=None, redoc_url=None, openapi_url=None)


def gallery_password() -> str:
    value = os.getenv("GALLERY_PASSWORD", "")
    if not value:
        raise HTTPException(503, "GALLERY_PASSWORD is not configured")
    return value


def cookie_signing_key() -> bytes:
    value = os.getenv("SESSION_SIGNING_SECRET", "")
    if not value:
        raise HTTPException(503, "SESSION_SIGNING_SECRET is not configured")
    return value.encode()


def signed_cookie() -> str:
    issued = str(int(time.time()))
    signature = hmac.new(cookie_signing_key(), issued.encode(), hashlib.sha256).hexdigest()
    return f"{issued}.{signature}"


def valid_cookie(value: str | None) -> bool:
    if not value:
        return False
    try:
        issued, signature = value.split(".", 1)
        age = int(time.time()) - int(issued)
        expected = hmac.new(cookie_signing_key(), issued.encode(), hashlib.sha256).hexdigest()
        return 0 <= age <= 12 * 60 * 60 and hmac.compare_digest(signature, expected)
    except (ValueError, HTTPException):
        return False


async def require_login(request: Request):
    if not valid_cookie(request.cookies.get("bin_gallery_auth")):
        raise HTTPException(401, "Login required")


class LoginRequest(BaseModel):
    password: str


def supa():
    return get_client()


def telegram_client() -> TelegramClient:
    api_id, api_hash, session = (os.getenv("TELEGRAM_API_ID", ""),
                                 os.getenv("TELEGRAM_API_HASH", ""),
                                 os.getenv("TELEGRAM_SESSION_STRING", ""))
    if not api_id or not api_hash or not session:
        raise HTTPException(503, "Telegram API credentials and TELEGRAM_SESSION_STRING are required")
    try:
        return TelegramClient(StringSession(session), int(api_id), api_hash,
                              request_retries=2, connection_retries=2, timeout=20)
    except (ValueError, TypeError) as exc:
        raise HTTPException(503, "Telegram session string is invalid") from exc


def all_rows(table: str):
    db, rows, offset = supa(), [], 0
    while True:
        page = db.table(table).select("*").range(offset, offset + 499).execute().data or []
        rows.extend(page)
        if len(page) < 500:
            return rows
        offset += 500


@app.get("/", response_class=HTMLResponse)
async def home():
    return HTMLResponse(INDEX.read_text(encoding="utf-8"))


@app.post("/api/login")
async def login(body: LoginRequest, request: Request):
    if not hmac.compare_digest(body.password, gallery_password()):
        raise HTTPException(401, "Incorrect gallery password")
    response = JSONResponse({"ok": True})
    response.set_cookie("bin_gallery_auth", signed_cookie(), httponly=True,
                        secure=request.url.scheme == "https", samesite="strict",
                        max_age=12 * 60 * 60, path="/")
    return response


@app.post("/api/logout")
async def logout():
    response = JSONResponse({"ok": True})
    response.delete_cookie("bin_gallery_auth", path="/")
    return response


@app.get("/api/status", dependencies=[Depends(require_login)])
async def status():
    latest = (supa().table("backup_batches").select("batch_id,generated_at,manifest_name,json_chat_message_id")
              .order("generated_at", desc=True).limit(1).execute().data or [])
    return {"bin_chat_id": BIN_CHAT_ID, "json_chat_id": JSON_CHAT_ID,
            "latest_manifest": latest[0] if latest else None}


@app.get("/api/backfill/status", dependencies=[Depends(require_login)])
async def backfill_status():
    rows = (supa().table("telegram_backfill_state").select("*")
            .eq("json_chat_id", JSON_CHAT_ID).limit(1).execute().data or [])
    return rows[0] if rows else {"json_chat_id": JSON_CHAT_ID, "messages_scanned": 0,
                                "manifests_synced": 0, "is_complete": False}


@app.post("/api/backfill", dependencies=[Depends(require_login)])
async def backfill_json_history():
    """Import one bounded page of old manifest messages; repeat until done."""
    db = supa()
    rows = (db.table("telegram_backfill_state").select("*")
            .eq("json_chat_id", JSON_CHAT_ID).limit(1).execute().data or [])
    state = rows[0] if rows else {}
    if state.get("is_complete"):
        return {"done": True, "messages_scanned": int(state.get("messages_scanned", 0)),
                "manifests_synced": int(state.get("manifests_synced", 0))}

    cursor = int(state.get("next_offset_id", 0))
    scanned = int(state.get("messages_scanned", 0))
    synced = int(state.get("manifests_synced", 0))
    client = telegram_client()
    await client.connect()
    try:
        if not await client.is_user_authorized():
            raise HTTPException(503, "TELEGRAM_SESSION_STRING is not authorized")
        messages = [message async for message in client.iter_messages(
            JSON_CHAT_ID, offset_id=cursor, limit=BACKFILL_PAGE_SIZE)]
        if not messages:
            complete = True
            new_cursor = cursor
        else:
            complete = len(messages) < BACKFILL_PAGE_SIZE
            new_cursor = min(int(message.id) for message in messages)
            for message in messages:
                scanned += 1
                document = getattr(message, "document", None)
                filename = getattr(getattr(message, "file", None), "name", None) or ""
                if not document or not filename.lower().endswith(".json"):
                    continue
                payload = await client.download_media(message)
                if not payload:
                    continue
                try:
                    manifest = json.loads(bytes(payload).decode("utf-8-sig"))
                    await asyncio.to_thread(upsert_manifest, manifest, Path(filename).name,
                                            JSON_CHAT_ID, int(message.id))
                    synced += 1
                except (UnicodeDecodeError, json.JSONDecodeError, ValueError, KeyError, TypeError):
                    # Invalid or unrelated JSON attachments should not block older messages.
                    continue
        db.table("telegram_backfill_state").upsert({
            "json_chat_id": JSON_CHAT_ID,
            "next_offset_id": new_cursor,
            "messages_scanned": scanned,
            "manifests_synced": synced,
            "is_complete": complete,
        }, on_conflict="json_chat_id").execute()
        return {"done": complete, "messages_scanned": scanned, "manifests_synced": synced,
                "page_messages": len(messages)}
    finally:
        await client.disconnect()


@app.get("/api/gallery", dependencies=[Depends(require_login)])
async def gallery():
    files = {row["file_id"]: row for row in all_rows("backup_files")}
    assets = all_rows("backup_assets")
    newest = {}
    for asset in assets:
        fid = asset.get("file_id")
        if asset.get("kind") != "thumbnail" or fid not in files:
            continue
        previous = newest.get(fid)
        if previous is None or int(asset.get("telegram_message_id", 0)) > int(previous.get("telegram_message_id", 0)):
            newest[fid] = asset
    cards = []
    for fid, asset in newest.items():
        row = files[fid]
        cards.append({
            "file_id": fid, "path": row["path"], "display_name": row["display_name"],
            "original_size": int(row.get("original_size", 0)),
            "mtime_ns": str(row.get("mtime_ns", "0")), "file_date": row.get("file_date"),
            "preview_url": f"/api/media/{quote(str(asset['asset_id']))}",
            "original_url": f"/api/original/{quote(fid)}",
        })
    cards.sort(key=lambda item: (item.get("file_date") or "", item["display_name"].lower()), reverse=True)
    return {"items": cards, "count": len(cards)}


async def bin_message(message_id: int):
    client = telegram_client()
    await client.connect()
    try:
        if not await client.is_user_authorized():
            raise HTTPException(503, "TELEGRAM_SESSION_STRING is not authorized")
        message = await client.get_messages(BIN_CHAT_ID, ids=message_id)
        if not message:
            raise HTTPException(404, "Telegram media message not found")
        return client, message
    except BaseException:
        await client.disconnect()
        raise


@app.get("/api/media/{asset_id}", dependencies=[Depends(require_login)])
async def preview(asset_id: str):
    records = supa().table("backup_assets").select("*").eq("asset_id", asset_id).limit(1).execute().data or []
    if not records:
        raise HTTPException(404, "Preview record not found")
    asset = records[0]
    client, message = await bin_message(int(asset["telegram_message_id"]))
    try:
        content = await client.download_media(message)
    finally:
        await client.disconnect()
    if not content:
        raise HTTPException(404, "Preview media is missing")
    content = bytes(content)
    digest = hashlib.sha256(content).hexdigest()
    if asset.get("sha256") and not hmac.compare_digest(digest.lower(), str(asset["sha256"]).lower()):
        raise HTTPException(502, "Preview checksum verification failed")
    return Response(content=content, media_type="image/webp", headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/original/{file_id}", dependencies=[Depends(require_login)])
async def original(file_id: str):
    db = supa()
    file_rows = db.table("backup_files").select("*").eq("file_id", file_id).limit(1).execute().data or []
    if not file_rows:
        raise HTTPException(404, "File record not found")
    row = file_rows[0]
    expected_size = int(row.get("original_size", 0))
    if expected_size > MAX_ORIGINAL_BYTES:
        raise HTTPException(413, "Original exceeds Vercel's temporary storage capacity")
    records = (db.table("backup_parts").select("*").eq("file_id", file_id)
               .order("part_number").execute().data or [])
    unique = {}
    for part in records:
        unique.setdefault(int(part["part_number"]), part)
    parts = [unique[number] for number in sorted(unique)]
    if not parts or len(parts) != int(parts[0]["total_parts"]):
        raise HTTPException(409, "Some original file parts are missing")

    tempdir = tempfile.mkdtemp(prefix="bin-gallery-", dir="/tmp")
    safe_name = Path(str(row.get("display_name") or "original.bin")).name
    full_path = Path(tempdir) / safe_name
    client = telegram_client()
    await client.connect()
    try:
        if not await client.is_user_authorized():
            raise HTTPException(503, "TELEGRAM_SESSION_STRING is not authorized")
        with full_path.open("wb") as output:
            for part in parts:
                message = await client.get_messages(BIN_CHAT_ID, ids=int(part["telegram_message_id"]))
                if not message:
                    raise HTTPException(404, f"Telegram part {part['part_number']} not found")
                chunk_path = Path(tempdir) / f"part-{int(part['part_number']):06d}.bin"
                if not await client.download_media(message, file=str(chunk_path)):
                    raise HTTPException(502, "Could not download an original part")
                digest = hashlib.sha256(chunk_path.read_bytes()).hexdigest()
                if part.get("sha256") and not hmac.compare_digest(digest.lower(), str(part["sha256"]).lower()):
                    raise HTTPException(502, f"Checksum mismatch in part {part['part_number']}")
                with chunk_path.open("rb") as chunk:
                    shutil.copyfileobj(chunk, output)
                chunk_path.unlink(missing_ok=True)
        if full_path.stat().st_size != expected_size:
            raise HTTPException(502, "Assembled file size does not match the manifest")
    except BaseException:
        shutil.rmtree(tempdir, ignore_errors=True)
        raise
    finally:
        await client.disconnect()

    media_type = mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
    filename = quote(safe_name, safe="")

    def stream_file():
        with full_path.open("rb") as source:
            while block := source.read(1024 * 1024):
                yield block

    return StreamingResponse(stream_file(), media_type=media_type,
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{filename}",
                 "Content-Length": str(expected_size), "Cache-Control": "private, no-store"},
        background=BackgroundTask(shutil.rmtree, tempdir, ignore_errors=True))


@app.post("/api/telegram/webhook")
async def telegram_webhook(request: Request, x_telegram_bot_api_secret_token: str | None = Header(default=None)):
    secret = os.getenv("TELEGRAM_WEBHOOK_SECRET", "")
    if not secret or not x_telegram_bot_api_secret_token or not hmac.compare_digest(
            x_telegram_bot_api_secret_token, secret):
        raise HTTPException(401, "Invalid Telegram webhook secret")
    try:
        update = await request.json()
    except Exception:
        raise HTTPException(400, "Webhook body must be JSON")
    message = update.get("channel_post") or update.get("message")
    if not message or int(message.get("chat", {}).get("id", 0)) != JSON_CHAT_ID:
        return {"ok": True, "ignored": True}
    document = message.get("document") or {}
    name = document.get("file_name", "")
    if not name.lower().endswith(".json") or not document.get("file_id"):
        return {"ok": True, "ignored": True}
    if int(document.get("file_size", 0)) > 4 * 1024 * 1024:
        return {"ok": True, "ignored": True, "reason": "Manifest attachment is unexpectedly large"}
    message_id = int(message["message_id"])
    db = supa()
    processed = (db.table("telegram_manifest_sync").select("message_id")
                 .eq("json_chat_id", JSON_CHAT_ID).eq("message_id", message_id).limit(1).execute().data or [])
    if processed:
        return {"ok": True, "duplicate": True}
    bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "")
    if not bot_token:
        raise HTTPException(503, "TELEGRAM_BOT_TOKEN is not configured")
    async with httpx.AsyncClient(timeout=25) as client:
        lookup = await client.get(f"https://api.telegram.org/bot{bot_token}/getFile",
                                  params={"file_id": document["file_id"]})
        lookup.raise_for_status()
        result = lookup.json()
        file_path = result.get("result", {}).get("file_path") if result.get("ok") else None
        if not file_path:
            raise HTTPException(502, "Telegram could not resolve the manifest file")
        downloaded = await client.get(f"https://api.telegram.org/file/bot{bot_token}/{file_path}")
        downloaded.raise_for_status()
    try:
        manifest = downloaded.json()
    except Exception:
        return {"ok": True, "ignored": True, "reason": "Attachment was not valid JSON"}
    try:
        result = await asyncio.to_thread(upsert_manifest, manifest, Path(name).name, JSON_CHAT_ID, message_id)
    except ValueError as exc:
        return {"ok": True, "ignored": True, "reason": str(exc)}
    return {"ok": True, "batch_id": result[0], "files": result[1], "parts": result[2], "assets": result[3]}
