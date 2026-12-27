"""Folder selection, Telegram transport and resumable Bean Gallery manifests."""
import asyncio
import getpass
import hashlib
import heapq
import io
import json
import os
import shutil
import sqlite3
import stat
import threading
import sys
import time
import subprocess
import re

import previews
from contextlib import closing
from itertools import islice
from pathlib import Path

from telethon import TelegramClient, errors, functions, utils

def report_status(rows, active=()):
    """The launcher supplies a local status sink while the worker owns the lock."""


CHUNK = 10 * 1024 * 1024
STABLE_SECONDS = 30
RESCAN_SECONDS = 60
DOWNLOAD_SUFFIXES = (".crdownload", ".part", ".partial", ".download", ".opdownload",
                     ".tmp", ".temp", ".aria2", ".filepart", ".!ut", ".!qb", ".bc!",
                     ".td", ".td.cfg", ".ytdl", ".crswap")
SIDECARS = (".aria2", ".part", ".crdownload", ".download", ".td.cfg", ".ytdl")
# Common personal media and documents. Source code, dependencies and archives are
# deliberately opt-in so selecting a broad folder does not back up a project tree.
DEFAULT_EXTENSIONS = set("""
jpg jpeg jpe png webp gif bmp tif tiff avif heic heif ico jxl svg
mp4 mov mkv webm avi m4v 3gp mpeg mpg m2ts flv wmv ogv
mp3 m4a aac wav flac ogg opus wma aiff aif alac amr
pdf doc docx odt rtf txt md csv xls xlsx ods ppt pptx odp html htm xhtml epub
""".split())


def temporary(path):
    name = path.name.casefold()
    return name.endswith(DOWNLOAD_SUFFIXES) or ".part-frag" in name


def snapshot(path):
    return stat_key(path.stat())


def stat_key(info):
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def check_source(path, initial):
    if (path.is_symlink() or snapshot(path) != initial
            or any(Path(str(path) + ext).exists() for ext in SIDECARS)):
        raise OSError("Download in progress or source changed")


def file_key(path, size, stamp):
    return digest(f"{path.as_posix()}\0{size}\0{stamp}".encode())


def finished(db, key):
    return db.execute("SELECT 1 FROM finished WHERE id=?", (key,)).fetchone() is not None


def digest(data):
    return hashlib.sha256(data).hexdigest()


# The original mobile script used this channel pair and paths relative to shared storage.
MOBILE_CHANNELS = (-1005959711219, -1005818508537)


class MobileHistory:
    def __init__(self, db, directory, storage):
        self.db = db
        self.storage = storage.resolve()
        current = directory / "backup_continuous.sqlite3"
        old = directory / "backup.sqlite3"
        self.old = old.is_file()
        self.active = storage.is_dir() and (current.is_file() or self.old)
        self.parts = False
        if not self.active:
            return
        if self.old:
            db.execute("ATTACH DATABASE ? AS legacy", (old.resolve().as_uri() + "?mode=ro",))
            self.lookup = "SELECT 1 FROM legacy.files WHERE path=? AND size=? AND mtime_ns=? AND status='done'"
            plan = db.execute("EXPLAIN QUERY PLAN " + self.lookup, ("", 0, 0))
            if any("SCAN " in row[3] for row in plan):
                # Some legacy databases have no path index. Never change the original database.
                print("Indexing legacy upload history for this run…", flush=True)
                db.execute("""CREATE TEMP TABLE old_done(path TEXT, size INTEGER, mtime_ns INTEGER,
                            PRIMARY KEY(path,size,mtime_ns)) WITHOUT ROWID""")
                with db:
                    db.execute("""INSERT OR IGNORE INTO temp.old_done
                                  SELECT path,size,mtime_ns FROM legacy.files WHERE status='done'""")
                self.lookup = "SELECT 1 FROM temp.old_done WHERE path=? AND size=? AND mtime_ns=?"
        db.execute("ATTACH DATABASE ? AS mobile", (str(current),))
        db.execute("""CREATE TABLE IF NOT EXISTS mobile.completed(
            path TEXT NOT NULL, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL,
            PRIMARY KEY(path,size,mtime_ns))""")
        db.execute("SELECT path, size, mtime_ns FROM mobile.completed LIMIT 0")
        self.parts = bool(db.execute(
            "SELECT 1 FROM mobile.sqlite_master WHERE type='table' AND name='parts'").fetchone())
        print(f"Using mobile backup history in {directory}", flush=True)

    def relative(self, path):
        if self.active and path.is_relative_to(self.storage):
            return path.relative_to(self.storage).as_posix()
        return None

    def done(self, path, size, stamp):
        relative = self.relative(path)
        if not relative:
            return False
        args = relative, size, int(stamp)
        if self.db.execute("SELECT 1 FROM mobile.completed WHERE path=? AND size=? AND mtime_ns=?",
                           args).fetchone():
            return True
        return self.old and bool(self.db.execute(self.lookup, args).fetchone())

    def record(self, path, size, stamp):
        relative = self.relative(path)
        if relative:
            self.db.execute("INSERT OR IGNORE INTO mobile.completed(path,size,mtime_ns) VALUES(?,?,?)",
                            (relative, size, int(stamp)))

    def part(self, path, size, stamp, index, total, checksum):
        relative = self.relative(path)
        if not relative or not self.parts:
            return None
        fields = (relative, size, int(stamp), index)
        pid = digest(json.dumps(fields, ensure_ascii=False).encode())[:32]
        row = self.db.execute("""SELECT message_id FROM mobile.parts WHERE part_id=?
            AND path=? AND file_size=? AND mtime_ns=? AND part_index=? AND total_parts=? AND sha256=?""",
            (pid, *fields, total, checksum)).fetchone()
        if row:
            caption = f"BACKUP {relative}\npart {index+1}/{total}\nid {pid}\nsha256 {checksum}"
            return row[0], caption


def storage_roots():
    home = Path.home()
    roots = []
    for base in (home / "storage/shared", Path("/sdcard"), Path("/storage/emulated/0"), home):
        try:
            if base.is_dir() and base.resolve() not in roots:
                roots.append(base.resolve())
        except (OSError, RuntimeError):
            continue
    return roots


def private_folder(path, root):
    mobile = root.parent / "telegram-backup"
    return path == root or root in path.parents or path == mobile or mobile in path.parents


def can_list(path):
    # Android scoped storage can allow stat/access but still deny directory listing.
    try:
        if not os.access(path, os.R_OK | os.X_OK):
            return False
        with os.scandir(path) as entries:
            next(entries, None)
        return True
    except OSError:
        return False


def discover_folders(bases, root):
    folders = {}
    for base in bases:
        try:
            with os.scandir(base) as entries:
                for entry in entries:
                    path = Path(entry.path)
                    try:
                        if (entry.name.startswith(".") or temporary(path)
                                or not entry.is_dir(follow_symlinks=False)
                                or getattr(path, "is_junction", lambda: False)()
                                or not can_list(path)):
                            continue
                        target = path.resolve()
                        if not private_folder(target, root):
                            folders[target] = None
                    except (OSError, RuntimeError):
                        continue
        except PermissionError:
            continue
        except OSError as error:
            print(f"Cannot list {base}: {error}")
    return sorted(folders, key=lambda p: (p.name.casefold(), str(p)))


def folder_numbers(raw, count):
    numbers = []
    for token in raw.replace(",", " ").split():
        start, dash, end = token.partition("-")
        first = int(start)
        last = int(end) if dash else first
        if not 1 <= first <= last <= count:
            raise ValueError
        numbers.extend(range(first - 1, last))
    if not numbers:
        raise ValueError
    return list(dict.fromkeys(numbers))


def choose_folders(root, web=False):
    root = root.resolve()
    bases = storage_roots()
    if web:
        import web_picker
        return web_picker.choose(root, bases, discover_folders,
                                 lambda path: path.is_dir() and can_list(path) and path not in bases
                                 and path != Path(path.anchor) and not private_folder(path, root))
    menus = [discover_folders(bases, root)]
    folders = []
    print("Select by number (1,3,5 or 2-4). Use open 2 to browse, back to return.")
    print("You can also paste an absolute path. Type clear to reset or press Enter to finish.")
    while True:
        options = menus[-1]
        for number, path in enumerate(options, 1):
            print(f"{number}. {path}")
        if options:
            print("all. Select all listed folders including their subfolders")
        else:
            print("No visible folders here. Check storage permissions or enter a path.")
        if folders:
            print("Selected:", *folders, sep="\n  ")
        raw = input("Folders: ").strip().strip('"')
        if not raw:
            break
        if raw.lower() == "clear":
            folders.clear()
            continue
        if raw.lower() == "back":
            if len(menus) > 1:
                menus.pop()
            continue
        try:
            if raw.lower().startswith("open "):
                index, = folder_numbers(raw[5:], len(options))
                menus.append(discover_folders([options[index]], root))
                continue
            manual = Path(raw).expanduser()
            if raw.lower() == "all":
                selected = options
            elif manual.is_absolute():
                selected = [manual.resolve()]
            else:
                selected = [options[i] for i in folder_numbers(raw, len(options))]
            for path in selected:
                if (not path.is_dir() or not can_list(path)
                        or path.resolve() != path or path in bases or path == Path(path.anchor)
                        or private_folder(path, root)):
                    raise ValueError
        except (ValueError, OSError, RuntimeError):
            print("Choose valid numbers or an accessible absolute folder path.")
            continue
        for path in selected:
            if path not in folders and not any(parent in folders for parent in path.parents):
                folders = [old for old in folders if path not in old.parents]
                folders.append(path)
    if not folders:
        raise SystemExit("No folders selected.")
    print("Upload files and paths recursively to private Telegram cloud channels Bin and JSON.")
    print("Cloud chats are not end-to-end encrypted. Only choose files you may copy.")
    print(*folders, sep="\n")
    if input("Save selection and upload now? [y/N] ").strip().lower() != "y":
        raise SystemExit("Cancelled.")
    return [str(path) for path in folders]


def configure_web_folders(root):
    """Save the selection and show a local scan before releasing the picker lock."""
    root = root.resolve()
    bases = storage_roots()
    with closing(sqlite3.connect(root / "progress.sqlite3")) as db:
        db.execute("CREATE TABLE IF NOT EXISTS settings(id TEXT PRIMARY KEY, value TEXT NOT NULL)")
        values = dict(db.execute("SELECT id, value FROM settings WHERE id IN ('folders','excluded_folders')"))
    initial = json.loads(values.get("folders", "[]"))
    initial_excluded = json.loads(values.get("excluded_folders", "[]"))
    def persist(selection):
        with closing(sqlite3.connect(root / "progress.sqlite3")) as db, db:
            db.executemany("INSERT OR REPLACE INTO settings VALUES (?,?)", [
                ("folders", json.dumps(selection["folders"])),
                ("excluded_folders", json.dumps(selection["excluded"])),
                ("denied_paths", "[]"),
            ])

    import web_picker
    web_picker.choose(
        root, bases, discover_folders,
        lambda path: path.is_dir() and can_list(path) and path not in bases
        and path != Path(path.anchor) and not private_folder(path, root),
        initial=initial, initial_excluded=initial_excluded, persist=persist,
    )
    preview_saved_folders(root)


def preview_saved_folders(root):
    with closing(sqlite3.connect(root / "progress.sqlite3", uri=True)) as db:
        config = {k: json.loads(v) for k, v in db.execute(
            "SELECT id, value FROM settings WHERE id IN ('folders','excluded_folders','all_files')")}
        folders = config["folders"]
        excluded = config.get("excluded_folders", [])
        print(f"Saved folders ({len(folders)}):", *folders, sep="\n  ", flush=True)
        if excluded:
            print("Excluded subfolders:", *excluded, sep="\n  ", flush=True)
        print("Scanning saved folders for pending uploads…", flush=True)
        db.execute("CREATE TABLE IF NOT EXISTS finished(id TEXT PRIMARY KEY, message INTEGER NOT NULL)")
        history = MobileHistory(db, root.parent / "telegram-backup/data", Path("/storage/emulated/0"))
        denied = set()
        asyncio.run(scan_pending(db, folders, root, history, denied, lambda: False,
                                 all_files=config.get("all_files", False), excluded=excluded, preview=True))
        if denied:
            print(f"Skipped {len(denied)} inaccessible paths.", flush=True)
        print("The uploader service will recheck files when it starts.", flush=True)


def scan_entries(folders, root, denied, status, cancelled, all_files=False, excluded=()):
    """Read each directory once, reusing the stat result for every regular file."""
    included = {Path(name) for name in folders}
    excluded = {Path(name) for name in excluded}

    def selected(path):
        matches = [(len(root.parts), True) for root in included if path == root or root in path.parents]
        matches.extend((len(root.parts), False) for root in excluded if path == root or root in path.parents)
        return max(matches, default=(0, False))[1]

    stack = [Path(name) for name in reversed(folders)]
    seen = set()
    while stack and not cancelled.is_set():
        directory = stack.pop()
        status["folder"] = directory
        if (directory in seen or str(directory) in denied
                or any(str(p) in denied for p in directory.parents)):
            continue
        seen.add(directory)
        try:
            if directory.resolve() != directory or private_folder(directory, root):
                continue
            with os.scandir(directory) as entries:
                for entry in entries:
                    if cancelled.is_set():
                        return
                    if entry.name.startswith(".") or entry.path in denied:
                        continue
                    path = Path(entry.path)
                    if entry.name.lower().endswith(SIDECARS):
                        status.setdefault("downloads", set()).add(path.with_suffix(""))
                        continue
                    try:
                        if temporary(path) or entry.is_symlink():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            if (not getattr(path, "is_junction", lambda: False)()
                                    and (selected(path) or any(path in root.parents for root in included))):
                                stack.append(path)
                            continue
                        if not entry.is_file(follow_symlinks=False):
                            continue
                        if not selected(path):
                            continue
                        if not all_files and path.suffix.lower().lstrip(".") not in DEFAULT_EXTENSIONS:
                            continue
                        info = entry.stat(follow_symlinks=False)
                        if stat.S_ISREG(info.st_mode) and os.access(path, os.R_OK):
                            yield path, stat_key(info)
                    except PermissionError:
                        denied.add(str(path))
                    except OSError as error:
                        print(error)
        except PermissionError:
            denied.add(str(directory))
        except OSError as error:
            print(error)


def files(folders, root, denied=None, all_files=False, excluded=()):
    entries = scan_entries(folders, root, denied if denied is not None else set(), {}, threading.Event(), all_files, excluded)
    for path, _ in entries:
        yield path


async def scan_pending(db, folders, root, history, denied, updating, *, known=None, all_files=False, excluded=(), preview=False):
    pending = {}
    checked = backed_up = pending_bytes = 0
    status = {"folder": "Starting…", "downloads": set()}
    started = time.monotonic()
    cancelled = threading.Event()
    entries = scan_entries(folders, root, denied, status, cancelled, all_files, excluded)

    def report(label):
        elapsed = int(time.monotonic() - started)
        rows = [f"{label} {elapsed}s | Checked {checked} | Already backed up {backed_up} | "
                f"Pending {len(pending)} ({amount(pending_bytes)})"]
        if label == "Scanning":
            rows.append(f"Folder: {status['folder']}")
        report_status(rows)
        print("\n".join(rows), flush=True)

    async def heartbeat():
        while True:
            await asyncio.sleep(2)
            report("Scanning")

    def batch():
        group = []
        deadline = time.monotonic() + 0.5
        for entry in islice(entries, 256):
            group.append(entry)
            if time.monotonic() >= deadline:
                break
        return group

    # The picker has no concurrent transfers and can scan directly on its main thread.
    monitor = asyncio.create_task(heartbeat()) if known is None and not preview else None
    next_report = started + 2
    try:
        while not updating():
            group = batch() if preview else await asyncio.to_thread(batch)
            if preview and time.monotonic() >= next_report:
                report("Scanning")
                next_report = time.monotonic() + 2
            if not group:
                break
            # Share a short read transaction instead of opening one per query on Android.
            with db:
                db.execute("BEGIN")
                for path, initial in group:
                    checked += 1
                    size, stamp = initial[2:4]
                    if not size or (known is not None and known.get(path) == initial):
                        continue
                    if history.done(path, size, stamp) or finished(db, file_key(path, size, stamp)):
                        backed_up += 1
                        continue
                    pending[path] = initial
                    pending_bytes += size
        # The companion file can appear before or after the original in a directory.
        for path in status["downloads"]:
            initial = pending.pop(path, None)
            if initial:
                pending_bytes -= initial[2]
        if known is None:
            report("Scan stopped" if updating() else "Scan complete")
        return pending
    finally:
        cancelled.set()
        if monitor:
            monitor.cancel()
            await asyncio.gather(monitor, return_exceptions=True)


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


TASK_POLL_SECONDS = 45
YOUTUBE_HOSTS = ("youtube.com", "youtu.be", "m.youtube.com", "music.youtube.com")
INSTAGRAM_HOSTS = ("instagram.com", "instagr.am", "m.instagram.com")
VIDEO_METADATA_SUFFIXES = (".json", ".description", ".ytdl", ".txt", ".vtt", ".srt", ".webp.part")
ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
YTDLP_PROGRESS_RE = re.compile(
    r"\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+~?\s*([^\s]+))?(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?"
)
YTDLP_DEST_RE = re.compile(r"\[download\]\s+Destination:\s+(.+)")
YTDLP_MERGER_RE = re.compile(r"\[Merger\]\s+Merging formats into\s+\"(.+)\"")


def enriched_env():
    """Ensure systemd user services can find ~/.local/bin tools, JS runtimes, and the Ubuntu desktop D-Bus session."""
    env = os.environ.copy()
    home = Path.home()
    extra_bins = [
        str(home / ".local/bin"),
        str(home / ".deno/bin"),
        str(home / ".bun/bin"),
    ]
    nvm_versions = home / ".nvm/versions/node"
    if nvm_versions.is_dir():
        for node_dir in sorted(nvm_versions.iterdir(), reverse=True):
            bin_dir = node_dir / "bin"
            if bin_dir.is_dir():
                extra_bins.append(str(bin_dir))
                break
    extra_bins.extend([
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
        "/snap/bin",
    ])
    current = [p for p in env.get("PATH", "").split(os.pathsep) if p]
    merged = []
    for entry in extra_bins + current:
        if entry and entry not in merged:
            merged.append(entry)
    env["PATH"] = os.pathsep.join(merged)
    if sys.platform.startswith("linux") and not env.get("TERMUX_VERSION"):
        if not env.get("DBUS_SESSION_BUS_ADDRESS"):
            bus = Path(f"/run/user/{os.getuid()}/bus")
            if bus.exists():
                env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={bus}"
    return env


def find_cli(name, env=None):
    env = env or enriched_env()
    found = shutil.which(name, path=env.get("PATH"))
    if found:
        return found
    home = Path.home()
    candidates = [
        home / ".local/bin" / name,
        home / ".local/share/pipx/venvs" / name / "bin" / name,
        Path("/usr/local/bin") / name,
        Path("/usr/bin") / name,
        Path("/snap/bin") / name,
    ]
    for candidate in candidates:
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def detect_cookie_browsers():
    home = Path.home()
    checks = (
        ("chrome", (home / ".config/google-chrome",)),
        ("chromium", (home / ".config/chromium", home / "snap/chromium/common/chromium")),
        ("brave", (home / ".config/BraveSoftware/Brave-Browser",)),
        ("firefox", (home / ".mozilla/firefox", home / "snap/firefox/common/.mozilla/firefox")),
        ("edge", (home / ".config/microsoft-edge",)),
    )
    found = [name for name, dirs in checks if any(path.is_dir() for path in dirs)]
    return found or ["chrome", "firefox"]


def validate_video_request(item):
    if not isinstance(item, dict) or item.get("schema") != "bean-video-download-v1":
        return False
    url = str(item.get("url") or "").strip()
    if not url:
        return False
    parsed_url = __import__("urllib.parse", fromlist=["urlparse"]).urlparse(url)
    host = (parsed_url.hostname or "").lower().removeprefix("www.")
    if parsed_url.scheme not in ("http", "https"):
        return False
    platform = item.get("platform")
    return ((platform == "instagram" and host in INSTAGRAM_HOSTS)
            or (platform == "youtube" and host in YOUTUBE_HOSTS))


def parse_downloader_line(raw_line):
    line = ANSI_ESCAPE_RE.sub("", str(raw_line or "")).strip()
    if not line:
        return None
    match = YTDLP_PROGRESS_RE.search(line)
    if match:
        pct = max(0, min(100, int(round(float(match.group(1))))))
        details = [f"{pct}%"]
        if match.group(2):
            details.append(f"of {match.group(2)}")
        if match.group(3) and match.group(3).lower() != "unknown":
            details.append(f"at {match.group(3)}")
        if match.group(4) and match.group(4).lower() != "unknown":
            details.append(f"ETA {match.group(4)}")
        return ("progress", pct, " · ".join(details))
    dest = YTDLP_DEST_RE.search(line)
    if dest:
        return ("file", None, Path(dest.group(1).strip()).name)
    merger = YTDLP_MERGER_RE.search(line)
    if merger:
        return ("merge", 95, Path(merger.group(1).strip()).name)
    if line.startswith(("[Merger]", "[ExtractAudio]", "[Fixup")):
        return ("merge", 95, "Merging video & audio…")
    if line.startswith("# "):
        candidate = line[2:].strip()
        if "/" in candidate:
            return ("file", None, Path(candidate).name)
    return None


def collect_downloaded_media(target):
    files = []
    if not target.exists():
        return files
    for path in sorted(target.rglob("*")):
        if not path.is_file() or path.is_symlink():
            continue
        name_cf = path.name.casefold()
        if path.name.startswith(".") or temporary(path):
            continue
        if name_cf.endswith(VIDEO_METADATA_SUFFIXES):
            continue
        try:
            if path.stat().st_size > 0:
                files.append(path)
        except OSError:
            continue
    return files


def clear_directory_contents(target):
    if not target.exists():
        return
    for entry in list(target.iterdir()):
        try:
            if entry.is_dir() and not entry.is_symlink():
                shutil.rmtree(entry, ignore_errors=True)
            else:
                entry.unlink(missing_ok=True)
        except OSError:
            pass


def build_download_attempts(platform, url, target, *, yt_dlp=None, gallery_dl=None, browsers=None, cookies_file=None):
    """Build ordered primary + fallback commands for YouTube and Instagram."""
    browsers = list(browsers if browsers is not None else detect_cookie_browsers())
    cookie_path = str(cookies_file) if cookies_file and Path(cookies_file).is_file() else None
    attempts = []
    output_tpl = "%(title).120B [%(id)s].%(ext)s"

    def ytdlp_cmd(fmt, browser=None, cookies=None, extra_args=()):
        cmd = [yt_dlp, "--no-playlist", "--newline", "--progress", "--no-color"]
        if cookies:
            cmd.extend(["--cookies", cookies])
        elif browser:
            cmd.extend(["--cookies-from-browser", browser])
        if extra_args:
            cmd.extend(extra_args)
        if "+" in fmt:
            cmd.extend(["--merge-output-format", "mp4"])
        cmd.extend(["-f", fmt, "-P", str(target), "-o", output_tpl, url])
        return cmd

    def gallery_cmd(browser=None, cookies=None):
        cmd = [gallery_dl]
        if cookies:
            cmd.extend(["--cookies", cookies])
        elif browser:
            cmd.extend(["--cookies-from-browser", browser])
        cmd.extend(["-D", str(target), url])
        return cmd

    if platform == "youtube":
        if yt_dlp:
            attempts.append(("yt-dlp", ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b"), "yt-dlp"))
            if cookie_path:
                attempts.append((
                    "yt-dlp",
                    ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b", cookies=cookie_path),
                    "yt-dlp (cookies.txt)",
                ))
            for browser in browsers[:2]:
                attempts.append((
                    "yt-dlp",
                    ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b", browser=browser),
                    f"yt-dlp ({browser} cookies)",
                ))
            attempts.append((
                "yt-dlp",
                ytdlp_cmd(
                    "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
                    extra_args=("--extractor-args", "youtube:player_client=android_vr,ios,web"),
                ),
                "yt-dlp (mobile client)",
            ))
            attempts.append(("yt-dlp", ytdlp_cmd("b[ext=mp4]/b"), "yt-dlp single-stream"))
            if browsers:
                attempts.append((
                    "yt-dlp",
                    ytdlp_cmd("b[ext=mp4]/b", browser=browsers[0]),
                    f"yt-dlp single-stream ({browsers[0]} cookies)",
                ))
        return attempts

    # Instagram: Chrome/browser cookies first (Instagram blocks most anonymous requests), with yt-dlp <-> gallery-dl fallback.
    lowered = url.lower()
    is_reel = any(seg in lowered for seg in ("/reel/", "/reels/", "/tv/"))
    if is_reel:
        if yt_dlp:
            if cookie_path:
                attempts.append(("yt-dlp", ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b", cookies=cookie_path), "yt-dlp (cookies.txt)"))
            for browser in browsers[:2]:
                attempts.append(("yt-dlp", ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b", browser=browser), f"yt-dlp ({browser} cookies)"))
            attempts.append(("yt-dlp", ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b"), "yt-dlp"))
        if gallery_dl:
            if cookie_path:
                attempts.append(("gallery-dl", gallery_cmd(cookies=cookie_path), "gallery-dl (cookies.txt)"))
            for browser in browsers[:2]:
                attempts.append(("gallery-dl", gallery_cmd(browser=browser), f"gallery-dl ({browser} cookies)"))
            attempts.append(("gallery-dl", gallery_cmd(), "gallery-dl"))
    else:
        if gallery_dl:
            if cookie_path:
                attempts.append(("gallery-dl", gallery_cmd(cookies=cookie_path), "gallery-dl (cookies.txt)"))
            for browser in browsers[:2]:
                attempts.append(("gallery-dl", gallery_cmd(browser=browser), f"gallery-dl ({browser} cookies)"))
            attempts.append(("gallery-dl", gallery_cmd(), "gallery-dl"))
        if yt_dlp:
            if cookie_path:
                attempts.append(("yt-dlp", ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b", cookies=cookie_path), "yt-dlp (cookies.txt)"))
            for browser in browsers[:2]:
                attempts.append(("yt-dlp", ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b", browser=browser), f"yt-dlp ({browser} cookies)"))
            attempts.append(("yt-dlp", ytdlp_cmd("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b"), "yt-dlp"))
    return attempts


class DesktopNotifier:
    """Ubuntu / Freedesktop desktop notifications with true in-place replacement."""

    def __init__(self, env=None, min_interval=1.0):
        self.env = env or enriched_env()
        self.min_interval = min_interval
        self.notify_send = None
        self.gdbus = None
        self.enabled = False
        self._notify_send_replace = True
        self._last_sent = {}
        self._replace_ids = {}
        if sys.platform.startswith("linux") and not self.env.get("TERMUX_VERSION"):
            if self.env.get("DBUS_SESSION_BUS_ADDRESS"):
                self.notify_send = find_cli("notify-send", self.env)
                self.gdbus = find_cli("gdbus", self.env)
                self.enabled = bool(self.notify_send or self.gdbus)

    def _should_send(self, tag, progress, force):
        if force:
            return True
        now = time.monotonic()
        prev_time, prev_pct = self._last_sent.get(tag, (0.0, None))
        if now - prev_time >= self.min_interval:
            return True
        if (progress is not None and prev_pct is not None
                and abs(int(progress) - int(prev_pct)) >= 25
                and now - prev_time >= 0.4):
            return True
        return False

    def _notify_via_gdbus(self, tag, sync_key, title, body, clamped, icon):
        if not self.gdbus:
            return False
        replace_id = int(self._replace_ids.get(tag, 0))
        hints = [f"'x-canonical-private-synchronous': <'{sync_key}'>"]
        if clamped is not None:
            hints.append(f"'value': <int32 {clamped}>")
        cmd = [
            self.gdbus, "call", "--session",
            "--dest", "org.freedesktop.Notifications",
            "--object-path", "/org/freedesktop/Notifications",
            "--method", "org.freedesktop.Notifications.Notify",
            "Mr. bean", str(replace_id), icon, str(title), str(body),
            "[]", "{" + ", ".join(hints) + "}", "5000",
        ]
        res = subprocess.run(cmd, env=self.env, capture_output=True, text=True, timeout=3, check=False)
        id_match = re.search(r"uint32\s+(\d+)", res.stdout or "")
        if id_match:
            self._replace_ids[tag] = int(id_match.group(1))
        return res.returncode == 0

    def notify(self, tag, title, body="", *, progress=None, icon="folder-download", urgency="normal", force=False):
        if not self.enabled or not self._should_send(tag, progress, force):
            return False
        clamped = None if progress is None else max(0, min(100, int(progress)))
        self._last_sent[tag] = (time.monotonic(), clamped)
        sync_key = f"bean-video-{tag}"
        try:
            if self.notify_send and self._notify_send_replace:
                replace_id = int(self._replace_ids.get(tag, 0))
                cmd = [
                    self.notify_send,
                    "-a", "Mr. bean",
                    "-i", icon,
                    "-u", urgency,
                    "-p",
                    "-h", f"string:x-canonical-private-synchronous:{sync_key}",
                ]
                if replace_id > 0:
                    cmd.extend(["-r", str(replace_id)])
                if clamped is not None:
                    cmd.extend(["-h", f"int:value:{clamped}"])
                cmd.extend([str(title), str(body)])
                res = subprocess.run(cmd, env=self.env, capture_output=True, text=True, timeout=3, check=False)
                if res.returncode == 0:
                    printed = (res.stdout or "").strip().splitlines()
                    if printed and printed[-1].strip().isdigit():
                        self._replace_ids[tag] = int(printed[-1].strip())
                    return True
                # Older notify-send (<0.8) does not support -p/-r; fall back to gdbus for true replacement.
                self._notify_send_replace = False
            if self._notify_via_gdbus(tag, sync_key, title, body, clamped, icon):
                return True
            if self.notify_send:
                cmd = [
                    self.notify_send,
                    "-a", "Mr. bean",
                    "-i", icon,
                    "-u", urgency,
                    "-h", f"string:x-canonical-private-synchronous:{sync_key}",
                ]
                if clamped is not None:
                    cmd.extend(["-h", f"int:value:{clamped}"])
                cmd.extend([str(title), str(body)])
                subprocess.run(cmd, env=self.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3, check=False)
                return True
        except Exception:
            return False
        return False


class _QuietDashboard:
    """Minimal dashboard sink for VideoUploadProgress so upload_file logging never fails."""

    def log(self, message):
        print(message, flush=True)

    def render(self, force=False):
        pass


class VideoUploadProgress:
    """UploadProgress-compatible bridge pushing Telegram upload progress into Ubuntu desktop notifications."""

    def __init__(self, notifier, tag, platform_label, file_index, file_count):
        self.notifier = notifier
        self.tag = tag
        self.platform_label = platform_label
        self.file_index = file_index
        self.file_count = file_count
        self.offset = 0
        self.current = 0
        self.size = 0
        self.stage = "Starting"
        self.name = ""
        self.path = ""
        self.dashboard = _QuietDashboard()

    def start(self, path, size):
        self.offset = 0
        self.current = 0
        self.size = max(1, int(size or 1))
        self.path = str(Path(path).absolute())
        self.name = "".join(c for c in Path(path).name if c.isprintable())
        self.stage = "Starting"
        prefix = f"({self.file_index}/{self.file_count}) " if self.file_count > 1 else ""
        self.notifier.notify(
            self.tag,
            f"Uploading {self.platform_label} video · 0%",
            f"{prefix}{self.name}",
            progress=0,
            icon="folder-upload",
            force=True,
        )

    def display(self, stage, current, force=False):
        self.stage = stage
        self.current = current
        pct = max(0, min(100, int(round(100 * max(0, int(current)) / self.size))))
        prefix = f"({self.file_index}/{self.file_count}) " if self.file_count > 1 else ""
        self.notifier.notify(
            self.tag,
            f"Uploading {self.platform_label} video · {pct}%",
            f"{prefix}{self.name} · {stage}",
            progress=pct,
            icon="folder-upload",
            force=force,
        )

    def callback(self, stage, length):
        base = self.offset

        def update(sent, total):
            self.display(stage, base + min(length, max(0, sent)), force=sent == 0)

        return update

    def finish(self, success):
        self.stage = "Idle"


async def run_downloader_with_progress(command, env, updating, on_event=None, timeout=3600):
    proc = await asyncio.create_subprocess_exec(
        *command,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
        env=env,
    )
    tail_lines = []
    started = time.monotonic()
    try:
        while True:
            if updating():
                proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=5)
                except asyncio.TimeoutError:
                    proc.kill()
                raise RuntimeError("Stopped for uploader update.")
            remaining = timeout - (time.monotonic() - started)
            if remaining <= 0:
                proc.kill()
                await proc.wait()
                raise RuntimeError("Downloader timed out.")
            try:
                raw = await asyncio.wait_for(proc.stdout.readline(), timeout=min(1.0, remaining))
            except asyncio.TimeoutError:
                if proc.returncode is not None:
                    break
                continue
            if not raw:
                break
            text = raw.decode("utf-8", errors="replace").strip()
            if text:
                tail_lines.append(text)
                if len(tail_lines) > 40:
                    tail_lines.pop(0)
                parsed = parse_downloader_line(text)
                if parsed and on_event:
                    on_event(parsed)
        returncode = await proc.wait()
    except BaseException:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
        raise
    return returncode, "\n".join(tail_lines)


VIDEO_TOOLS_WEEKLY_UPGRADE_SECONDS = 7 * 24 * 60 * 60
VIDEO_TOOLS_RETRY_UPGRADE_SECONDS = 6 * 60 * 60


async def run_maintenance_command(command, env, timeout=240):
    try:
        proc = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            env=env,
        )
        try:
            stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
            return proc.returncode, (stdout or b"").decode("utf-8", errors="replace")
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            return 124, "timed out"
    except OSError as error:
        return 127, str(error)


async def ensure_video_tools_ready(root, env, *, force_upgrade=False, notifier=None, tag="tools"):
    """Self-healing Ubuntu video toolchain: auto-installs, injects Chrome cookie decryption, and upgrades yt-dlp/gallery-dl."""
    state_path = root / "video-tools-state.json"
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
        if not isinstance(state, dict):
            state = {}
    except (OSError, ValueError):
        state = {}

    now = time.time()
    pipx = find_cli("pipx", env)
    yt_dlp = find_cli("yt-dlp", env)
    gallery_dl = find_cli("gallery-dl", env)
    upgraded_at = float(state.get("upgraded_at") or 0)
    crypto_injected = bool(state.get("crypto_injected"))

    changed = False
    dirty = False

    # 1. Auto-install missing yt-dlp / gallery-dl via pipx when available.
    if pipx:
        for pkg, existing in (("yt-dlp", yt_dlp), ("gallery-dl", gallery_dl)):
            if not existing:
                if notifier:
                    notifier.notify(tag, f"Installing {pkg}…", "Setting up video downloader automatically", progress=10, force=True)
                rc, _out = await run_maintenance_command([pipx, "install", pkg], env)
                if rc == 0:
                    changed = True
                    dirty = True
        yt_dlp = find_cli("yt-dlp", env)
        gallery_dl = find_cli("gallery-dl", env)

    # 2. One-time Chrome cookie decryption injection (secretstorage + pycryptodomex) into pipx venvs.
    if pipx and not crypto_injected and (yt_dlp or gallery_dl):
        if notifier:
            notifier.notify(tag, "Enabling Chrome cookies…", "Configuring secretstorage for yt-dlp / gallery-dl", progress=25, force=True)
        injected_any = False
        for pkg, existing in (("yt-dlp", yt_dlp), ("gallery-dl", gallery_dl)):
            if existing:
                rc, _out = await run_maintenance_command([pipx, "inject", pkg, "secretstorage", "pycryptodomex"], env)
                if rc == 0:
                    injected_any = True
        state["crypto_injected"] = True
        dirty = True
        if injected_any:
            changed = True

    # 3. Auto-upgrade yt-dlp & gallery-dl on first run, weekly, or when a download fails (6h cooldown).
    should_upgrade = False
    if force_upgrade and (now - upgraded_at >= VIDEO_TOOLS_RETRY_UPGRADE_SECONDS):
        should_upgrade = True
    elif upgraded_at == 0 and (yt_dlp or gallery_dl):
        should_upgrade = True
    elif upgraded_at > 0 and (now - upgraded_at >= VIDEO_TOOLS_WEEKLY_UPGRADE_SECONDS) and (yt_dlp or gallery_dl):
        should_upgrade = True

    if should_upgrade:
        if notifier:
            notifier.notify(tag, "Updating YouTube & Instagram tools…", "Upgrading yt-dlp and gallery-dl automatically", progress=40, force=True)
        if pipx:
            for pkg, existing in (("yt-dlp", yt_dlp), ("gallery-dl", gallery_dl)):
                if existing:
                    rc, _out = await run_maintenance_command([pipx, "upgrade", pkg], env)
                    if rc == 0:
                        changed = True
        elif yt_dlp:
            rc, _out = await run_maintenance_command([yt_dlp, "-U"], env)
            if rc == 0:
                changed = True
        state["upgraded_at"] = now
        dirty = True

    if dirty:
        temp = state_path.with_suffix(".json.tmp")
        temp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(temp, state_path)
    return changed


def save_task_queues(root, queues):
    for name, rows in queues.items():
        path = root / (name + ".json")
        temp = path.with_suffix(".json.tmp")
        temp.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(temp, path)


async def process_video_tasks(client, task_peer, media, manifests, db, root, updating, *, force=False, notifier=None):
    poll_marker = root / "task-poll.json"
    queue_dir = root / "video-downloads"
    queue_dir.mkdir(mode=0o700, exist_ok=True)
    queues = {}
    for name in ("pending", "in_progress", "completed"):
        try:
            value = json.loads((root / (name + ".json")).read_text(encoding="utf-8"))
            queues[name] = value if isinstance(value, list) else []
        except (OSError, ValueError):
            queues[name] = []
    for item in queues["in_progress"]:
        if isinstance(item, dict):
            item["status"] = "pending"
            item.pop("started_at", None)
            queues["pending"].append(item)
    queues["in_progress"] = []

    try:
        last_poll = float(json.loads(poll_marker.read_text(encoding="utf-8")).get("checked_at", 0))
    except (OSError, ValueError, TypeError, AttributeError):
        last_poll = 0
    should_poll = force or (time.time() - last_poll >= TASK_POLL_SECONDS)
    if not should_poll and not queues["pending"]:
        return

    env = enriched_env()
    notifier = notifier or DesktopNotifier(env)
    known = {str(item.get("id")) for rows in queues.values() for item in rows if isinstance(item, dict)}
    incoming = []
    if should_poll:
        async for message in client.iter_messages(task_peer, limit=500, reverse=True):
            try:
                item = json.loads(message.message or "")
                request_id = str(item.get("id") or message.id)
                if not re.fullmatch(r"[a-zA-Z0-9-]{1,80}", request_id):
                    continue
                if validate_video_request(item) and item.get("status") != "completed" and request_id not in known:
                    item.update(id=request_id, telegram_message_id=message.id, status="pending")
                    incoming.append(item)
                    known.add(request_id)
            except (ValueError, AttributeError, TypeError):
                continue
        poll_marker.write_text(json.dumps({"checked_at": time.time()}) + "\n", encoding="utf-8")

    queues["pending"].extend(incoming)
    save_task_queues(root, queues)

    async def publish(item):
        message_id = item.get("telegram_message_id")
        if message_id:
            try:
                await client.edit_message(task_peer, int(message_id), json.dumps(item, ensure_ascii=False))
            except Exception as error:
                print(f"Could not update TASK status for {item.get('id')}: {error}", flush=True)

    for item in incoming:
        platform_label = "Instagram" if item.get("platform") == "instagram" else "YouTube"
        notifier.notify(
            item["id"],
            f"New {platform_label} video came in to download",
            item.get("url", ""),
            progress=0,
            icon="folder-download",
            force=True,
        )
        await publish(item)

    if queues["pending"] and not updating():
        await ensure_video_tools_ready(root, env, force_upgrade=False, notifier=notifier)

    while queues["pending"] and not updating():
        item = queues["pending"].pop(0)
        platform = item.get("platform", "youtube")
        platform_label = "Instagram" if platform == "instagram" else "YouTube"
        tag = item["id"]
        item["status"] = "in_progress"
        item["started_at"] = time.time()
        queues["in_progress"].append(item)
        save_task_queues(root, queues)
        await publish(item)

        target = queue_dir / tag
        target.mkdir(mode=0o700, exist_ok=True)
        clear_directory_contents(target)

        yt_dlp = find_cli("yt-dlp", env)
        gallery_dl = find_cli("gallery-dl", env)
        attempts = build_download_attempts(
            platform, item["url"], target,
            yt_dlp=yt_dlp, gallery_dl=gallery_dl, cookies_file=root / "cookies.txt",
        )
        if not attempts:
            hint = ("Install yt-dlp (and optional gallery-dl) on Ubuntu: "
                    "pipx install yt-dlp && sudo apt install ffmpeg")
            item["status"] = "failed"
            item["error"] = f"Downloader CLI not found. {hint}"
            item["completed_at"] = time.time()
            notifier.notify(tag, f"{platform_label} download failed", item["error"], icon="dialog-error", force=True)
            queues["in_progress"] = [row for row in queues["in_progress"] if row.get("id") != tag]
            queues["completed"].append(item)
            queues["completed"] = queues["completed"][-1000:]
            save_task_queues(root, queues)
            await publish(item)
            continue

        notifier.notify(
            tag,
            f"Downloading {platform_label} video · 0%",
            item["url"],
            progress=0,
            icon="folder-download",
            force=True,
        )
        try:
            current_name = item["url"]
            last_error = "Downloader failed."
            files = []

            def handle_event(event):
                nonlocal current_name
                kind, pct, detail = event
                if kind == "file" and detail:
                    current_name = detail
                elif kind == "progress" and pct is not None:
                    notifier.notify(
                        tag,
                        f"Downloading {platform_label} video · {pct}%",
                        f"{detail}\n{current_name}",
                        progress=pct,
                        icon="folder-download",
                    )
                elif kind == "merge":
                    if detail and detail != "Merging video & audio…":
                        current_name = detail
                    notifier.notify(
                        tag,
                        f"Processing {platform_label} video · {pct or 95}%",
                        current_name,
                        progress=pct or 95,
                        icon="folder-download",
                        force=True,
                    )

            async def run_all_attempts(plan):
                nonlocal last_error, files
                for attempt_idx, (_tool, command, desc) in enumerate(plan):
                    if attempt_idx > 0:
                        clear_directory_contents(target)
                        notifier.notify(
                            tag,
                            f"Retrying {platform_label} download…",
                            f"Using {desc}",
                            progress=0,
                            icon="folder-download",
                            force=True,
                        )
                    returncode, output = await run_downloader_with_progress(command, env, updating, on_event=handle_event)
                    if returncode == 0:
                        files = collect_downloaded_media(target)
                        if files:
                            return True
                        last_error = f"{desc} completed without producing a media file."
                    else:
                        last_error = f"{desc}: {(output or 'Downloader failed').strip()[-800:]}"
                return False

            ok = await run_all_attempts(attempts)
            if not ok and not updating():
                upgraded = await ensure_video_tools_ready(root, env, force_upgrade=True, notifier=notifier, tag=tag)
                if upgraded:
                    clear_directory_contents(target)
                    yt_dlp = find_cli("yt-dlp", env)
                    gallery_dl = find_cli("gallery-dl", env)
                    retry_attempts = build_download_attempts(
                        platform, item["url"], target,
                        yt_dlp=yt_dlp, gallery_dl=gallery_dl, cookies_file=root / "cookies.txt",
                    )
                    if retry_attempts:
                        ok = await run_all_attempts(retry_attempts)

            if not ok or not files:
                raise RuntimeError(last_error)

            for idx, path in enumerate(files, start=1):
                upload_progress = VideoUploadProgress(notifier, tag, platform_label, idx, len(files))
                await upload_file(
                    client, db, media, manifests, path, updating,
                    initial=snapshot(path),
                    progress=upload_progress,
                )

            item["status"] = "completed"
            item["files"] = [path.name for path in files]
            item["completed_at"] = time.time()
            summary_name = files[0].name if len(files) == 1 else f"{len(files)} files ({files[0].name}…)"
            notifier.notify(
                tag,
                f"{platform_label} video downloaded & backed up ✓",
                summary_name,
                progress=100,
                icon="emblem-default",
                force=True,
            )
            shutil.rmtree(target, ignore_errors=True)
        except Exception as error:
            item["status"] = "failed"
            item["error"] = str(error)[:1200]
            item["completed_at"] = time.time()
            notifier.notify(
                tag,
                f"{platform_label} video download failed",
                item["error"][:240],
                icon="dialog-error",
                force=True,
            )
        queues["in_progress"] = [row for row in queues["in_progress"] if row.get("id") != tag]
        queues["completed"].append(item)
        queues["completed"] = queues["completed"][-1000:]
        save_task_queues(root, queues)
        await publish(item)


def amount(size):
    for scale, unit in ((10**9, "GB"), (10**6, "MB"), (1000, "KB")):
        if size >= scale:
            return f"{size / scale:.2f} {unit}"
    return f"{size} B"


def totals(files, size, completed, done, deferred):
    percent = 100 * done / size if size else 100
    return [
        f"Files: {completed}/{files} done | {files - completed} left",
        f"Overall: {amount(done)} / {amount(size)} ({percent:.1f}%)",
        f"Remaining: {amount(size - done)} | Deferred: {deferred}",
    ]


class Dashboard:
    """Both workers render through one terminal cursor on the same event loop."""
    def __init__(self):
        self.lanes = []
        self.last = self.live_rows = 0

    def lines(self):
        rows = totals(sum(p.total_files for p in self.lanes),
                      sum(p.total_bytes for p in self.lanes),
                      sum(p.completed for p in self.lanes),
                      sum(p.confirmed + p.current for p in self.lanes),
                      sum(p.deferred for p in self.lanes))
        for lane in self.lanes:
            rows.extend(lane.status())
        return rows

    def log(self, message):
        self.live_rows = 0
        print(message, flush=True)

    def render(self, force=False):
        now = time.monotonic()
        tty = sys.stdout.isatty() and os.name != "nt" and os.getenv("TERM") != "dumb"
        if not force and now - self.last < (0.5 if tty else 5):
            return
        self.last = now
        rows = self.lines()
        current = [f"{lane.label} [{lane.completed}/{lane.total_files}] "
                   + (f"{lane.path} | {lane.stage} | {100 * lane.current / lane.size:.1f}%"
                      if lane.size else lane.stage) for lane in self.lanes]
        report_status(rows, current)
        width, height = shutil.get_terminal_size()
        if tty and width > 1:
            rows = [row[i:i + width - 1] for row in rows for i in range(0, len(row), width - 1)]
        if self.live_rows:
            print(f"\033[{self.live_rows}A\033[J", end="")
        print("\n".join(rows), flush=True)
        self.live_rows = len(rows) if tty and width > 1 and len(rows) < height else 0


class UploadProgress:
    def __init__(self, total_files, total_bytes, label="Upload", dashboard=None):
        self.total_files = total_files
        self.total_bytes = total_bytes
        self.completed = self.confirmed = self.deferred = 0
        self.size = self.offset = self.current = 0
        self.label = label
        self.stage = "Waiting" if total_files else "Idle"
        self.name = ""
        self.dashboard = dashboard or Dashboard()
        self.dashboard.lanes.append(self)

    def lines(self, current=0):
        return totals(self.total_files, self.total_bytes, self.completed,
                      self.confirmed + current, self.deferred)

    def status(self):
        title = f"{self.label} [{self.completed}/{self.total_files}]"
        if not self.size:
            return [f"{title} {self.stage}"]
        return [f"{title} {self.name}",
                f"{self.stage} | {100 * self.current / self.size:.1f}% | {amount(self.current)}/{amount(self.size)}"]

    def start(self, path, size):
        self.size, self.offset = size, 0
        self.path = str(path.absolute())
        self.name = "".join(c for c in path.name if c.isprintable())
        self.display("Starting", 0, force=True)

    def display(self, stage, current, force=False):
        self.stage, self.current = stage, current
        self.dashboard.render(force)

    def callback(self, stage, length):
        base = self.offset

        def update(sent, total):
            self.display(stage, base + min(length, max(0, sent)), force=sent == 0)
        return update

    def finish(self, success):
        if success:
            self.completed += 1
            self.confirmed += self.size
        else:
            self.deferred += 1
        self.size = self.current = 0
        self.stage = "Waiting" if self.completed + self.deferred < self.total_files else "Idle"
        self.dashboard.render(force=True)


async def retry(request, updating, guard, progress=None):
    delay = 5
    while not updating():
        guard()
        try:
            return await request()
        except errors.FloodWaitError as error:
            reason = "Telegram rate limit"
            wait = error.seconds + 1
        except (OSError, asyncio.TimeoutError, errors.ServerError):
            reason = "Network or Telegram error"
            wait = delay
            delay = min(60, delay * 2)
        if not progress:
            print(f"{reason}. Retrying in {wait}s.", flush=True)
            await asyncio.sleep(wait)
            continue
        stage = progress.stage
        for remaining in range(wait, 0, -5):
            minutes, seconds = divmod(remaining, 60)
            progress.display(f"{reason} · auto-retry in {minutes}:{seconds:02d}",
                             progress.offset, force=True)
            await asyncio.sleep(min(5, remaining))
        progress.display(stage, progress.offset, force=True)


async def send(client, peer, data, name, tag, updating, guard, progress=None, stage=""):
    callback = progress.callback(stage, len(data)) if progress and stage else None

    async def request():
        document = io.BytesIO(data)
        document.name = name
        if callback:
            callback(0, len(data))
        message = await client.send_file(peer, document, caption=tag, force_document=True,
                                         progress_callback=callback)
        return message.id

    return await retry(request, updating, guard, progress)


async def verify_parts(client, media, parts, updating, guard, captions, progress):
    missing = []
    for start in range(0, len(parts), 100):
        batch = parts[start:start + 100]
        ids = [part["telegram_message_id"] for part in batch]
        messages = await retry(lambda: client.get_messages(media, ids=ids), updating, guard, progress)
        if messages is None:
            return None
        by_id = {msg.id: msg for msg in messages if msg}
        for part in batch:
            msg = by_id.get(part["telegram_message_id"])
            if (not msg or not msg.document or msg.document.size != part["size_bytes"]
                    or msg.raw_text != captions.get(msg.id, part["part_id"])):
                missing.append(part)
    return missing


async def send_assets(client, media, path, initial, generated, updating, guard, progress=None):
    size, stamp = initial[2], str(initial[3])
    key = file_key(path, size, stamp)
    assets = []
    for kind, extension, payload in generated:
        checksum = digest(payload)
        aid = digest(f"{key}:{kind}:{checksum}".encode())
        message_id = await send(client, media, payload, f"{aid}.{extension}", aid, updating, guard, progress)
        if message_id is None:
            return
        assets.append(dict(path=path.as_posix(), original_size=size, mtime_ns=stamp,
                           asset_id=aid, kind=kind, size_bytes=len(payload), sha256=checksum,
                           telegram_message_id=message_id))
    return assets


async def repair_thumbnail(client, db, media, manifests, path, initial, updating):
    size, stamp = initial[2], str(initial[3])
    key = file_key(path, size, stamp)
    saved = db.execute("SELECT message FROM finished WHERE id=?", (key,)).fetchone()
    if not saved:
        return False

    def guard():
        check_source(path, initial)

    async def lookup(peer, mid):
        messages = await retry(lambda: client.get_messages(peer, ids=[mid]), updating, guard)
        return next((m for m in messages or [] if m and m.id == mid and m.document), None)

    # Only repair a live manifest from this installation, never a moved/deleted record.
    source = await lookup(manifests, saved[0])
    if not source or source.raw_text != key or source.document.size > 8 * 1024 * 1024:
        return False
    previous = db.execute("SELECT asset, notice FROM thumbnail_repairs WHERE id=?", (key,)).fetchone()
    if previous and await lookup(media, previous[0]) and await lookup(manifests, previous[1]):
        return False
    raw = await retry(lambda: client.download_media(source, file=bytes), updating, guard)
    if not raw:
        return False
    record = json.loads(raw)
    if not isinstance(record, dict) or record.get("schema") != "ubuntu-linked-backup-v1" or record.get("batch_id") != key:
        return False
    for asset in record.get("assets", []):
        if asset["kind"].endswith("thumbnail"):
            existing = await lookup(media, asset["telegram_message_id"])
            if existing and existing.document.size == asset["size_bytes"]:
                return False
    parts = sorted(record["parts"], key=lambda part: part["part_number"])
    if not parts or len(parts) != parts[0]["total_parts"]:
        return False
    # Match the actual bytes as well as size and modification time.
    with path.open("rb") as stream:
        for number, part in enumerate(parts, 1):
            n = part["size_bytes"]
            if (updating() or part["path"] != path.as_posix() or part["part_number"] != number
                    or not 0 < n <= CHUNK or digest(stream.read(n)) != part["sha256"]):
                return False
        if stream.read(1):
            return False
    guard()
    generated = await asyncio.to_thread(previews.generate, path)
    stills = [item for item in generated if item[0].endswith("thumbnail")]
    if not stills:
        return False
    assets = await send_assets(client, media, path, initial, stills[:1], updating, guard)
    if not assets:
        return False
    # Do not let a historical sync replace a repaired message with a deleted one.
    assets[0]["asset_id"] = digest(f"{assets[0]['asset_id']}:{assets[0]['telegram_message_id']}".encode())
    # A small, new JSON message is visible to incremental sync on every device.
    notice = dict(schema="ubuntu-linked-backup-v1", batch_id=key, thumbnail_for=source.id,
                  parts=[], assets=assets)
    mid = await send(client, manifests, json.dumps(notice).encode(), f"{key}.thumb.json",
                     key, updating, guard)
    if not mid:
        return False
    with db:
        db.execute("INSERT OR REPLACE INTO thumbnail_repairs VALUES (?,?,?)",
                   (key, assets[0]["telegram_message_id"], mid))
    return True


async def repair_thumbnails(client, db, media, manifests, folders, root, denied, updating, *, batch_size=None, excluded=()):
    db.execute("CREATE TABLE IF NOT EXISTS thumbnail_repairs(id TEXT PRIMARY KEY, asset INTEGER, notice INTEGER)")
    # Directory order can change across restarts. Track file versions, not scan offsets.
    db.execute("CREATE TABLE IF NOT EXISTS thumbnail_checks(id TEXT PRIMARY KEY)")
    resumed = db.execute("SELECT COUNT(*) FROM thumbnail_checks").fetchone()[0]
    checked = repaired = failed = 0
    for path, initial in scan_entries(folders, root, denied, {}, threading.Event(), excluded=excluded):
        if updating():
            return
        key = file_key(path, initial[2], str(initial[3]))
        if not finished(db, key) or db.execute("SELECT 1 FROM thumbnail_checks WHERE id=?", (key,)).fetchone():
            continue
        if batch_size and checked >= batch_size:
            report_status([f"Backup scan finished · {resumed + checked} thumbnail checks saved",
                           "Repair will continue after the next backup scan."])
            return False
        checked += 1
        report_status([f"Checking thumbnails · {resumed + checked - 1} checked · {repaired} repaired this run", path.name])
        try:
            if await repair_thumbnail(client, db, media, manifests, path, initial, updating):
                repaired += 1
                print(f"Thumbnail repaired: {path.name}", flush=True)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, subprocess.SubprocessError, errors.RPCError) as error:
            failed += 1
            print(f"Skipped {path.name}: {error}", flush=True)
        if updating():
            return False
        with db:
            db.execute("INSERT INTO thumbnail_checks VALUES (?)", (key,))
    with db:
        db.execute("DELETE FROM thumbnail_checks")
    print(f"Checked {resumed + checked} backups · repaired {repaired} thumbnails this run · {failed} errors", flush=True)
    return True


async def upload_file(client, db, media, manifests, path, updating, initial=None, history=None, progress=None):
    if temporary(path):
        return
    if initial is None:
        initial = snapshot(path)
        await asyncio.sleep(STABLE_SECONDS)

    def guard():
        check_source(path, initial)

    guard()
    size, stamp = initial[2], str(initial[3])
    key = file_key(path, size, stamp)
    if not size or finished(db, key) or (history and history.done(path, size, stamp)):
        return
    progress = progress or UploadProgress(1, size)
    progress.start(path, size)
    count = (size + CHUNK - 1) // CHUNK
    parts = []
    captions = {}
    with path.open("rb") as stream:
        for number in range(1, count + 1):
            if updating():
                return
            guard()
            data = stream.read(CHUNK)
            if len(data) != min(CHUNK, size - (number - 1) * CHUNK):
                raise OSError("File changed during upload")
            checksum = digest(data)
            pid = digest(f"{key}:{number}:{checksum}".encode())
            cached = db.execute("SELECT message FROM chunks WHERE id=?", (pid,)).fetchone()
            if not cached and history:
                previous = history.part(path, size, stamp, number - 1, count, checksum)
                if previous:
                    cached = (previous[0],)
                    captions[previous[0]] = previous[1]
            if cached:
                mid = cached[0]
            else:
                name = path.name if count == 1 else f"{key[:16]}.part{number:06d}"
                mid = await send(client, media, data, name, pid, updating, guard,
                                 progress, f"Part {number}/{count}")
                if mid is None:
                    return
                with db:
                    db.execute("INSERT INTO chunks VALUES (?,?)", (pid, mid))
            progress.offset += len(data)
            progress.display(f"{'Resumed' if cached else 'Uploaded'} {number}/{count}", progress.offset)
            parts.append(dict(path=path.as_posix(), original_size=size, mtime_ns=stamp,
                              part_id=pid, part_number=number, total_parts=count, size_bytes=len(data),
                              sha256=checksum, telegram_message_id=mid))
        # Recheck Telegram before publishing the index. Re-read only missing ranges.
        for attempt in range(4):
            progress.display("Checking parts", progress.offset, force=True)
            missing = await verify_parts(client, media, parts, updating, guard, captions, progress)
            if missing is None:
                return
            if not missing:
                break
            progress.offset -= sum(part["size_bytes"] for part in missing)
            with db:
                db.executemany("DELETE FROM chunks WHERE id=?", [(p["part_id"],) for p in missing])
            if attempt == 3:
                raise OSError("Telegram parts still missing after three repairs")
            for part in missing:
                guard()
                number = part["part_number"]
                stream.seek((number - 1) * CHUNK)
                data = stream.read(part["size_bytes"])
                if digest(data) != part["sha256"]:
                    raise OSError("File changed before repair")
                name = path.name if count == 1 else f"{key[:16]}.part{number:06d}"
                pid = part["part_id"]
                mid = await send(client, media, data, name, pid, updating, guard,
                                 progress, f"Repair {number}/{count}")
                if mid is None:
                    return
                progress.offset += len(data)
                part["telegram_message_id"] = mid
                with db:
                    db.execute("INSERT INTO chunks VALUES (?,?)", (pid, mid))
    if updating():
        return
    guard()
    progress.display("Preparing previews", size, force=True)
    try:
        generated = await asyncio.to_thread(previews.generate, path)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        progress.dashboard.log(f"Preview unavailable for {path.name} ({type(error).__name__}). Keeping original.")
        generated = []
    assets = await send_assets(client, media, path, initial, generated, updating, guard, progress)
    if assets is None:
        return
    manifest = dict(schema="ubuntu-linked-backup-v1", batch_id=key, parts=parts, assets=assets)
    progress.display("Saving JSON", size, force=True)
    mid = await send(client, manifests, json.dumps(manifest).encode(), f"{key}.json", key, updating, guard, progress)
    if mid is not None:
        with db:
            db.execute("INSERT INTO finished VALUES (?,?)", (key, mid))
            if history:
                history.record(path, size, stamp)
        progress.dashboard.log(f"JSON confirmed: {path.name} (message {mid})")
        return True


async def upload_queues(client, db, media, manifests, pending, updating, history, *, rescan=None):
    # Both lanes and the scan share one event loop. SQLite transactions never span an await.
    dashboard = Dashboard()
    queues = {UploadProgress(0, 0, label, dashboard): [] for label in ("Small", "Large")}
    small, large = queues

    def enqueue(entries):
        # Use the same newest-first order at startup and when merging later scans.
        for path, initial in entries.items():
            size, modified_ns, changed_ns = initial[2:]
            lane = small if size <= CHUNK else large
            heapq.heappush(queues[lane], (-modified_ns, -changed_ns, path, initial))
            lane.total_files += 1
            lane.total_bytes += size
            if not lane.size:
                lane.stage = "Waiting"

    async def worker(progress):
        queue = queues[progress]
        while queue and not updating():
            _, _, path, initial = heapq.heappop(queue)
            # Finish the file already in flight when an update becomes ready,
            # then let the worker stop before it starts another queued file.
            active_file = True
            file_update_ready = lambda: updating() and not active_file
            try:
                success = await upload_file(client, db, media, manifests, path, file_update_ready,
                                            initial, history, progress)
            except OSError as error:
                success = False
                dashboard.log(f"Skipped {path}: {error}. Retry on next launch.")
            finally:
                active_file = False
            if not success and updating():
                break
            progress.finish(success)
            await asyncio.sleep(0)

    async def discover():
        await asyncio.sleep(RESCAN_SECONDS)
        fresh = await rescan(pending)
        if fresh:
            # upload_file checks the snapshot again before sending any bytes.
            await asyncio.sleep(STABLE_SECONDS)
        return fresh

    enqueue(pending)
    workers = {}
    scan = None
    try:
        dashboard.render(force=True)
        while not updating():
            for lane, queue in queues.items():
                if queue and lane not in workers:
                    workers[lane] = asyncio.create_task(worker(lane))
            if not workers:
                break
            if rescan and scan is None:
                scan = asyncio.create_task(discover())
            tasks = list(workers.values()) + ([scan] if scan else [])
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for lane, task in list(workers.items()):
                if task in done:
                    task.result()
                    del workers[lane]
            if scan in done:
                fresh = scan.result()
                scan = None
                if fresh:
                    pending.update(fresh)
                    enqueue(fresh)
                    dashboard.render(force=True)
    finally:
        tasks = list(workers.values()) + ([scan] if scan else [])
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    return dashboard


def valid_pair(api_id, api_hash):
    return (type(api_id) is int and 0 < api_id < 2**31 and isinstance(api_hash, str)
            and len(api_hash) == 32 and all(c in "0123456789abcdefABCDEF" for c in api_hash))


async def sign_in(root, db, config, save, replace=False):
    api_id, api_hash = config.get("api_id"), config.get("api_hash")
    if replace:
        api_id = None
    for _ in range(3):
        if not valid_pair(api_id, api_hash):
            print("Use the API ID and hash from the same app at https://my.telegram.org/apps")
            raw = input("Telegram API ID: ").strip()
            api_id = int(raw) if raw.isdecimal() and len(raw) <= 10 else None
            api_hash = getpass.getpass("API hash (hidden): ").strip()
            if not valid_pair(api_id, api_hash):
                print("Expected a positive numeric API ID and a 32-character hexadecimal hash.")
                continue
        client = TelegramClient(str(root / "account"), api_id, api_hash)
        try:
            await client.start()
            owner = (await client.get_me()).id
            if config.get("owner", owner) != owner:
                raise SystemExit("Account changed. Use the original Telegram account.")
            save(api_id=api_id, api_hash=api_hash)
            return client, owner
        except errors.ApiIdInvalidError:
            await client.disconnect()
            if (api_id, api_hash) == (config.get("api_id"), config.get("api_hash")):
                with db:
                    db.execute("DELETE FROM settings WHERE id IN ('api_id','api_hash')")
            print("Telegram rejected the API ID and hash. Recheck both values.")
            api_id = None
        except BaseException:
            await client.disconnect()
            raise
    raise SystemExit("Sign-in stopped. Check your API credentials and run again. Backup history is intact.")


async def upload(root, reselect, updating, credentials=False, setup=None, redo=False, repair_batch=None, types=False, web_picker=False):
    with closing(sqlite3.connect(root / "progress.sqlite3", uri=True)) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS chunks(id TEXT PRIMARY KEY, message INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS finished(id TEXT PRIMARY KEY, message INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS settings(id TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)
        history = MobileHistory(db, root.parent / "telegram-backup/data", Path("/storage/emulated/0"))
        config = {k: json.loads(v) for k, v in db.execute("SELECT * FROM settings")}

        def save(**values):
            with db:
                db.executemany("INSERT OR REPLACE INTO settings VALUES (?,?)",
                               [(k, json.dumps(v)) for k, v in values.items()])
            config.update(values)

        if redo and not (config.get("folders") and config.get("owner") and config.get("bin_id") and config.get("json_id")):
            raise SystemExit("Finish uploader setup before repairing thumbnails.")
        first_setup = not (config.get("owner") and config.get("folders"))
        if reselect or not config.get("folders"):
            if web_picker:
                selection = choose_folders(root, web=True)
                save(folders=selection["folders"], excluded_folders=selection["excluded"], denied_paths=[])
            else:
                save(folders=choose_folders(root), excluded_folders=[], denied_paths=[])
        if types or "all_files" not in config:
            print("Default uploads common photos, videos, audio, documents, spreadsheets, presentations, HTML and EPUB.")
            print("Source code, dependencies and archives are excluded. Use all files to include them.")
            choice = input("Upload [1] common formats or [2] all files? [1] ").strip()
            save(all_files=choice == "2")
        client, owner = await sign_in(root, db, config, save, credentials)
        try:
            bin_id, json_id = config.get("bin_id"), config.get("json_id")
            if history.active:
                if (bin_id, json_id) not in ((None, None), MOBILE_CHANNELS):
                    raise SystemExit("Mobile history belongs to different channels. Stopping before upload.")
                bin_id, json_id = MOBILE_CHANNELS
                # A fresh session may not have cached the old channels' access hashes yet.
                remaining = {bin_id, json_id}
                async for dialog in client.iter_dialogs():
                    remaining.discard(dialog.id)
                    if not remaining:
                        break
                if remaining:
                    raise SystemExit("Original mobile channels unavailable. Check your Telegram account.")
            media = await channel(client, "Bin", bin_id)
            manifests = await channel(client, "JSON", json_id)
            save(owner=owner, bin_id=utils.get_peer_id(media), json_id=utils.get_peer_id(manifests))
            task_peer = await channel(client, "TASK", config.get("task_id"))
            save(task_id=utils.get_peer_id(task_peer))
            await process_video_tasks(client, task_peer, media, manifests, db, root, updating)
            request = root / "redo-thumbnails"
            async def repair(batch_size=None):
                complete = await repair_thumbnails(client, db, media, manifests, config["folders"], root,
                                                   set(config.get("denied_paths", [])), updating,
                                                   batch_size=batch_size,
                                                   excluded=config.get("excluded_folders", []))
                if complete:
                    request.unlink(missing_ok=True)

            if redo:
                await repair()
                return
            if setup and setup(first_setup=first_setup):
                return
            # Observe all pending files together so the quiet period costs one wait per scan.
            report_status(["Scanning folders for pending files…"])
            print("Scanning folders for pending files…", flush=True)
            denied = set(config.get("denied_paths", []))
            pending = await scan_pending(db, config["folders"], root, history, denied, updating,
                                         all_files=config.get("all_files", False),
                                         excluded=config.get("excluded_folders", []))
            if updating():
                return
            if len(denied) > len(config.get("denied_paths", [])):
                save(denied_paths=sorted(denied))
            if all(folder in denied for folder in config["folders"]):
                print("No accessible folders. Restore storage access and run with --folders.")
                return
            if pending:
                print(f"Checking {len(pending)} files for changes over {STABLE_SECONDS}s.", flush=True)
                for remaining in range(STABLE_SECONDS, 0, -5):
                    if updating():
                        return
                    report_status([f"{len(pending)} pending · Download stability check: {remaining}s left"])
                    print(f"Download stability check: {remaining}s left", flush=True)
                    await asyncio.sleep(min(5, remaining))
            async def rescan(known):
                return await scan_pending(db, config["folders"], root, history, denied.copy(), updating,
                                          known=known, all_files=config.get("all_files", False),
                                          excluded=config.get("excluded_folders", []))

            await upload_queues(client, db, media, manifests, pending, updating, history,
                                rescan=rescan if sys.platform == "linux" and not os.getenv("TERMUX_VERSION") else None)
            if request.exists() and not updating():
                await repair(repair_batch)
        finally:
            await client.disconnect()
