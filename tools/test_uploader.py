"""Offline tests for the packaged uploader. No Telegram or website access."""
import asyncio
import hashlib
import importlib.util
import json
import sqlite3
import sys
import tempfile
import unittest
import zipfile
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "public/bean-uploader.zip"
sys.path.insert(0, str(APP))
import backup

spec = importlib.util.spec_from_file_location("launcher", ROOT / "tools/uploader/__main__.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class ReleaseTests(unittest.TestCase):
    def test_artifacts(self):
        meta = json.loads((ROOT / "public/uploader-release.json").read_bytes())
        self.assertEqual(meta["sha256"], hashlib.sha256(APP.read_bytes()).hexdigest())
        with zipfile.ZipFile(APP) as archive:
            self.assertEqual(int(archive.read("VERSION")), meta["version"])
            for name in ("backup.py", "__main__.py", "VERSION", "requirements.txt", "README.md"):
                self.assertEqual(archive.read(name), (ROOT / "tools/uploader" / name).read_bytes())
            self.assertFalse(any(n.endswith((".session", ".sqlite3", ".env")) for n in archive.namelist()))

    def test_release_check(self):
        site = "https://example.org"
        with self.assertRaises(ValueError):
            launcher.origin("http://example.org")
        data = APP.read_bytes()
        release = (ROOT / "public/uploader-release.json").read_bytes()
        current = json.loads(release)["version"]
        with patch.object(launcher, "fetch", side_effect=[release, data, release, data + b"bad", release]) as fetch:
            self.assertEqual(launcher.check(site, current - 1), data)
            self.assertIsNone(launcher.check(site, current - 1))
            self.assertIsNone(launcher.check(site, current))
            self.assertEqual(fetch.call_count, 5)

    def test_midnight(self):
        before = datetime(2026, 12, 17, 23, 59, 59)
        times = iter((before, before, datetime(2026, 12, 18)))
        delays = []

        async def sleep(delay):
            delays.append(delay)

        with patch.object(launcher, "check", return_value=b"new") as check:
            result = asyncio.run(launcher.midnight("site", 1, lambda: next(times), sleep))
            self.assertEqual(result, b"new")
            self.assertEqual(delays, [1])
            check.assert_called_once_with("site", 1)

    def test_install_update_preserves_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            app = root / "uploader.zip"
            session = root / "account.session"
            session.write_bytes(b"example")
            with patch.multiple(launcher, ROOT=root, APP=app, SITE=root / "origin.txt"), \
                    patch.object(launcher.os, "execv"), patch.object(launcher.subprocess, "call", return_value=0), \
                    patch.object(launcher.os, "umask"), patch.object(sys, "argv", [str(APP), "--install", "https://example.org"]):
                try:
                    launcher.main()
                except SystemExit as exc:
                    self.assertEqual(exc.code, 0)
                self.assertEqual(app.read_bytes(), APP.read_bytes())
                sys.argv = [str(app), "--check"]
                with patch.object(launcher, "check", return_value=APP.read_bytes()) as check:
                    launcher.main()
                    check.assert_called_once()
                self.assertEqual(session.read_bytes(), b"example")


class UploadTests(unittest.IsolatedAsyncioTestCase):
    async def test_interruption_resume_and_manifest(self):
        sent = []

        async def send(peer, document, **kwargs):
            sent.append((peer, document.read()))
            return SimpleNamespace(id=len(sent))

        with tempfile.TemporaryDirectory() as tmp, patch.object(backup, "CHUNK", 4):
            path = Path(tmp) / "test.bin"
            path.write_bytes(b"123456789")
            db = sqlite3.connect(":memory:")
            self.addCleanup(db.close)
            db.executescript("CREATE TABLE chunks(id TEXT PRIMARY KEY,message INTEGER);"
                             "CREATE TABLE finished(id TEXT PRIMARY KEY,message INTEGER);")
            args = SimpleNamespace(send_file=send), db, "Bin", "JSON", path
            await backup.upload_file(*args, lambda: len(sent) == 1)
            self.assertEqual(len(sent), 1)
            await backup.upload_file(*args, lambda: False)
            await backup.upload_file(*args, lambda: False)
            self.assertEqual([s[0] for s in sent], ["Bin", "Bin", "Bin", "JSON"])
            manifest = json.loads(sent[-1][1])
            self.assertEqual(manifest["schema"], "ubuntu-linked-backup-v1")
            self.assertEqual([p["part_number"] for p in manifest["parts"]], [1, 2, 3])
            for part in manifest["parts"]:
                data = sent[part["telegram_message_id"] - 1][1]
                self.assertEqual(part["sha256"], hashlib.sha256(data).hexdigest())
            self.assertEqual(b"".join(s[1] for s in sent[:-1]), path.read_bytes())

    async def test_shared_channel_rejected(self):
        class Client:
            async def get_entity(self, identity):
                return SimpleNamespace(broadcast=True, creator=True, username=None)

            async def __call__(self, request):
                return SimpleNamespace(full_chat=SimpleNamespace(participants_count=2))

        with self.assertRaises(SystemExit):
            await backup.channel(Client(), "Bin", 1)


if __name__ == "__main__":
    unittest.main()
