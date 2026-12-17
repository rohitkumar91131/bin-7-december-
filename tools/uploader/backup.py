"""Folder selection, Telegram transport and resumable Bean Gallery manifests."""
import asyncio
import getpass
import hashlib
import io
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from telethon import TelegramClient, errors, functions, utils

CHUNK = 10 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def choose_folders(root):
    folders = []
    print("Enter one absolute folder path per line. Blank line finishes selection.")
    while True:
        raw = input("Folder: ").strip().strip('"')
        if not raw:
            break
        path = Path(raw).expanduser()
        if not path.is_absolute() or not path.is_dir():
            print("Choose an existing absolute directory.")
            continue
        path = path.resolve()
        if path == root or root in path.parents or path == Path(path.anchor) or path == Path.home():
            print("Select a specific data folder outside the uploader directory.")
            continue
        if str(path) not in folders:
            folders.append(str(path))
    if not folders:
        raise SystemExit("No folders selected.")
    print("Upload files and paths recursively to private Telegram cloud channels Bin and JSON.")
    print("Cloud chats are not end-to-end encrypted. Only choose files you may copy.")
    print(*folders, sep="\n")
    if input("Save selection and upload now? [y/N] ").strip().lower() != "y":
        raise SystemExit("Cancelled.")
    return folders


def files(folders, root):
    def allowed(path):
        return (not path.name.startswith(".") and not path.is_symlink()
                and not getattr(path, "is_junction", lambda: False)()
                and path.resolve() != root and root not in path.resolve().parents)

    for folder in folders:
        if not Path(folder).is_dir() or Path(folder).resolve() != Path(folder):
            print(f"Unavailable or redirected folder: {folder}")
            continue
        for base, dirs, names in os.walk(folder, onerror=print, followlinks=False):
            dirs[:] = sorted(d for d in dirs if allowed(Path(base) / d))
            for name in sorted(names):
                path = Path(base) / name
                if allowed(path) and path.is_file():
                    yield path


async def channel(client, title, saved):
    if saved:
        peer = await client.get_entity(saved)
    else:
        matches = [d.entity async for d in client.iter_dialogs()
                   if d.name.casefold() == title.casefold()]
        if len(matches) > 1:
            raise SystemExit(f"Multiple {title} chats. Rename duplicates before setup.")
        if matches:
            peer = matches[0]
        else:
            result = await client(functions.channels.CreateChannelRequest(
                title=title, about="Private Bean Gallery backup", broadcast=True))
            peer = result.chats[0]
    if (not getattr(peer, "broadcast", False) or not peer.creator
            or peer.username or getattr(peer, "usernames", None)):
        raise SystemExit(f"{title} must be a private broadcast channel you own.")
    info = (await client(functions.channels.GetFullChannelRequest(peer))).full_chat
    if info.participants_count != 1 or info.linked_chat_id:
        raise SystemExit(f"{title} must have only you as a member and no discussion group.")
    return peer


async def send(client, peer, data, name, tag, updating):
    delay = 5
    while True:
        try:
            document = io.BytesIO(data)
            document.name = name
            message = await client.send_file(peer, document, caption=tag, force_document=True)
            return message.id
        except errors.FloodWaitError as error:
            wait = error.seconds + 1
        except (OSError, asyncio.TimeoutError, errors.ServerError):
            wait = delay
            delay = min(60, delay * 2)
        print(f"Telegram unavailable. Retrying in {wait}s.", flush=True)
        await asyncio.sleep(wait)
        if updating():
            return None


async def upload_file(client, db, media, manifests, path, updating):
    stat = path.stat()
    size, stamp = stat.st_size, str(stat.st_mtime_ns)
    if not size:
        return
    key = digest(f"{path.as_posix()}\0{size}\0{stamp}".encode())
    if db.execute("SELECT 1 FROM finished WHERE id=?", (key,)).fetchone():
        return
    count = (size + CHUNK - 1) // CHUNK
    parts = []
    with path.open("rb") as stream:
        for number in range(1, count + 1):
            if updating():
                return
            data = stream.read(CHUNK)
            if len(data) != min(CHUNK, size - (number - 1) * CHUNK):
                raise OSError("File changed during upload")
            checksum = digest(data)
            pid = digest(f"{key}:{number}:{checksum}".encode())
            cached = db.execute("SELECT message FROM chunks WHERE id=?", (pid,)).fetchone()
            if cached:
                mid = cached[0]
            else:
                name = path.name if count == 1 else f"{key[:16]}.part{number:06d}"
                mid = await send(client, media, data, name, pid, updating)
                if mid is None:
                    return
                with db:
                    db.execute("INSERT INTO chunks VALUES (?,?)", (pid, mid))
            print(f"{path.name} {number}/{count} {'resumed' if cached else 'uploaded'}", flush=True)
            parts.append(dict(path=path.as_posix(), original_size=size, mtime_ns=stamp,
                              part_id=pid, part_number=number, total_parts=count, size_bytes=len(data),
                              sha256=checksum, telegram_message_id=mid))
    after = path.stat()
    if after.st_size != size or str(after.st_mtime_ns) != stamp:
        raise OSError("File changed during upload")
    if updating():
        return
    manifest = dict(schema="ubuntu-linked-backup-v1", batch_id=key, parts=parts, assets=[])
    mid = await send(client, manifests, json.dumps(manifest).encode(), f"{key}.json", key, updating)
    if mid is not None:
        with db:
            db.execute("INSERT INTO finished VALUES (?,?)", (key, mid))
        print(f"JSON confirmed: {path.name} (message {mid})", flush=True)


async def upload(root, reselect, updating):
    with closing(sqlite3.connect(root / "progress.sqlite3")) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS chunks(id TEXT PRIMARY KEY, message INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS finished(id TEXT PRIMARY KEY, message INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS settings(id TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)
        config = {k: json.loads(v) for k, v in db.execute("SELECT * FROM settings")}

        def save(**values):
            with db:
                db.executemany("INSERT OR REPLACE INTO settings VALUES (?,?)",
                               [(k, json.dumps(v)) for k, v in values.items()])
            config.update(values)

        if reselect or not config.get("folders"):
            save(folders=choose_folders(root))
        if not config.get("api_id"):
            save(api_id=int(input("Telegram API ID: ")), api_hash=getpass.getpass("API hash: ").strip())
        client = TelegramClient(str(root / "account"), config["api_id"], config["api_hash"])
        try:
            await client.start()
            owner = (await client.get_me()).id
            if config.get("owner", owner) != owner:
                raise SystemExit("Account changed. Use the original Telegram account.")
            media = await channel(client, "Bin", config.get("bin_id"))
            manifests = await channel(client, "JSON", config.get("json_id"))
            save(owner=owner, bin_id=utils.get_peer_id(media), json_id=utils.get_peer_id(manifests))
            for path in files(config["folders"], root):
                await asyncio.sleep(0)
                if updating():
                    break
                try:
                    await upload_file(client, db, media, manifests, path, updating)
                except OSError as error:
                    print(f"Skipped {path}: {error}. Retry on next launch.")
        finally:
            await client.disconnect()
