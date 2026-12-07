from __future__ import annotations

import asyncio
import hashlib
import json
import os
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import streamlit as st
from dotenv import load_dotenv
from supabase import create_client
from telethon import TelegramClient
from telethon.errors import SessionPasswordNeededError

load_dotenv()
APP = Path(__file__).resolve().parent
CACHE = APP / ".cache"
CACHE.mkdir(exist_ok=True)
TZ = ZoneInfo(os.getenv("GALLERY_TIMEZONE", "Asia/Kolkata"))
MANIFEST_DIR = os.getenv("MANIFEST_DIR", "/home/rohit-kumar/telegram-backup/manifests")
SESSION = os.getenv("TELEGRAM_SESSION", str(APP / "telegram_gallery_session"))
st.set_page_config(page_title="Bin Gallery", page_icon="🖼️", layout="wide")
st.title("🖼️ Bin Gallery")
st.caption("Telegram backup gallery · date-wise filter")


def cfg():
    return {
        "url": os.getenv("SUPABASE_URL", "").strip(),
        "key": os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip(),
        "chat": os.getenv("TELEGRAM_CHAT_ID", "-1005959711219").strip(),
        "api_id": st.session_state.get("tg_api_id") or os.getenv("TELEGRAM_API_ID", ""),
        "api_hash": st.session_state.get("tg_api_hash") or os.getenv("TELEGRAM_API_HASH", ""),
        "session": os.getenv("TELEGRAM_SESSION", SESSION),
    }


def supa():
    c = cfg()
    if not c["url"] or not c["key"]:
        raise RuntimeError(".env में SUPABASE_URL और SUPABASE_SERVICE_ROLE_KEY सेट करें।")
    return create_client(c["url"], c["key"])


def tg():
    c = cfg()
    if not c["api_id"] or not c["api_hash"]:
        raise RuntimeError("Telegram API ID और API hash सेट करें।")
    return TelegramClient(c["session"], int(c["api_id"]), c["api_hash"], request_retries=3)


def file_id(path: str, size: int, mtime: int) -> str:
    return hashlib.sha256(f"{path}\0{size}\0{mtime}".encode()).hexdigest()


def file_date(mtime: int) -> datetime:
    return datetime.fromtimestamp(mtime / 1_000_000_000, TZ)


def parse_manifests(folder: Path):
    batches, files, parts, assets, errors = {}, {}, {}, {}, []
    paths = sorted(folder.glob("*.json"))
    if not folder.is_dir():
        raise RuntimeError(f"Manifest folder नहीं मिला: {folder}")
    for mf in paths:
        try:
            obj = json.loads(mf.read_text(encoding="utf-8"))
            batch = int(obj["batch_id"])
            batches[batch] = {
                "batch_id": batch, "generated_at": obj.get("generated_at"),
                "bin_chat_id": int(obj.get("bin_chat_id", -1005959711219)),
                "uploaded_bytes": int(obj.get("uploaded_bytes", 0)),
                "manifest_name": mf.name, "parts_count": len(obj.get("parts", [])),
                "assets_count": len(obj.get("assets", [])),
            }
            for p in obj.get("parts", []):
                path = str(p["path"])
                size, mtime = int(p.get("original_size", 0)), int(p.get("mtime_ns", 0))
                fid = file_id(path, size, mtime)
                files[fid] = {"file_id": fid, "path": path, "display_name": Path(path).name,
                    "original_size": size, "mtime_ns": mtime, "file_date": file_date(mtime).isoformat(),
                    "extension": Path(path).suffix.lower(), "is_folder": False}
                pid = str(p["part_id"])
                parts[pid] = {"part_id": pid, "file_id": fid,
                    "part_number": int(p.get("part_number", 1)), "total_parts": int(p.get("total_parts", 1)),
                    "size_bytes": int(p.get("size_bytes", 0)), "sha256": p.get("sha256"),
                    "telegram_message_id": int(p["telegram_message_id"]), "batch_id": batch,
                    "previous_part": p.get("previous_part"), "next_part": p.get("next_part")}
            for a in obj.get("assets", []):
                path = str(a["path"])
                size, mtime = int(a.get("original_size", 0)), int(a.get("mtime_ns", 0))
                fid = file_id(path, size, mtime)
                files.setdefault(fid, {"file_id": fid, "path": path, "display_name": Path(path).name,
                    "original_size": size, "mtime_ns": mtime, "file_date": file_date(mtime).isoformat(),
                    "extension": Path(path).suffix.lower(), "is_folder": False})
                aid = str(a["asset_id"])
                assets[aid] = {"asset_id": aid, "file_id": fid, "kind": str(a.get("kind", "thumbnail")),
                    "size_bytes": int(a.get("size_bytes", 0)), "sha256": a.get("sha256"),
                    "telegram_message_id": int(a["telegram_message_id"]), "batch_id": batch}
        except Exception as exc:
            errors.append(f"{mf.name}: {exc}")
    return paths, batches, list(files.values()), list(parts.values()), list(assets.values()), errors


def sync_manifests(folder: Path):
    paths, batches, files, parts, assets, errors = parse_manifests(folder)
    client = supa()
    for table, rows in (("backup_batches", list(batches.values())), ("backup_files", files),
                        ("backup_parts", parts), ("backup_assets", assets)):
        for i in range(0, len(rows), 100):
            client.table(table).upsert(rows[i:i + 100]).execute()
    return len(paths), len(files), len(parts), len(assets), errors


def fetch_all(table: str):
    client, offset, result = supa(), 0, []
    while True:
        page = client.table(table).select("*").range(offset, offset + 499).execute().data or []
        result.extend(page)
        if len(page) < 500:
            return result
        offset += 500


async def is_authorized():
    client = tg()
    await client.connect()
    try:
        return await client.is_user_authorized()
    finally:
        await client.disconnect()


async def send_code(phone: str):
    client = tg()
    await client.connect()
    try:
        return await client.send_code_request(phone)
    finally:
        await client.disconnect()


async def sign_in(phone: str, code: str, code_hash: str, password: str | None):
    client = tg()
    await client.connect()
    try:
        if password:
            await client.sign_in(password=password)
        else:
            await client.sign_in(phone=phone, code=code, phone_code_hash=code_hash)
        return True
    except SessionPasswordNeededError:
        return "2fa"
    finally:
        await client.disconnect()


def telegram_download(message_id: int, checksum: str | None, suffix: str):
    c = cfg()
    target = CACHE / f"{checksum or ('message-' + str(message_id))}{suffix}"
    if target.exists() and target.stat().st_size:
        return target

    async def run():
        client = tg()
        await client.connect()
        try:
            if not await client.is_user_authorized():
                raise RuntimeError("Telegram login नहीं हुआ या session expire है।")
            message = await client.get_messages(int(c["chat"]), ids=message_id)
            if not message:
                raise RuntimeError(f"Telegram message {message_id} नहीं मिला।")
            if not await client.download_media(message, file=str(target)):
                raise RuntimeError("Telegram से file download नहीं हुई।")
        finally:
            await client.disconnect()
    asyncio.run(run())
    if checksum and hashlib.sha256(target.read_bytes()).hexdigest().lower() != checksum.lower():
        target.unlink(missing_ok=True)
        raise RuntimeError(f"SHA-256 verification fail हुई (message {message_id})।")
    return target


def fetch_original(row):
    client = supa()
    parts = client.table("backup_parts").select("*").eq("file_id", row["file_id"]).order("part_number").execute().data or []
    # A file can have been backed up more than once. Keep one message per numbered part.
    unique = {}
    for part in parts:
        unique.setdefault(int(part["part_number"]), part)
    parts = [unique[n] for n in sorted(unique)]
    if not parts or len(parts) != int(parts[0]["total_parts"]):
        raise RuntimeError("Original file के सभी parts Supabase में नहीं मिले।")
    out = CACHE / f"{row['file_id']}_original{row.get('extension') or '.bin'}"
    if out.exists() and out.stat().st_size == int(row["original_size"]):
        return out
    tmp = out.with_suffix(out.suffix + ".tmp")
    with tmp.open("wb") as dest:
        for part in parts:
            p = telegram_download(int(part["telegram_message_id"]), part.get("sha256"), ".part")
            with p.open("rb") as src:
                while data := src.read(1024 * 1024):
                    dest.write(data)
    tmp.replace(out)
    if out.stat().st_size != int(row["original_size"]):
        out.unlink(missing_ok=True)
        raise RuntimeError("Downloaded file का size manifest से match नहीं करता।")
    return out


def human_size(n):
    n = float(n or 0)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{int(n)} B" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024


# Sidebar connections, import and user-login controls.
with st.sidebar:
    st.header("Connections")
    st.text_input("Manifest folder", value=MANIFEST_DIR, key="manifest_dir")
    if st.button("JSON manifests → Supabase", use_container_width=True):
        try:
            with st.spinner("JSON manifests sync हो रहे हैं…"):
                stats = sync_manifests(Path(st.session_state.manifest_dir).expanduser())
            st.success(f"{stats[0]} JSON · {stats[1]} files · {stats[2]} parts · {stats[3]} previews")
            if stats[4]:
                st.warning("Skipped: " + "; ".join(stats[4][:5]))
            st.cache_data.clear()
        except Exception as exc:
            st.error(str(exc))

    st.divider()
    st.subheader("Telegram user login")
    c = cfg()
    api_id = st.text_input("Telegram API ID", value=str(c["api_id"]), key="api_id_box")
    api_hash = st.text_input("Telegram API hash", value=str(c["api_hash"]), type="password", key="api_hash_box")
    if api_id and api_hash:
        st.session_state.tg_api_id, st.session_state.tg_api_hash = api_id, api_hash
    try:
        connected = asyncio.run(is_authorized()) if api_id and api_hash else False
    except Exception:
        connected = False
    if connected:
        st.success("Telegram connected")
    else:
        phone = st.text_input("Phone number (+country code)", placeholder="+91…")
        if st.button("Send login code", use_container_width=True):
            try:
                sent = asyncio.run(send_code(phone))
                st.session_state.phone, st.session_state.phone_code_hash = phone, sent.phone_code_hash
                st.success("Telegram app में आया code नीचे डालें।")
            except Exception as exc:
                st.error(str(exc))
        if st.session_state.get("phone_code_hash"):
            code = st.text_input("Telegram code")
            password = st.text_input("Two-step password (अगर enabled हो)", type="password")
            if st.button("Login", use_container_width=True):
                try:
                    outcome = asyncio.run(sign_in(st.session_state.phone, code,
                                                  st.session_state.phone_code_hash, password or None))
                    if outcome == "2fa":
                        st.info("Two-step password भरकर Login फिर दबाएँ।")
                    else:
                        st.session_state.phone_code_hash = None
                        st.success("Telegram login successful")
                        st.rerun()
                except Exception as exc:
                    st.error(str(exc))
    st.caption("Telegram session इस computer पर local रहती है।")


@st.cache_data(ttl=30, show_spinner=False)
def gallery_data():
    return fetch_all("backup_files"), fetch_all("backup_assets")

try:
    all_files, all_assets = gallery_data()
except Exception as exc:
    st.error(f"Supabase से data नहीं मिला: {exc}")
    st.info("पहले schema.sql चलाएँ, .env भरें, फिर JSON manifests sync करें।")
    st.stop()
file_map = {r["file_id"]: r for r in all_files}
thumb_map = {}
for asset in all_assets:
    if asset.get("kind") != "thumbnail" or asset.get("file_id") not in file_map:
        continue
    prev = thumb_map.get(asset["file_id"])
    if prev is None or int(asset["telegram_message_id"]) > int(prev["telegram_message_id"]):
        thumb_map[asset["file_id"]] = asset
cards = [{**file_map[fid], "preview": asset} for fid, asset in thumb_map.items()]

if not cards:
    st.info("Gallery खाली है। Sidebar से manifests sync करें।")
    st.stop()

def card_day(card):
    return datetime.fromtimestamp(int(card.get("mtime_ns", 0)) / 1e9, TZ).date()

days = [card_day(c) for c in cards]
lo, hi = min(days), max(days)
a, b, q = st.columns([1, 1, 2])
with a:
    from_day = st.date_input("From date", lo, min_value=lo, max_value=hi)
with b:
    to_day = st.date_input("To date", hi, min_value=lo, max_value=hi)
with q:
    search = st.text_input("Search files", placeholder="pickle, screenshot, Downloads…")
filtered = [c for c in cards if from_day <= card_day(c) <= to_day and
            (not search or search.casefold() in c["path"].casefold())]
st.caption(f"{len(filtered):,} previews · original file modified date · {lo} to {hi}")
page_size = 48
page_count = max(1, (len(filtered) + page_size - 1) // page_size)
page_no = st.number_input("Page", 1, page_count, 1, label_visibility="collapsed")

@st.dialog("Original file")
def open_original(row, preview):
    c = cfg()
    st.write(row["path"])
    st.caption(f"{human_size(row['original_size'])} · {file_date(int(row['mtime_ns'])):%Y-%m-%d %H:%M:%S %Z}")
    try:
        with st.spinner("Telegram से original file डाउनलोड हो रही है…"):
            full = fetch_original(row)
        st.image(str(full), use_container_width=True)
        st.download_button("Download original", data=full.read_bytes(), file_name=row["display_name"])
    except Exception as exc:
        st.error(f"Original file नहीं खुली: {exc}")
        st.caption(f"Thumbnail Telegram message: {preview.get('telegram_message_id')}")

subset = filtered[(int(page_no) - 1) * page_size:int(page_no) * page_size]
for start in range(0, len(subset), 4):
    cols = st.columns(4, gap="medium")
    for col, card in zip(cols, subset[start:start + 4]):
        with col:
            preview = card["preview"]
            try:
                thumb = telegram_download(int(preview["telegram_message_id"]), preview.get("sha256"), ".webp")
                st.image(str(thumb), use_container_width=True)
            except Exception as exc:
                st.warning("Preview download नहीं हुआ")
                with st.expander("Details"):
                    st.code(str(exc))
            st.markdown(f"**{card['display_name']}**")
            st.caption(f"{card_day(card)} · {human_size(card['original_size'])}")
            st.caption(card["path"])
            if st.button("Open original", key=f"open-{card['file_id']}", use_container_width=True):
                st.session_state.selected_file = card["file_id"]
                st.rerun()
selected = st.session_state.get("selected_file")
if selected in file_map:
    st.session_state.selected_file = None
    open_original(file_map[selected], thumb_map[selected])
