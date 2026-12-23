"""Mirror all Telegram JSON manifests and their binary payloads into MongoDB."""
import hashlib
import mimetypes
import json
import sqlite3
from contextlib import closing
from pathlib import Path

from pymongo import MongoClient, UpdateOne
from gridfs import GridFSBucket
from telethon import TelegramClient


def settings(root):
    with closing(sqlite3.connect(root / "progress.sqlite3")) as db:
        values = {key: json.loads(value) for key, value in db.execute("SELECT id,value FROM settings")}
    required = ("api_id", "api_hash", "owner", "bin_id", "json_id", "mongodb_uri", "mongodb_database")
    missing = [key for key in required if not values.get(key)]
    if missing:
        raise RuntimeError("Configure Telegram and MongoDB first: " + ", ".join(missing))
    return values


def file_id(entry):
    path = str(entry.get("path") or "")
    size = int(entry.get("original_size") or 0)
    stamp = str(entry.get("mtime_ns") or "0")
    return hashlib.sha256(f"{path}\0{size}\0{stamp}".encode()).hexdigest()


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def filename(message, fallback):
    value = getattr(getattr(message, "file", None), "name", None)
    return str(value or fallback)


async def get_message(client, peer, message_id):
    rows = await client.get_messages(peer, ids=[int(message_id)])
    if not rows:
        return None
    if isinstance(rows, (list, tuple)):
        return next((row for row in rows if row), None)
    return rows


class MongoMirror:
    def __init__(self, root, config, client, database):
        self.root = root
        self.config = config
        self.client = client
        self.database = database
        self.json_peer = None
        self.media_peer = None
        self.bucket = GridFSBucket(database, bucket_name="telegram_blobs", chunk_size_bytes=1024 * 1024)
        self.manifests = database["telegram_manifests"]
        self.files = database["telegram_files"]
        self.payloads = database["telegram_payloads"]
        self.file_parts = database["telegram_file_parts"]
        self.file_assets = database["telegram_file_assets"]
        self.operations = database["gallery_operations"]
        self.state = database["sync_state"]
        self.payloads.create_index("gridfs_id")
        self.files.create_index("path")
        self.files.create_index("modified_at")
        self.file_parts.create_index("file_id")
        self.file_assets.create_index("file_id")

    async def upload_payload(self, entry, kind, json_message_id):
        message_id = int(entry.get("telegram_message_id") or 0)
        expected_size = int(entry.get("size_bytes") or 0)
        expected_hash = str(entry.get("sha256") or "")
        if not message_id or expected_size < 0 or not expected_hash:
            raise ValueError(f"Invalid Telegram {kind} metadata in manifest {json_message_id}")
        key = f"{self.config['bin_id']}:{message_id}:{expected_hash}"
        previous = self.payloads.find_one({"_id": key})
        if previous and self.database["telegram_blobs.files"].find_one({"_id": previous["gridfs_id"]}):
            return {"key": key, "gridfs_id": previous["gridfs_id"], "size_bytes": expected_size,
                    "sha256": expected_hash, "telegram_message_id": message_id, "kind": kind}
        message = await get_message(self.client, self.media_peer, message_id)
        if not message or not getattr(message, "media", None):
            raise RuntimeError(f"Telegram media message {message_id} is unavailable")
        data = await self.client.download_media(message, file=bytes)
        if not isinstance(data, bytes) or len(data) != expected_size or sha256(data) != expected_hash:
            raise RuntimeError(f"Telegram media message {message_id} failed size/hash verification")
        stream = self.bucket.open_upload_stream(
            filename(message, f"{kind}-{message_id}"),
            metadata={"key": key, "kind": kind, "sha256": expected_hash, "telegram_message_id": message_id,
                      "source_chat_id": str(self.config["bin_id"]), "manifest_message_id": int(json_message_id),
                      "path": str(entry.get("path") or "")},
        )
        try:
            stream.write(data)
        finally:
            stream.close()
        gridfs_id = stream._id
        record = {"gridfs_id": gridfs_id, "kind": kind, "size_bytes": expected_size, "sha256": expected_hash,
                  "telegram_message_id": message_id, "source_chat_id": str(self.config["bin_id"])}
        self.payloads.replace_one({"_id": key}, {"_id": key, **record}, upsert=True)
        return {"key": key, **record}

    async def process_manifest(self, message_id, manifest, raw_bytes, uploaded_at):
        manifest_key = f"{self.config['json_id']}:{int(message_id)}"
        self.manifests.update_one({"_id": manifest_key}, {"$set": {
            "json_chat_id": str(self.config["json_id"]), "json_message_id": int(message_id),
            "uploaded_at": uploaded_at, "manifest": manifest,
            "status": "syncing", "last_error": None,
        }}, upsert=True)
        payload_refs = []
        file_rows = {}
        try:
            for kind, field in (("part", "parts"), ("asset", "assets")):
                for entry in manifest.get(field, []):
                    ref = await self.upload_payload(entry, kind, message_id)
                    payload_refs.append(ref)
                    identifier = file_id(entry)
                    row = file_rows.setdefault(identifier, {
                        "_id": identifier, "file_id": identifier, "name": str(entry.get("path", "")).rsplit("/", 1)[-1],
                        "path": str(entry.get("path") or ""), "size": int(entry.get("original_size") or 0),
                        "mtime_ns": str(entry.get("mtime_ns") or "0"), "modified_at": uploaded_at,
                        "mime": mimetypes.guess_type(str(entry.get("path") or ""))[0] or "application/octet-stream",
                    })
                    target = self.file_parts if kind == "part" else self.file_assets
                    item_id = f"{identifier}:{ref['key']}"
                    target.replace_one({"_id": item_id}, {"_id": item_id, "file_id": identifier, **ref}, upsert=True)
            operations = manifest.get("gallery_operations", [])
            writes = []
            for row in file_rows.values():
                row["uploaded_at"] = uploaded_at
                writes.append(UpdateOne({"_id": row["_id"]}, {"$set": row, "$addToSet": {
                    "manifest_message_ids": int(message_id),
                }}, upsert=True))
            if writes:
                self.files.bulk_write(writes, ordered=False)
            operation_writes = []
            for operation in operations if isinstance(operations, list) else []:
                if not isinstance(operation, dict):
                    continue
                operation_id = str(operation.get("operation_id") or f"{message_id}:{len(operation_writes)}")
                operation_writes.append(UpdateOne({"_id": operation_id}, {"$set": {
                    **operation, "json_message_id": int(message_id), "json_chat_id": str(self.config["json_id"]),
                }}, upsert=True))
            if operation_writes:
                self.operations.bulk_write(operation_writes, ordered=False)
            self.manifests.update_one({"_id": manifest_key}, {"$set": {
                "status": "complete", "payload_count": len(payload_refs), "file_count": len(file_rows),
                "synced_at": __import__("time").time(), "last_error": None,
            }})
            return len(file_rows), len(payload_refs)
        except Exception as error:
            self.manifests.update_one({"_id": manifest_key}, {"$set": {"status": "incomplete", "last_error": str(error)[:1000]}})
            raise

    async def process_message(self, message):
        if not getattr(message, "media", None):
            return 0, 0
        data = await self.client.download_media(message, file=bytes)
        if not isinstance(data, bytes):
            raise RuntimeError(f"Could not download JSON manifest message {message.id}")
        try:
            manifest = json.loads(data.decode("utf-8-sig"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            self.manifests.replace_one({"_id": f"{self.config['json_id']}:{int(message.id)}"}, {
                "_id": f"{self.config['json_id']}:{int(message.id)}", "json_chat_id": str(self.config["json_id"]),
                "json_message_id": int(message.id), "status": "invalid", "last_error": str(error)[:1000],
                "raw_json": data.decode("utf-8", "replace"),
            }, upsert=True)
            return 0, 0
        if not isinstance(manifest, dict) or manifest.get("schema") != "ubuntu-linked-backup-v1":
            return 0, 0
        return await self.process_manifest(message.id, manifest, data, message.date.timestamp())

    async def run(self):
        self.json_peer = await self.client.get_entity(int(self.config["json_id"]))
        self.media_peer = await self.client.get_entity(int(self.config["bin_id"]))
        state = self.state.find_one({"_id": "telegram_mirror"}) or {}
        full_scan = not bool(state.get("initial_scan_complete"))
        min_id = 0 if full_scan else int(state.get("last_json_message_id") or 0)
        scanned = files = blobs = failed = 0
        latest = int(state.get("last_json_message_id") or 0)
        iterator = self.client.iter_messages(self.json_peer, **({} if full_scan else {"min_id": min_id}))
        async for message in iterator:
            latest = max(latest, int(message.id))
            scanned += 1
            name = getattr(getattr(message, "file", None), "name", "") or ""
            if not name.lower().endswith(".json"):
                continue
            key = f"{self.config['json_id']}:{int(message.id)}"
            previous = self.manifests.find_one({"_id": key}, {"status": 1})
            if previous and previous.get("status") == "complete":
                continue
            try:
                count, payload_count = await self.process_message(message)
                files += count
                blobs += payload_count
            except Exception as error:
                failed += 1
                print(f"Mongo sync · manifest {message.id} deferred: {error}", flush=True)
            if scanned % 25 == 0:
                print(f"Mongo sync · scanned {scanned} Telegram messages · {files} files · {blobs} blobs", flush=True)
        if full_scan:
            self.state.update_one({"_id": "telegram_mirror"}, {"$set": {
                "initial_scan_complete": True, "last_json_message_id": latest,
                "last_full_scan_at": __import__("time").time(),
            }}, upsert=True)
        else:
            self.state.update_one({"_id": "telegram_mirror"}, {"$max": {"last_json_message_id": latest}}, upsert=True)
        incomplete = list(self.manifests.find({"status": "incomplete"}, {"_id": 1, "manifest": 1, "uploaded_at": 1}).limit(1000))
        for record in incomplete:
            try:
                manifest = record.get("manifest")
                if not isinstance(manifest, dict):
                    continue
                data = json.dumps(manifest, ensure_ascii=False).encode("utf-8")
                message_id = int(record["_id"].rsplit(":", 1)[-1])
                count, payload_count = await self.process_manifest(message_id, manifest, data, record.get("uploaded_at", 0))
                files += count
                blobs += payload_count
            except Exception as error:
                failed += 1
                print(f"Mongo sync · retry {record.get('_id')}: {error}", flush=True)
        state_now = {"initial_scan_complete": True, "last_json_message_id": latest,
                     "last_sync_at": __import__("time").time(), "last_sync_files": files,
                     "last_sync_blobs": blobs, "incomplete_manifests": failed}
        self.state.update_one({"_id": "telegram_mirror"}, {"$set": state_now}, upsert=True)
        print(f"Mongo sync complete · {scanned} Telegram messages · {files} files · {blobs} binary payloads · {failed} deferred", flush=True)
        return {"messages": scanned, "files": files, "blobs": blobs, "deferred": failed}


async def sync_all(root):
    root = Path(root)
    config = settings(root)
    mongo = MongoClient(config["mongodb_uri"], serverSelectionTimeoutMS=12000, appname="BeanUploaderMongoSync")
    telegram = TelegramClient(str(root / "account"), int(config["api_id"]), str(config["api_hash"]))
    try:
        mongo.admin.command("ping")
        await telegram.connect()
        if not await telegram.is_user_authorized():
            raise RuntimeError("Telegram session is not authorized; re-enter Telegram credentials")
        owner = await telegram.get_me()
        if str(owner.id) != str(config["owner"]):
            raise RuntimeError("Telegram account does not match the uploader's saved account")
        database = mongo[str(config["mongodb_database"])]
        mirror = MongoMirror(root, config, telegram, database)
        return await mirror.run()
    finally:
        await telegram.disconnect()
        mongo.close()
