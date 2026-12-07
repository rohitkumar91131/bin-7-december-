"""Convert a Telegram-uploaded backup manifest into Supabase rows."""
import hashlib
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from supabase import create_client
import os

load_dotenv()
TZ = ZoneInfo(os.getenv("GALLERY_TIMEZONE", "Asia/Kolkata"))


def get_client():
    url = os.getenv("SUPABASE_URL", "").strip()
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        raise RuntimeError("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env")
    return create_client(url, key)


def make_file_id(path: str, size: int, mtime_ns: int) -> str:
    return hashlib.sha256(f"{path}\0{size}\0{mtime_ns}".encode("utf-8")).hexdigest()


def file_row(path: str, size: int, mtime_ns: int) -> dict:
    dt = datetime.fromtimestamp(mtime_ns / 1_000_000_000, TZ)
    return {
        "file_id": make_file_id(path, size, mtime_ns),
        "path": path,
        "display_name": Path(path).name,
        "original_size": size,
        "mtime_ns": mtime_ns,
        "file_date": dt.isoformat(),
        "extension": Path(path).suffix.lower(),
        "is_folder": False,
    }


def rows_from_manifest(obj: dict, manifest_name: str, json_chat_id: int | None, message_id: int | None):
    if obj.get("schema") != "ubuntu-linked-backup-v1":
        raise ValueError(f"Unsupported manifest schema: {obj.get('schema')!r}")
    expected_bin = int(os.getenv("TELEGRAM_BIN_CHAT_ID", "-1005959711219"))
    if int(obj.get("bin_chat_id", expected_bin)) != expected_bin:
        raise ValueError(f"Manifest Bin chat ID does not match configured Bin chat {expected_bin}")
    batch_id = int(obj["batch_id"])
    batches = [{
        "batch_id": batch_id,
        "generated_at": obj.get("generated_at"),
        "bin_chat_id": int(obj.get("bin_chat_id", os.getenv("TELEGRAM_BIN_CHAT_ID", "-1005959711219"))),
        "uploaded_bytes": int(obj.get("uploaded_bytes", 0)),
        "manifest_name": Path(manifest_name).name,
        "parts_count": len(obj.get("parts", [])),
        "assets_count": len(obj.get("assets", [])),
        "json_chat_id": json_chat_id,
        "json_chat_message_id": message_id,
    }]
    files, parts, assets = {}, {}, {}
    for p in obj.get("parts", []):
        path = str(p["path"])
        size, mtime = int(p.get("original_size", 0)), int(p.get("mtime_ns", 0))
        f = file_row(path, size, mtime)
        files[f["file_id"]] = f
        pid = str(p["part_id"])
        parts[pid] = {
            "part_id": pid, "file_id": f["file_id"],
            "part_number": int(p.get("part_number", 1)),
            "total_parts": int(p.get("total_parts", 1)),
            "size_bytes": int(p.get("size_bytes", 0)), "sha256": p.get("sha256"),
            "telegram_message_id": int(p["telegram_message_id"]), "batch_id": batch_id,
            "previous_part": p.get("previous_part"), "next_part": p.get("next_part"),
        }
    for a in obj.get("assets", []):
        path = str(a["path"])
        size, mtime = int(a.get("original_size", 0)), int(a.get("mtime_ns", 0))
        f = file_row(path, size, mtime)
        files.setdefault(f["file_id"], f)
        aid = str(a["asset_id"])
        assets[aid] = {
            "asset_id": aid, "file_id": f["file_id"],
            "kind": str(a.get("kind", "thumbnail")),
            "size_bytes": int(a.get("size_bytes", 0)), "sha256": a.get("sha256"),
            "telegram_message_id": int(a["telegram_message_id"]), "batch_id": batch_id,
        }
    return batches, list(files.values()), list(parts.values()), list(assets.values())


def upsert_manifest(obj: dict, manifest_name: str, json_chat_id: int | None, message_id: int | None):
    batches, files, parts, assets = rows_from_manifest(obj, manifest_name, json_chat_id, message_id)
    client = get_client()
    # Parent rows first because parts and previews reference these rows.
    for table, rows in (("backup_batches", batches), ("backup_files", files),
                        ("backup_parts", parts), ("backup_assets", assets)):
        for start in range(0, len(rows), 100):
            client.table(table).upsert(rows[start:start + 100]).execute()
    if json_chat_id is not None and message_id is not None:
        client.table("telegram_manifest_sync").upsert({
            "json_chat_id": json_chat_id,
            "message_id": message_id,
            "batch_id": batches[0]["batch_id"],
            "manifest_name": Path(manifest_name).name,
        }, on_conflict="json_chat_id,message_id").execute()
    return batches[0]["batch_id"], len(files), len(parts), len(assets)
