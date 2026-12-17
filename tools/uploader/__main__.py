"""Bean Uploader executable ZIP bootstrap. Keep account data outside the archive."""
import argparse
import asyncio
import hashlib
import json
import os
import subprocess
import sys
import tempfile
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


@contextmanager
def single_instance():
    with (ROOT / "running.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise SystemExit("Another uploader is running. Stop it first.")
        yield


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
        temp.flush()
        os.fsync(temp.fileno())
    try:
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


MOBILE_LAUNCHER = b"""# Bean Uploader compatibility launcher
import os
import sys
from pathlib import Path

app = Path.home() / ".bean-uploader" / "uploader.zip"
os.execv(sys.executable, [sys.executable, "-I", str(app), *sys.argv[1:]])
"""


def install_mobile_launcher(home):
    directory = home / "telegram-backup"
    directory.mkdir(mode=0o700, exist_ok=True)
    script = directory / "backup.py"
    if script.is_symlink():
        raise SystemExit("Refusing to replace a linked backup.py.")
    if script.exists():
        original = script.read_bytes()
        if original == MOBILE_LAUNCHER:
            return
        saved = directory / "backup.py.pre-bean"
        if saved.exists():
            if saved.read_bytes() != original:
                raise SystemExit("backup.py.pre-bean already exists. Both scripts were preserved.")
        else:
            with saved.open("xb") as out:
                out.write(original)
                out.flush()
                os.fsync(out.fileno())
        print(f"Original script preserved at {saved}", flush=True)
    atomic_write(script, MOBILE_LAUNCHER)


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
            for name in ("__main__.py", "backup.py", "previews.py"):
                compile(archive.read(name), name, "exec")
        return data
    except Exception as error:
        print(f"Update check failed. Keeping v{current}: {error}", file=sys.stderr)
        return None


async def midnight(site, current, now=datetime.now, sleep=asyncio.sleep):
    day = now().date()
    while True:
        moment = now()
        if moment.date() != day:
            day = moment.date()
            data = await asyncio.to_thread(check, site, current)
            if data:
                return data
        await sleep(60 - moment.second - moment.microsecond / 1e6)


async def run(site, current, args):
    from backup import upload
    watcher = asyncio.create_task(midnight(site, current))
    try:
        await upload(ROOT, args.folders, watcher.done, args.credentials)
        if watcher.done():
            return watcher.result()
        if not args.once:
            print("Scan finished. Waiting for local midnight updates. Ctrl+C to exit.", flush=True)
            return await watcher
    finally:
        watcher.cancel()


def main():
    parser = argparse.ArgumentParser(description="Bean Gallery uploader")
    parser.add_argument("--install", metavar="HTTPS_ORIGIN")
    parser.add_argument("--credentials", action="store_true", help="Enter API ID and hash again")
    parser.add_argument("--folders", action="store_true", help="Choose folders again")
    parser.add_argument("--once", action="store_true", help="Exit after one scan")
    parser.add_argument("--check", action="store_true", help="Only check for updates")
    args = parser.parse_args()
    if sys.version_info < (3, 10):
        raise SystemExit("Python 3.10 or newer required")
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, exist_ok=True)
    source = Path(sys.argv[0]).resolve()
    with single_instance():
        if args.install:
            site = origin(args.install)
            if SITE.exists() and SITE.read_text() != site:
                raise SystemExit("This installation already trusts a different website.")
            data = source.read_bytes()
            if not APP.exists() or version(data) > version(APP.read_bytes()):
                atomic_write(APP, data)
            atomic_write(SITE, site.encode())
            if "TERMUX_VERSION" in os.environ or "com.termux" in str(ROOT):
                install_mobile_launcher(ROOT.parent)
        elif source != APP.resolve() or not SITE.exists():
            raise SystemExit("Use the installation command on /download-uploader first.")
        else:
            site = origin(SITE.read_text())
            current = version(APP.read_bytes())
            data = check(site, current)
            if not data and not args.check:
                data = asyncio.run(run(site, current, args))
                args.folders = args.credentials = False
            if not data:
                return
            atomic_write(APP, data)
            print(f"Installed v{version(data)}.", flush=True)
            if args.check:
                return
    flags = [flag for flag in ("once", "folders", "credentials") if getattr(args, flag)]
    command = [sys.executable, "-I", str(APP), *("--" + f for f in flags)]
    if os.name == "nt":
        # execv on Windows can lose the terminal and mishandle spaces in paths.
        raise SystemExit(subprocess.call(command))
    os.execv(sys.executable, command)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Stopped. Run again to resume.")
