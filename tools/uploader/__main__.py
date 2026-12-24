"""Bean Uploader executable ZIP bootstrap. Keep account data outside the archive."""
import argparse
import asyncio
import errno
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from contextlib import contextmanager
from datetime import datetime
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path.home() / ".bean-uploader"
APP = ROOT / "uploader.zip"
SITE = ROOT / "origin.txt"
LIMIT = 8 * 1024 * 1024


def origin(url):
    parsed = urlsplit(url)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        raise ValueError("Provide the HTTPS origin of your trusted Bean Gallery site.")
    return "https://" + parsed.netloc


class UploaderBusy(SystemExit):
    pass


def lock_owner():
    try:
        with (ROOT / "running.lock").open("rb") as f:
            return f.read(128)
    except OSError:
        return None


@contextmanager
def single_instance(probe=False):
    path = ROOT / "running.lock"
    try:
        lock = path.open("rb" if probe and os.name != "nt" else "a+b")
    except OSError as error:
        raise SystemExit(f"Cannot open {path}: {error}") from error
    with lock:
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, (fcntl.LOCK_SH if probe else fcntl.LOCK_EX) | fcntl.LOCK_NB)
        except OSError as error:
            busy = (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES) if os.name == "nt" else (errno.EAGAIN, errno.EWOULDBLOCK)
            if error.errno not in busy:
                raise SystemExit(f"Cannot lock {path}: {error}") from error
            pid = (lock_owner() or b"").split(b":", 1)[0]
            hint = f" (last recorded PID {int(pid)})" if pid.isdigit() else ""
            raise UploaderBusy(
                f"Uploader lock is busy{hint}. A background process may still be running. "
                "Wait for it to finish or stop it with Ctrl+C. Do not delete running.lock."
            ) from error
        if probe:
            yield None
            return
        # Only the OS lock determines ownership. This marker lets an old idle
        # watcher retire when a newer launch takes over, even if a PID is reused.
        marker = f"{os.getpid()}:{os.urandom(12).hex()}".encode()
        lock.truncate(0)
        lock.write(marker)
        lock.flush()
        try:
            yield marker
        finally:
            try:
                (ROOT / "status.json").unlink(missing_ok=True)
            except OSError:
                pass


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
        temp.flush()
        os.fsync(temp.fileno())
    try:
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def version(data):
    with zipfile.ZipFile(BytesIO(data)) as archive:
        return int(archive.read("VERSION"))


def fetch(url, limit):
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
    with urllib.request.urlopen(request, timeout=25) as response:
        if response.geturl() != url:
            raise ValueError("Unexpected update redirect")
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Update exceeds download limit")
        return data


def check(site, current):
    print(f"Checking {site} for updates (installed v{current})…", flush=True)
    try:
        release = json.loads(fetch(site + "/uploader-release.json", 4096))
        if int(release["version"]) <= current:
            print("Up to date.")
            return None
        data = fetch(site + "/bean-uploader.zip", LIMIT)
        if hashlib.sha256(data).hexdigest() != release["sha256"]:
            raise ValueError("ZIP checksum mismatch")
        if version(data) != release["version"]:
            raise ValueError("Release version mismatch")
        with zipfile.ZipFile(BytesIO(data)) as archive:
            if archive.testzip():
                raise ValueError("Corrupt ZIP")
            for name in ("__main__.py", "backup.py", "previews.py", "file_cards.py", "mongo_sync.py"):
                compile(archive.read(name), name, "exec")
        return data
    except Exception as error:
        print(f"Update check failed. Keeping v{current}: {error}", file=sys.stderr)
        return None


def check_strict(site, current):
    release = json.loads(fetch(site + "/uploader-release.json", 4096))
    if int(release["version"]) <= current:
        return None
    data = fetch(site + "/bean-uploader.zip", LIMIT)
    if hashlib.sha256(data).hexdigest() != release["sha256"] or version(data) != release["version"]:
        raise ValueError("Update release checksum/version mismatch")
    with zipfile.ZipFile(BytesIO(data)) as archive:
        if archive.testzip():
            raise ValueError("Corrupt ZIP")
        for name in ("__main__.py", "backup.py", "previews.py", "file_cards.py", "mongo_sync.py"):
            compile(archive.read(name), name, "exec")
    return data


async def midnight(site, current, now=datetime.now, sleep=asyncio.sleep, marker=None, force_path=None):
    day = now().date()
    while marker is None or lock_owner() == marker:
        moment = now()
        forced = force_path is not None and force_path.exists()
        if forced and not desktop_transfers():
            if marker is not None:
                publish_status(marker, ["Force update: checking and verifying the latest release…"])
            try:
                data = await asyncio.to_thread(check_strict, site, current)
            except Exception as error:
                print(f"Queued force update will retry: {error}", file=sys.stderr, flush=True)
                if marker is not None:
                    publish_status(marker, ["Force update check failed; will retry.", str(error)])
                data = None
            else:
                if data:
                    if marker is not None:
                        publish_status(marker, ["Force update verified.", "Stopping after current file before upgrade…"])
                    return data
                force_path.unlink(missing_ok=True)
                if marker is not None:
                    publish_status(marker, ["Force update complete; already up to date."])
                print("Force update complete; already up to date.", flush=True)
        elif forced and marker is not None:
            publish_status(marker, ["Force update queued.", "Waiting for current Telegram transfers…",
                                    *desktop_transfers()])
        elif not forced and moment.date() != day:
            day = moment.date()
            data = await asyncio.to_thread(check, site, current)
            if data:
                return data
        await sleep(5 if forced else 60 - moment.second - moment.microsecond / 1e6)


def ubuntu_systemd():
    return sys.platform == "linux" and not os.getenv("TERMUX_VERSION") and Path("/run/systemd/system").is_dir()


def configure_mongodb():
    if not ubuntu_systemd():
        raise SystemExit("MongoDB sync timer setup is supported on Ubuntu with systemd only.")
    import sqlite3
    try:
        values = {}
        with sqlite3.connect(ROOT / "progress.sqlite3") as db:
            values = {key: json.loads(value) for key, value in db.execute("SELECT id,value FROM settings")}
    except (OSError, sqlite3.Error, json.JSONDecodeError) as error:
        raise SystemExit(f"Complete Telegram uploader setup first: {error}")
    if not all(values.get(key) for key in ("api_id", "api_hash", "owner", "bin_id", "json_id")):
        raise SystemExit("Complete Telegram uploader setup before MongoDB sync.")
    old_uri = values.get("mongodb_uri", "")
    print("URI format: mongodb+srv://<username>:<password>@<cluster-host>/<database>?retryWrites=true&w=majority&appName=<app>")
    typed = input("MongoDB URI (blank keeps current or uses local MongoDB): ").strip()
    uri = typed or old_uri or "mongodb://127.0.0.1:27017"
    parsed = urlsplit(uri)
    uri_database = parsed.path.strip("/").split("/", 1)[0]
    database = uri_database or values.get("mongodb_database") or "bean_gallery"
    if not uri.startswith(("mongodb://", "mongodb+srv://")):
        raise SystemExit("Enter a valid mongodb:// or mongodb+srv:// URI.")
    if typed and uri.startswith("mongodb+srv://") and not uri_database:
        raise SystemExit("Include the database in the URI path, e.g. /<database>?retryWrites=true&w=majority.")
    from pymongo import MongoClient
    try:
        client = MongoClient(uri, serverSelectionTimeoutMS=12000, appname="BeanUploaderMongoSync")
        client.admin.command("ping")
        client.close()
    except Exception as error:
        raise SystemExit(f"MongoDB connection failed: {error}")
    with sqlite3.connect(ROOT / "progress.sqlite3") as db:
        db.executemany("INSERT OR REPLACE INTO settings(id,value) VALUES (?,?)", [
            ("mongodb_uri", json.dumps(uri)), ("mongodb_database", json.dumps(database)),
        ])
    cfg = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "systemd/user"
    cfg.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(APP) as archive:
        for name in ("bean-mongo-sync.service", "bean-mongo-sync.timer"):
            (cfg / name).write_bytes(archive.read(name))
    subprocess.run(["systemctl", "--user", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "--user", "enable", "--now", "bean-mongo-sync.timer"], check=True)
    print(f"MongoDB sync enabled. Initial full scan starts now; timer repeats every 10 minutes. Database: {database}")


def do_sync():
    import mongo_sync
    return asyncio.run(mongo_sync.sync_all(ROOT))


def publish_status(marker, rows, active=()):
    snapshot = {"owner": marker.decode(), "time": time.time(), "rows": rows, "active": active}
    try:
        atomic_write(ROOT / "status.json", json.dumps(snapshot).encode())
    except OSError:
        pass  # A status display failure must not interrupt an upload.


def status_lines(current=False):
    if not (ROOT / "running.lock").exists():
        return None
    try:
        with single_instance(probe=True):
            return None
    except UploaderBusy:
        pass
    try:
        snapshot = json.loads((ROOT / "status.json").read_bytes())
        if snapshot["owner"].encode() == lock_owner():
            age = max(0, int(time.time() - snapshot["time"]))
            if current:
                return [printable(row) for row in snapshot.get("active", [])]
            rows = [printable(row) for row in snapshot["rows"]]
            return [f"Bean Uploader · last update {age}s ago", *rows]
    except (OSError, ValueError, KeyError, TypeError):
        pass
    if current:
        return []
    return ["Uploader running. Waiting for progress from v15 or newer…"]


def printable(row):
    return "".join(c for c in row if c.isprintable())


def desktop_transfers():
    # The independent Ubuntu backup script holds the file lock only during send_file.
    if os.name != "posix":
        return []
    import fcntl
    rows = []
    for path in (ROOT.parent / "telegram-backup").glob(".sending-*.json"):
        try:
            with path.open("rb") as stream:
                try:
                    fcntl.flock(stream, fcntl.LOCK_SH | fcntl.LOCK_NB)
                except BlockingIOError:
                    row = json.load(stream)
                    if isinstance(row, str):
                        rows.append(printable(row))
        except (OSError, ValueError):
            continue
    return rows


def current_uploads():
    return (status_lines(current=True) or []) + desktop_transfers()


def show_status(current=False):
    live = sys.stdout.isatty()
    try:
        while True:
            rows = current_uploads() if current else status_lines()
            if live and os.name != "nt":
                print("\033[2J\033[H", end="")
            if current:
                if rows:
                    print("Telegram backup · current queues", flush=True)
                else:
                    rows = status_lines()
                    print("Waiting for upload queues." if rows else "No desktop file is being sent to Telegram.", flush=True)
            elif not rows:
                print("No active desktop upload or scan.")
                return
            if rows:
                if live:
                    print("Status only · Ctrl+C closes this view. Backup continues.")
                print(*rows, sep="\n", flush=True)
            if not live:
                return
            time.sleep(0.5 if current else 1)
    except KeyboardInterrupt:
        print("Status view closed. Uploader unchanged.")


def show_force_update(force_path, initial_version):
    """Follow the active uploader until the queued update has been installed."""
    live = sys.stdout.isatty()
    previous = None
    try:
        while force_path.exists():
            lines = status_lines()
            if lines:
                lines = lines[1:] if lines[0].startswith("Bean Uploader · last update ") else lines
            rows = ["Force update requested.", *(lines or ["Waiting for the active uploader…"])]
            snapshot = "\n".join(rows)
            if live:
                print("\033[2J\033[H", end="")
                print("Bean Uploader · force update", flush=True)
                print(snapshot, flush=True)
            elif snapshot != previous:
                print(snapshot, flush=True)
            previous = snapshot
            time.sleep(1)
        installed = version(APP.read_bytes())
        result = (f"Upgrade complete · installed v{installed}." if installed > initial_version
                  else "Force update complete; already up to date.")
        if live:
            print("\033[2J\033[H", end="")
        print(result, flush=True)
    except KeyboardInterrupt:
        print("Status view closed. The queued update will continue.", flush=True)


def offer_automatic_backup(*, first_setup):
    """Set up the Linux user unit once, after validating the account and folders."""
    if (sys.platform != "linux" or os.getenv("TERMUX_VERSION")
            or not Path("/run/systemd/system").is_dir()
            or not all(shutil.which(name) for name in ("systemctl", "loginctl", "flock"))):
        return False
    config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    unit = config / "systemd/user/bean-uploader.service"
    # A disabled unit records a previous No or OFF. Updates must preserve it.
    if unit.exists() or unit.is_symlink():
        return False
    try:
        with zipfile.ZipFile(APP) as archive:
            service = archive.read(unit.name)
        if not Path("/usr/bin/python3").exists():
            service = service.replace(b"/usr/bin/python3", b"/usr/bin/env python3")
        unit.parent.mkdir(parents=True, exist_ok=True)
        # Install disabled so the Settings ON command also works after a No.
        with unit.open("xb") as output:
            output.write(service)
        subprocess.run(["systemctl", "--user", "daemon-reload"], check=True)
        print("Automatic backup sends new and changed files in all selected folders to Telegram.")
        print("It runs in the background after restart, even before login, and checks again 60 seconds after each scan.")
        if first_setup and sys.stdin.isatty():
            choice = input("Always back up automatically on this desktop? [Y/n] ")
            if choice.strip().lower() not in ("", "y", "yes"):
                print("Automatic backup is OFF. You can enable it later from Gallery Settings.")
                return False
        subprocess.run(["loginctl", "enable-linger"], check=True)
        # The service waits for this process to disconnect and release running.lock.
        subprocess.run(["systemctl", "--user", "enable", "--now", "--no-block", unit.name], check=True)
        print("Automatic backup is ON. You can close this terminal. Use --current-upload to watch transfers.")
        return True
    except (OSError, EOFError, subprocess.CalledProcessError) as error:
        print(f"Could not finish automatic setup ({error}). Continuing this scan in the terminal.", file=sys.stderr)
        return False


async def run(site, current, args, marker):
    import backup
    backup.report_status = lambda rows, active=(): publish_status(marker, rows, active)
    backup.report_status(["Connecting to Telegram or waiting for input…"])
    watcher = asyncio.create_task(midnight(site, current, force_path=ROOT / "force-update"))
    try:
        def setup(*, first_setup):
            if args.once or not offer_automatic_backup(first_setup=first_setup):
                return False
            args.once = True  # Release the lock instead of starting an idle watcher.
            return True

        force_path = ROOT / "force-update"
        def update_ready():
            if not watcher.done():
                return False
            # A forced update keeps its request marker until the scan returns.
            # The downloaded release itself means the request is ready now.
            return bool(watcher.result()) or not force_path.exists()
        await backup.upload(ROOT, args.folders,
                            update_ready, args.credentials, setup,
                            redo=getattr(args, 'redo_thumbnails', False), repair_batch=50 if args.once else None,
                            types=getattr(args, 'types', False), web_picker=getattr(args, 'web_picker', False))
        if (ROOT / "mongo-sync-queued").exists() and not watcher.done():
            import mongo_sync
            publish_status(marker, ["Folder scan finished. Syncing metadata and JSON to MongoDB…"])
            await mongo_sync.sync_all(ROOT)
            (ROOT / "mongo-sync-queued").unlink(missing_ok=True)
        if watcher.done():
            return watcher.result()
    finally:
        watcher.cancel()


async def idle_updates(site, current, marker):
    print("Scan finished. Lock released. Waiting for midnight updates. Ctrl+C to exit.", flush=True)
    data = await midnight(site, current, marker=marker)
    if not data or lock_owner() != marker:
        return
    try:
        with single_instance():
            if version(data) > version(APP.read_bytes()):
                atomic_write(APP, data)
                print(f"Installed v{version(data)}.", flush=True)
                return True
    except UploaderBusy:
        return  # The new foreground run is responsible for updates.


def main():
    parser = argparse.ArgumentParser(description="Bean Gallery uploader")
    parser.add_argument("--install", metavar="HTTPS_ORIGIN")
    parser.add_argument("--credentials", action="store_true", help="Enter API ID and hash again")
    parser.add_argument("--folders", action="store_true", help="Choose folders again")
    parser.add_argument("--web-picker", action="store_true", help="Choose folders in a temporary localhost browser page")
    parser.add_argument("--types", action="store_true", help="Choose which file types to upload")
    parser.add_argument("--once", action="store_true", help="Exit after one scan")
    parser.add_argument("--check", action="store_true", help="Only check for updates")
    parser.add_argument("--status", action="store_true", help="View desktop upload progress without starting a backup")
    parser.add_argument("--current-upload", action="store_true", help="Watch both upload queues through file transfer, preview and JSON confirmation")
    parser.add_argument("--redo-thumbnails", action="store_true", help="Repair missing thumbnails for existing backups only")
    parser.add_argument("--force-update", action="store_true", help="Install the newest uploader after current transfers finish")
    parser.add_argument("--enable-mongodb-sync", action="store_true", help="Configure Ubuntu MongoDB sync every 10 minutes")
    parser.add_argument("--sync-mongodb", action="store_true", help="Sync Telegram manifests and metadata into MongoDB now")
    args = parser.parse_args()
    if args.redo_thumbnails:
        if args.install or args.check or args.folders or args.web_picker or args.types or args.credentials or args.status or args.current_upload:
            parser.error("Use --redo-thumbnails on its own.")
        args.once = True
        if not APP.exists() or not SITE.exists():
            raise SystemExit("Finish uploader setup before repairing thumbnails.")
        if status_lines() is not None:
            atomic_write(ROOT / "redo-thumbnails", b"1")
            print("Thumbnail repair queued for the next uploader run.")
            return
    if args.current_upload:
        return show_status(current=True)
    if args.status:
        return show_status()
    if sys.version_info < (3, 10):
        raise SystemExit("Python 3.10 or newer required")
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, exist_ok=True)
    if args.folders and args.web_picker:
        with single_instance():
            import backup
            backup.configure_web_folders(ROOT)
        return
    source = Path(sys.argv[0]).resolve()
    try:
        launch(args, source)
    except UploaderBusy:
        # A live Python process can still import modules from its ZIP. Only
        # inspect the release here, leaving installation to the lock owner.
        if args.check and sum(bool(value) for value in vars(args).values()) == 1:
            if source != APP.resolve() or not SITE.exists():
                raise SystemExit("Use the installation command on /download-uploader first.")
            data = check(origin(SITE.read_text()), version(APP.read_bytes()))
            if data:
                print(f"V{version(data)} verified. Backup active. Installation deferred "
                      "until the next startup or midnight update check.")
            return
        if args.force_update:
            if source != APP.resolve() or not SITE.exists():
                raise SystemExit("Use the installation command on /download-uploader first.")
            atomic_write(ROOT / "force-update", b"1")
            print("Force update queued. Watching upload and upgrade progress; Ctrl+C closes this view.", flush=True)
            show_force_update(ROOT / "force-update", version(APP.read_bytes()))
            return
        if args.sync_mongodb:
            atomic_write(ROOT / "mongo-sync-queued", b"1")
            print("MongoDB sync queued. It will run after the current uploader releases Telegram.")
            return
        # Explicit operations (including systemd --once) still need exclusive access.
        if any(vars(args).values()):
            raise
        show_status()


def launch(args, source):
    idle = False
    force_path = ROOT / "force-update"
    with single_instance() as marker:
        if args.install:
            site = origin(args.install)
            if SITE.exists() and SITE.read_text() != site:
                raise SystemExit("This installation already trusts a different website.")
            data = source.read_bytes()
            if not APP.exists() or version(data) > version(APP.read_bytes()):
                atomic_write(APP, data)
            atomic_write(SITE, site.encode())
        elif source != APP.resolve() or not SITE.exists():
            raise SystemExit("Use the installation command on /download-uploader first.")
        else:
            site = origin(SITE.read_text())
            current = version(APP.read_bytes())
            if args.enable_mongodb_sync:
                configure_mongodb()
                return
            if args.sync_mongodb:
                do_sync()
                return
            if args.force_update:
                while desktop_transfers():
                    print("Waiting for current Telegram transfers before force update…", flush=True)
                    time.sleep(5)
                print("Force update: checking and verifying the latest release…", flush=True)
                data = check_strict(site, current)
                if data:
                    print(f"Upgrading Bean Uploader to v{version(data)}…", flush=True)
                    atomic_write(APP, data)
                    print(f"Installed v{version(data)}.", flush=True)
                else:
                    print("Force update complete; already up to date.")
                return
            publish_status(marker, ["Checking for uploader updates…"])
            data = check(site, current)
            if not data and not args.check:
                data = asyncio.run(run(site, current, args, marker))
                args.folders = args.types = args.credentials = False
            if data:
                if args.force_update or force_path.exists():
                    print(f"Upgrading Bean Uploader to v{version(data)}…", flush=True)
                atomic_write(APP, data)
                print(f"Installed v{version(data)}.", flush=True)
                if force_path.exists():
                    force_path.unlink(missing_ok=True)
            elif args.once or args.check:
                return
            else:
                idle = True
            if args.check:
                return
    if idle and not asyncio.run(idle_updates(site, current, marker)):
        return
    flags = [flag for flag in ("once", "folders", "types", "credentials", "redo_thumbnails", "web_picker") if getattr(args, flag)]
    command = [sys.executable, "-I", str(APP), *("--" + f.replace("_", "-") for f in flags)]
    if os.name == "nt":
        # execv on Windows can lose the terminal and mishandle spaces in paths.
        raise SystemExit(subprocess.call(command))
    os.execv(sys.executable, command)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Stopped. Run again to resume.")
