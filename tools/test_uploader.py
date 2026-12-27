"""Offline tests for the packaged uploader. No Telegram or website access."""
import asyncio
import hashlib
import importlib.util
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest
import zipfile
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "public/bean-uploader.zip"
sys.path.insert(0, str(APP))
import backup

spec = importlib.util.spec_from_file_location("launcher", ROOT / "tools/uploader/__main__.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class ReleaseTests(unittest.TestCase):
    def test_lock_released_after_exception_and_stale_marker(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(launcher, "ROOT", Path(tmp)):
            lock = Path(tmp) / "running.lock"
            lock.write_bytes(b"123:old")
            with self.assertRaises(KeyboardInterrupt):
                with launcher.single_instance() as marker:
                    self.assertNotEqual(marker, b"123:old")
                    with self.assertRaises(launcher.UploaderBusy):
                        with launcher.single_instance():
                            self.fail("Concurrent uploader was allowed")
                    raise KeyboardInterrupt
            with launcher.single_instance() as newer:
                self.assertNotEqual(marker, newer)

    @unittest.skipIf(os.name == "nt", "POSIX flock")
    def test_lock_failure_not_misreported_as_active_upload(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(launcher, "ROOT", Path(tmp)):
            with patch("fcntl.flock", side_effect=PermissionError(13, "permission denied")):
                with self.assertRaisesRegex(SystemExit, "Cannot lock.*permission denied"):
                    with launcher.single_instance():
                        self.fail("Missing lock")

    def test_new_launch_while_idle(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            app = root / "uploader.zip"
            app.write_bytes(APP.read_bytes())
            site = root / "origin.txt"
            site.write_text("https://example.org")

            async def idle(site, current, marker):
                with launcher.single_instance() as new_marker:
                    self.assertNotEqual(marker, new_marker)
                # After a new launch, the old watcher should exit without sleeping.
                await asyncio.wait_for(launcher.midnight(site, current, marker=marker), 1)

            with (patch.multiple(launcher, ROOT=root, APP=app, SITE=site),
                  patch.object(launcher, "check", return_value=None),
                  patch.object(launcher, "run", return_value=None),
                  patch.object(launcher, "idle_updates", side_effect=idle) as waiter,
                  patch.object(launcher.os, "umask"), patch.object(sys, "argv", [str(app)])):
                launcher.main()
                waiter.assert_awaited_once()

    def test_busy_launch_watches_without_starting_a_second_backup(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(launcher, "ROOT", Path(tmp)), \
                patch.object(sys, "argv", [str(APP)]), patch.object(launcher.os, "umask"), \
                patch.object(sys.stdout, "isatty", return_value=False), patch("builtins.print") as output:
            with launcher.single_instance() as marker:
                launcher.publish_status(marker, ["Telegram rate limit"])
                launcher.main()
                self.assertIn("Telegram rate limit", output.call_args.args)
                sys.argv.append("--current-upload")
                output.reset_mock()
                launcher.main()
                self.assertIn("Telegram rate limit", output.call_args.args)
                sys.argv[-1] = "--once"
                with self.assertRaises(launcher.UploaderBusy):
                    launcher.main()
                self.assertEqual(launcher.lock_owner(), marker)

    def test_busy_check_verifies_without_replacing_live_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            app, site = root / "uploader.zip", root / "origin.txt"
            with zipfile.ZipFile(app, "w") as archive:
                archive.writestr("VERSION", "19")
            site.write_text("https://example.org")
            with (patch.multiple(launcher, ROOT=root, APP=app, SITE=site),
                  patch.object(sys, "argv", [str(app), "--check"]),
                  patch.object(launcher.os, "umask"), launcher.single_instance() as marker,
                  patch.object(launcher, "check", return_value=APP.read_bytes()) as check,
                  patch("builtins.print") as output):
                launcher.main()
                check.assert_called_once_with("https://example.org", 19)
                self.assertIn("Installation deferred", output.call_args.args[0])
                self.assertEqual(launcher.version(app.read_bytes()), 19)
                self.assertEqual(launcher.lock_owner(), marker)
                check.return_value = None
                output.reset_mock()
                launcher.main()
                output.assert_not_called()

    def test_status_tracks_only_current_owner(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(launcher, "ROOT", Path(tmp)):
            self.assertIsNone(launcher.status_lines())
            with launcher.single_instance() as marker:
                launcher.publish_status(b"old", ["stale.jpg"])
                self.assertNotIn("stale.jpg", launcher.status_lines())
                with patch.object(backup, "report_status", lambda rows, active=(): launcher.publish_status(marker, rows, active)), patch("builtins.print"):
                    lane = backup.UploadProgress(1, 100, "Small")
                    lane.start(Path("photo.webp"), 100)
                    lane.display("Uploading", 50, force=True)
                rows = launcher.status_lines()
                self.assertIn("Small [0/1] photo.webp", rows)
                self.assertIn("50.0%", rows[-1])
                self.assertEqual(launcher.lock_owner(), marker)
            self.assertIsNone(launcher.status_lines())
            self.assertFalse((Path(tmp) / "status.json").exists())
            self.assertEqual(launcher.lock_owner(), marker)

    def test_status_does_not_start_upload_or_update(self):
        with patch.object(sys, "argv", [str(APP), "--status"]), patch.object(launcher, "show_status") as show, \
                patch.object(launcher, "single_instance") as lock, patch.object(launcher, "check") as check:
            launcher.main()
            show.assert_called_once()
            lock.assert_not_called()
            check.assert_not_called()

    def test_linux_setup_defaults_on_and_preserves_existing_service(self):
        for choice, enabled in (("", True), ("n", False), ("yes", True), (None, True)):
            with self.subTest(choice=choice), tempfile.TemporaryDirectory() as tmp, (
                patch.dict(os.environ, {"XDG_CONFIG_HOME": tmp, "TERMUX_VERSION": ""})
            ), patch.object(launcher, "APP", APP), patch.object(sys, "platform", "linux"), \
                    patch.object(sys.stdin, "isatty", return_value=True), patch.object(Path, "is_dir", return_value=True), \
                    patch.object(shutil, "which", return_value="/usr/bin/tool"), \
                    patch("builtins.input", return_value=choice) as prompt, patch.object(launcher.subprocess, "run") as run:
                self.assertEqual(launcher.offer_automatic_backup(first_setup=choice is not None), enabled)
                unit = Path(tmp) / "systemd/user/bean-uploader.service"
                self.assertIn("uploader.zip --once", unit.read_text())
                self.assertIn("RestartSec=300s", unit.read_text())
                calls = [item.args[0] for item in run.call_args_list]
                expected = [["systemctl", "--user", "daemon-reload"]]
                if enabled:
                    expected.extend([["loginctl", "enable-linger"],
                                     ["systemctl", "--user", "enable", "--now", "--no-block", unit.name]])
                self.assertEqual(calls, expected)
                unit.write_text("custom service")
                self.assertFalse(launcher.offer_automatic_backup(first_setup=False))
                self.assertEqual(unit.read_text(), "custom service")
                self.assertEqual(prompt.call_count, int(choice is not None))

    def test_linux_upgrade_without_terminal_enables_existing_backup(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"XDG_CONFIG_HOME": tmp, "TERMUX_VERSION": ""}), \
                patch.object(launcher, "APP", APP), patch.object(sys, "platform", "linux"), \
                patch.object(sys.stdin, "isatty", return_value=False), patch.object(Path, "is_dir", return_value=True), \
                patch.object(shutil, "which", return_value="/usr/bin/tool"), \
                patch("builtins.input") as prompt, patch.object(launcher.subprocess, "run") as run:
            self.assertTrue(launcher.offer_automatic_backup(first_setup=False))
            prompt.assert_not_called()
            run.assert_called_with(["systemctl", "--user", "enable", "--now", "--no-block",
                                    "bean-uploader.service"], check=True)

    def test_once_never_enables_automatic_backup(self):
        async def upload(root, folders, updating, credentials, setup, redo=False, repair_batch=None, types=False, web_picker=False):
            self.assertEqual(repair_batch, 50)
            self.assertFalse(setup(first_setup=False))

        args = SimpleNamespace(once=True, folders=False, credentials=False)
        with patch.object(backup, "upload", upload), patch.object(launcher, "publish_status"), \
                patch.object(launcher, "offer_automatic_backup") as offer, patch.object(backup, "report_status"):
            asyncio.run(launcher.run("https://example.org", 18, args, b"test"))
            offer.assert_not_called()

    def test_busy_repair_queues_without_starting_second_upload(self):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(launcher, ROOT=Path(tmp), APP=APP, SITE=APP), \
                patch.object(sys, "argv", [str(APP), "--redo-thumbnails"]), patch.object(launcher, "run") as run:
            with launcher.single_instance() as marker:
                launcher.main()
                self.assertTrue((Path(tmp) / "redo-thumbnails").is_file())
                self.assertEqual(launcher.lock_owner(), marker)
                run.assert_not_called()

    def test_artifacts(self):
        meta = json.loads((ROOT / "public/uploader-release.json").read_bytes())
        self.assertEqual(meta["sha256"], hashlib.sha256(APP.read_bytes()).hexdigest())
        with zipfile.ZipFile(APP) as archive:
            self.assertEqual(int(archive.read("VERSION")), meta["version"])
            for name in ("backup.py", "previews.py", "file_cards.py", "__main__.py", "VERSION", "requirements.txt", "README.md", "bean-uploader.service"):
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

    @patch.dict(os.environ, {"TERMUX_VERSION": "test"})
    def test_install_update_preserves_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            root = home / ".bean-uploader"
            root.mkdir()
            script = home / "telegram-backup/backup.py"
            script.parent.mkdir()
            script.write_bytes(b"old code")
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
                self.assertEqual(script.read_bytes(), b"old code")
                self.assertEqual(list(script.parent.iterdir()), [script])


class FolderPickerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name).resolve()
        self.root = self.base / "state"
        for name in ("Videos", "DCIM/Camera", "Music", ".hidden", "partial.download", "state"):
            (self.base / name).mkdir(parents=True)

    def choose(self, *answers):
        with patch.object(backup, "storage_roots", return_value=[self.base]), \
                patch("builtins.input", side_effect=answers), patch("builtins.print"):
            return backup.choose_folders(self.root)

    def test_denied_directory_hidden_and_pruned_on_later_scans(self):
        android = self.base / "Android"
        blocked = android / "data"
        blocked.mkdir(parents=True)
        media = android / "media"
        media.mkdir()
        photo = media / "photo.jpg"
        photo.write_bytes(b"image")
        original = os.scandir
        attempts = []

        def restricted(path):
            if Path(path) == blocked:
                attempts.append(path)
                raise PermissionError(13, "Permission denied", str(path))
            return original(path)

        denied = set()
        with patch.object(os, "scandir", restricted), patch("builtins.print") as log:
            self.assertEqual(backup.discover_folders([android], self.root), [media])
            self.assertEqual(list(backup.files([str(android)], self.root, denied)), [photo])
            self.assertEqual(denied, {str(blocked)})
            attempts.clear()
            restored = set(json.loads(json.dumps(sorted(denied))))
            self.assertEqual(list(backup.files([str(android), str(blocked)], self.root, restored)), [photo])
            self.assertFalse(attempts)
            log.assert_not_called()
        self.assertIn(blocked, backup.discover_folders([android], self.root))

    def test_scan_still_reports_other_errors(self):
        missing = self.base / "missing"
        with patch("builtins.print") as log:
            self.assertEqual(list(backup.files([str(missing)], self.root)), [])
            self.assertIsInstance(log.call_args.args[0], FileNotFoundError)

    def test_default_file_types_exclude_source_and_keep_modern_images(self):
        folder = self.base / "formats"
        folder.mkdir()
        expected = ("photo.svg", "photo.avif", "photo.jpg", "clip.mp4", "sound.flac",
                    "notes.pdf", "table.csv", "page.html", "book.epub")
        for name in (*expected, "app.js", "shared.d.ts", "component.tsx", "style.css", "bundle.zip"):
            (folder / name).write_bytes(b"data")
        selected = {path.name for path in backup.files([str(folder)], self.root)}
        self.assertEqual(selected, set(expected))
        all_selected = {path.name for path in backup.files([str(folder)], self.root, all_files=True)}
        self.assertEqual(len(all_selected), len(expected) + 5)

    def test_nested_picker_exclusion_stays_out_of_recursive_scan(self):
        parent = self.base / "Videos"
        excluded = parent / "Private"
        included_again = excluded / "Share"
        excluded.mkdir()
        included_again.mkdir()
        root_file = parent / "keep.jpg"
        private_file = excluded / "skip.jpg"
        nested_file = included_again / "keep-again.jpg"
        root_file.write_bytes(b"image")
        private_file.write_bytes(b"image")
        nested_file.write_bytes(b"image")
        rows = list(backup.files([str(parent)], self.root, excluded=[str(excluded)], all_files=True))
        self.assertEqual(rows, [root_file])
        rows = list(backup.files([str(parent), str(included_again)], self.root,
                                 excluded=[str(excluded)], all_files=True))
        self.assertEqual(rows, [root_file, nested_file])

    def test_sorted_visible_and_multiple(self):
        self.assertEqual([p.name for p in backup.discover_folders([self.base], self.root)],
                         ["DCIM", "Music", "Videos"])
        self.assertEqual(self.choose("1,3,1", "", "y"),
                         [str(self.base / "DCIM"), str(self.base / "Videos")])

    def test_select_all_visible_folders(self):
        self.assertEqual(self.choose("1", "ALL", "", "y"),
                         [str(self.base / name) for name in ("DCIM", "Music", "Videos")])
        self.assertEqual(self.choose("open 1", "all", "", "y"), [str(self.base / "DCIM/Camera")])
        with self.assertRaisesRegex(SystemExit, "Cancelled"):
            self.choose("all", "", "n")

    def test_invalid_range_and_clear(self):
        self.assertEqual(self.choose("1", "clear", "0", "1,7", "3-2", "2-3", "", "y"),
                         [str(self.base / "Music"), str(self.base / "Videos")])

    def test_browse_manual_and_parent(self):
        camera = self.base / "DCIM/Camera"
        self.assertEqual(self.choose("open 1", "1", "back", str(camera), "", "y"), [str(camera)])
        self.assertEqual(self.choose(str(camera), "1", "", "y"), [str(camera.parent)])

    def test_cancel_and_protected_paths(self):
        with self.assertRaisesRegex(SystemExit, "Cancelled"):
            self.choose("1 2", "", "n")
        with self.assertRaisesRegex(SystemExit, "No folders"):
            self.choose(str(self.root), str(self.base), "")


class UploadTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "test.bin"
        self.path.write_bytes(b"123456789")
        self.db = sqlite3.connect(":memory:", uri=True)
        self.addCleanup(self.db.close)
        self.db.executescript("CREATE TABLE chunks(id TEXT PRIMARY KEY,message INTEGER);"
                              "CREATE TABLE finished(id TEXT PRIMARY KEY,message INTEGER);")
        self.sent = []
        self.remote = {}
        patches = patch.multiple(backup, CHUNK=4, STABLE_SECONDS=0)
        patches.start()
        self.addCleanup(patches.stop)

    async def send_file(self, peer, document, **kwargs):
        data = document.read()
        self.sent.append((peer, data))
        mid = len(self.sent)
        self.remote[mid] = SimpleNamespace(id=mid, document=SimpleNamespace(size=len(data)),
                                           raw_text=kwargs["caption"])
        return self.remote[mid]

    async def get_messages(self, peer, ids):
        self.assertEqual(peer, "Bin")
        return [self.remote.get(mid) for mid in ids]

    async def upload(self, updating=lambda: False, initial=None):
        await backup.upload_file(self, self.db, "Bin", "JSON", self.path, updating, initial)

    def make_history(self):
        directory = self.path.parent / "telegram-backup/data"
        directory.mkdir(parents=True)
        old = sqlite3.connect(directory / "backup.sqlite3")
        old.execute("CREATE TABLE files(path TEXT, size INTEGER, mtime_ns INTEGER, status TEXT)")
        old.execute("INSERT INTO files VALUES(?,?,?,?)",
                    (self.path.name, 9, self.path.stat().st_mtime_ns, "done"))
        old.commit()
        old.close()
        mobile = sqlite3.connect(directory / "backup_continuous.sqlite3")
        mobile.execute("""CREATE TABLE parts(part_id TEXT PRIMARY KEY, path TEXT, file_size INTEGER,
            mtime_ns INTEGER, part_index INTEGER, total_parts INTEGER, sha256 TEXT, message_id INTEGER)""")
        mobile.close()
        return backup.MobileHistory(self.db, directory, self.path.parent)

    async def test_batch_scan_counts_and_history_index(self):
        folder = self.path.parent
        history = self.make_history()
        plan = self.db.execute("EXPLAIN QUERY PLAN " + history.lookup, ("", 0, 0))
        self.assertIn("SEARCH", plan.fetchone()[3])
        for n in range(300):
            (folder / f"sample-{n}.jpg").write_bytes(b"abc")
        (folder / "sample-3.jpg.aria2").touch()
        (folder / "empty").touch()
        saved = folder / "sample-4.jpg"
        key = backup.file_key(saved, 3, saved.stat().st_mtime_ns)
        with self.db:
            self.db.execute("INSERT INTO finished VALUES(?, 1)", (key,))
        with patch("builtins.print") as output:
            pending = await backup.scan_pending(self.db, [str(folder)] * 2, folder / "state",
                                                history, set(), lambda: False, all_files=True)
        self.assertEqual(len(pending), 298)
        self.assertNotIn(saved, pending)
        self.assertNotIn(self.path, pending)
        self.assertNotIn(folder / "sample-3.jpg", pending)
        self.assertIn("Already backed up 2 | Pending 298 (894 B)", output.call_args.args[0])

    async def test_scan_heartbeat_while_storage_is_slow(self):
        folder = self.path.parent
        history = self.make_history()
        original = os.scandir
        def slow(path):
            if path == folder:
                backup.time.sleep(2.2)
            return original(path)
        with patch.object(os, "scandir", slow), patch("builtins.print") as output:
            await backup.scan_pending(self.db, [str(folder)], folder / "state", history, set(), lambda: False)
        self.assertTrue(any(f"Folder: {folder}" in call.args[0] for call in output.call_args_list))

    async def test_mobile_history_skip_and_changes(self):
        history = self.make_history()
        stamp = self.path.stat().st_mtime_ns
        args = self, self.db, "Bin", "JSON", self.path, lambda: False
        await backup.upload_file(*args, history=history)
        self.assertFalse(self.sent)
        self.assertFalse(history.done(self.path, 9, stamp + 1))
        self.assertFalse(history.done(self.path, 10, stamp))
        with self.assertRaises(sqlite3.OperationalError):
            self.db.execute("DELETE FROM legacy.files")
        self.db.rollback()
        self.path.write_bytes(b"changed")
        await backup.upload_file(*args, history=history)
        self.assertEqual(self.sent[-1][0], "JSON")
        self.db.execute("DELETE FROM finished")
        self.sent.clear()
        await backup.upload_file(*args, history=history)
        self.assertFalse(self.sent)

    async def test_mobile_partial_reuse_and_no_early_completion(self):
        history = self.make_history()
        self.path = self.path.with_name("अधूरा.bin")
        self.path.write_bytes(b"abcdefgh")
        stamp = self.path.stat().st_mtime_ns
        fields = [self.path.name, 8, stamp, 0]
        pid = hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode()).hexdigest()[:32]
        sha = hashlib.sha256(b"abcd").hexdigest()
        self.db.execute("INSERT INTO mobile.parts VALUES(?,?,?,?,?,?,?,?)", (pid, *fields, 2, sha, 99))
        self.remote[99] = SimpleNamespace(id=99, document=SimpleNamespace(size=4),
            raw_text=f"BACKUP {self.path.name}\npart 1/2\nid {pid}\nsha256 {sha}")
        args = self, self.db, "Bin", "JSON", self.path
        await backup.upload_file(*args, lambda: bool(self.sent), history=history)
        self.assertFalse(history.done(self.path, 8, stamp))
        await backup.upload_file(*args, lambda: False, history=history)
        self.assertEqual(self.sent[:-2], [("Bin", b"efgh")])
        self.assertEqual(json.loads(self.sent[-1][1])["parts"][0]["telegram_message_id"], 99)
        self.assertTrue(history.done(self.path, 8, stamp))

    async def test_small_files_finish_while_large_upload_is_blocked(self):
        small = self.path.with_name("small.bin")
        boundary = self.path.with_name("boundary.bin")
        small.write_bytes(b"x")
        boundary.write_bytes(b"ABCD")
        os.utime(boundary, (100, 100))
        pending = {p: backup.snapshot(p) for p in (self.path, small, boundary)}
        started, release = asyncio.Event(), asyncio.Event()
        original = self.send_file
        completed = []

        async def transfer(peer, document, **kwargs):
            if document.getvalue() == b"1234":
                started.set()
                await release.wait()
            if document.getvalue() == b"x":
                await started.wait()
            if peer == "JSON":
                name = Path(json.loads(document.getvalue())["parts"][0]["path"]).name
                completed.append(name)
                if name == boundary.name:
                    release.set()
            return await original(peer, document, **kwargs)

        with patch.object(self, "send_file", transfer):
            dashboard = await asyncio.wait_for(backup.upload_queues(
                self, self.db, "Bin", "JSON", pending, lambda: False, None), 5)
        self.assertEqual(completed, [small.name, boundary.name, self.path.name])
        self.assertEqual([lane.completed for lane in dashboard.lanes], [2, 1])
        self.assertEqual(dashboard.lines()[1], "Overall: 14 B / 14 B (100.0%)")
        self.assertEqual(self.db.execute("SELECT count(*) FROM finished").fetchone()[0], 3)

    async def test_current_upload_shows_both_lanes_between_transfers(self):
        root = self.path.parent / ".bean-uploader"
        root.mkdir()
        board = backup.Dashboard()
        first = backup.UploadProgress(1, 4, "Small", board)
        second = backup.UploadProgress(1, 12, "Large", board)
        video = self.path.parent / "my video.mp4"
        with patch.object(launcher, "ROOT", root), launcher.single_instance() as marker, \
                patch.object(backup, "report_status", lambda rows, active=(): launcher.publish_status(marker, rows, active)):
            first.start(self.path, 4)
            second.start(video, 12)
            second.display("Part 1/3", 3, force=True)
            for stage in ("Checking parts", "Preparing previews", "Saving JSON"):
                first.display(stage, 4, force=True)
                self.assertEqual(launcher.current_uploads(), [
                    f"Small [0/1] {self.path} | {stage} | 100.0%",
                    f"Large [0/1] {video} | Part 1/3 | 25.0%"])
            first.finish(True)
            self.assertEqual(launcher.current_uploads()[0], "Small [1/1] Idle")

    async def test_rescan_wakes_idle_lane_and_skips_inflight_and_partial_files(self):
        folder = self.path.parent
        history = backup.MobileHistory(self.db, folder / "missing", folder)
        started, release = asyncio.Event(), asyncio.Event()
        added = folder / "new.pdf"
        original = self.send_file

        async def transfer(peer, document, **kwargs):
            if document.getvalue() == b"1234":
                started.set()
                await release.wait()
            if peer == "JSON" and json.loads(document.getvalue())["parts"][0]["path"] == str(added):
                release.set()
            return await original(peer, document, **kwargs)

        async def rescan(known):
            await started.wait()
            if not added.exists():
                added.write_bytes(b"pdf")
                (folder / "busy").write_bytes(b"x")
                (folder / "busy.aria2").touch()
            return await backup.scan_pending(self.db, [str(folder)], folder / "config", history,
                                             set(), lambda: False, known=known)

        with patch.object(backup, "RESCAN_SECONDS", 0.01), patch.object(self, "send_file", transfer):
            board = await asyncio.wait_for(backup.upload_queues(
                self, self.db, "Bin", "JSON", {self.path: backup.snapshot(self.path)},
                lambda: False, history, rescan=rescan), 5)
        self.assertEqual([lane.completed for lane in board.lanes], [1, 1])
        self.assertEqual(self.sent.count(("Bin", b"pdf")), 1)
        self.assertEqual(self.sent.count(("Bin", b"1234")), 1)

    async def test_both_queues_newest_first_across_scans(self):
        folder = self.path.parent
        pending, fresh = {}, {}
        for label, size in (("Small", 1), ("Large", 5)):
            for timestamp in (10, 40, 20, 5, 30, 50):
                path = folder / f"{label}-{timestamp}"
                path.write_bytes(b"x" * size)
                os.utime(path, (timestamp, timestamp))
                target = pending if timestamp in (10, 40, 20) else fresh
                target[path] = backup.snapshot(path)
        order = {"Small": [], "Large": []}
        both_started = asyncio.Event()

        async def rescan(known):
            await both_started.wait()
            return {path: info for path, info in fresh.items() if path not in known}

        async def upload(client, db, media, manifests, path, updating, initial, history, progress):
            order[progress.label].append(int(path.name.split("-")[1]))
            progress.start(path, initial[2])
            if all(order.values()):
                both_started.set()
            while len(pending) < 12:
                await asyncio.sleep(0.005)
            return True

        with patch.object(backup, "RESCAN_SECONDS", 0.01), patch.object(backup, "upload_file", upload):
            board = await asyncio.wait_for(backup.upload_queues(
                self, self.db, "Bin", "JSON", pending, lambda: False, None, rescan=rescan), 3)
        for lane in board.lanes:
            # In-flight 40 finishes first. The rescan also discovered an older file.
            self.assertEqual(order[lane.label], [40, 50, 30, 20, 10, 5])
            self.assertEqual(lane.completed, 6)

    @unittest.skipUnless(os.name == "posix", "Ubuntu backup")
    async def test_desktop_transfer_ignores_stale_markers(self):
        spec = importlib.util.spec_from_file_location("desktop", ROOT / "tools/backup_script_with_html_thumbnails.py")
        desktop = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(desktop)
        desktop.ROOT = self.path.parent / "telegram-backup"
        desktop.ROOT.mkdir()
        (desktop.ROOT / ".sending-stale.json").write_text('"old.mp4"')

        async def transfer(*args, **kwargs):
            self.assertEqual(launcher.current_uploads(), [f"{self.path} | Part 2/3"])
            raise TimeoutError()

        with patch.object(launcher, "ROOT", self.path.parent / ".bean-uploader"):
            with self.assertRaises(TimeoutError):
                await desktop.send_original(SimpleNamespace(send_file=transfer), self.path,
                                            self.path, "part", "tag", 2, 3)
            self.assertEqual(launcher.current_uploads(), [])

    async def test_combined_inflight_progress_and_empty_lane(self):
        board = backup.Dashboard()
        small = backup.UploadProgress(1, 4, "Small", board)
        large = backup.UploadProgress(1, 12, "Large", board)
        small.start(self.path, 4)
        large.start(self.path, 12)
        small.display("Sending", 2)
        large.display("Sending", 6)
        self.assertEqual(board.lines()[1], "Overall: 8 B / 16 B (50.0%)")
        small.finish(True)
        self.assertEqual(board.lines()[1], "Overall: 10 B / 16 B (62.5%)")
        result = await backup.upload_queues(self, self.db, "Bin", "JSON",
                                            {self.path: backup.snapshot(self.path)}, lambda: False, None)
        self.assertEqual([lane.completed for lane in result.lanes], [0, 1])

    def test_live_totals_and_deferred(self):
        report = backup.UploadProgress(3, 5_000_000_000)
        report.start(self.path, 2_000_000_000)
        report.finish(True)
        report.start(self.path, 1_000_000_000)
        self.assertEqual(report.lines(500_000_000), [
            "Files: 1/3 done | 2 left",
            "Overall: 2.50 GB / 5.00 GB (50.0%)",
            "Remaining: 2.50 GB | Deferred: 0",
        ])
        report.finish(False)
        self.assertEqual(report.lines()[2], "Remaining: 3.00 GB | Deferred: 1")
        self.assertEqual(backup.UploadProgress(0, 0).lines()[0], "Files: 0/0 done | 0 left")

    async def test_live_callback_resume_retry_and_confirmation(self):
        await self.upload(lambda: len(self.sent) == 1)
        progress = backup.UploadProgress(1, 9)
        real = self.send_file
        attempted = []

        async def transfer(peer, document, **kwargs):
            self.assertEqual(progress.completed, 0)
            if peer == "Bin" and kwargs["progress_callback"]:
                callback = kwargs["progress_callback"]
                n = len(document.getvalue())
                callback(min(2, n), n)
                attempted.append(n)
                if len(attempted) == 1:
                    raise TimeoutError()
                callback(n, n)
            else:
                self.assertIsNone(kwargs["progress_callback"])
            return await real(peer, document, **kwargs)

        with patch.object(self, "send_file", transfer), patch.object(asyncio, "sleep"), \
                patch.object(progress, "display") as show:
            success = await backup.upload_file(self, self.db, "Bin", "JSON", self.path,
                                               lambda: False, progress=progress)
        self.assertEqual([c.args[1] for c in show.call_args_list if c.args[0] == "Part 2/3"],
                         [4, 6, 4, 6, 8])
        progress.finish(success)
        self.assertEqual((progress.completed, progress.confirmed), (1, 9))
        self.assertEqual(progress.offset, 9)

    async def test_interruption_resume_and_manifest(self):
        await self.upload(lambda: len(self.sent) == 1)
        self.assertEqual(len(self.sent), 1)
        await self.upload()
        await self.upload()
        self.assertEqual([s[0] for s in self.sent], ["Bin", "Bin", "Bin", "Bin", "JSON"])
        manifest = json.loads(self.sent[-1][1])
        self.assertEqual(manifest["schema"], "ubuntu-linked-backup-v1")
        self.assertEqual([p["part_number"] for p in manifest["parts"]], [1, 2, 3])
        for part in manifest["parts"]:
            data = self.sent[part["telegram_message_id"] - 1][1]
            self.assertEqual(part["sha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual(b"".join(s[1] for s in self.sent[:-2]), self.path.read_bytes())

    async def test_missing_middle_chunk_repaired_before_json(self):
        await self.upload(lambda: len(self.sent) == 2)
        del self.remote[2]
        await self.upload()
        self.assertEqual([s[1] for s in self.sent[:-2]], [b"1234", b"5678", b"9", b"5678"])
        manifest = json.loads(self.sent[-1][1])
        self.assertEqual([p["telegram_message_id"] for p in manifest["parts"]], [1, 4, 3])

    async def test_unresolved_parts_never_marked_finished(self):
        self.path.write_bytes(b"x")
        with patch.object(self, "get_messages", return_value=[None]):
            with self.assertRaisesRegex(OSError, "still missing"):
                await self.upload()
        self.assertEqual(self.sent, [("Bin", b"x")] * 4)
        self.assertFalse(self.db.execute("SELECT * FROM finished").fetchone())
        await self.upload()
        self.assertEqual(self.sent[-1][0], "JSON")

    async def test_rate_limit_countdown_respects_full_wait(self):
        request = AsyncMock(side_effect=[backup.errors.FloodWaitError(None, capture=11), 42])
        lane = backup.UploadProgress(1, 10)
        lane.stage = "Saving JSON"
        with patch.object(asyncio, "sleep") as sleep, patch.object(lane, "display") as display:
            result = await backup.retry(request, lambda: False, Mock(), lane)
        self.assertEqual(result, 42)
        self.assertEqual([c.args[0] for c in sleep.await_args_list], [5, 5, 2])
        self.assertEqual([c.args[0] for c in display.call_args_list],
                         [f"Telegram rate limit · auto-retry in {t}" for t in ("0:12", "0:07", "0:02")]
                         + ["Saving JSON"])

    async def test_network_retry_for_media_and_json(self):
        real_send = self.send_file
        failed = set()

        async def flaky(peer, document, **kwargs):
            if peer not in failed:
                failed.add(peer)
                raise TimeoutError()
            return await real_send(peer, document, **kwargs)

        initial = backup.snapshot(self.path)
        with patch.object(self, "send_file", flaky), patch.object(asyncio, "sleep") as sleep:
            await self.upload(initial=initial)
            self.assertEqual([call.args[0] for call in sleep.await_args_list], [5, 5])
        self.assertEqual(len(self.sent), 5)

    async def test_download_markers_and_growth(self):
        folder = self.path.parent
        for name in ("movie.CRDOWNLOAD", "clip.part", "file.tmp", "test.bin.aria2", "a.part-Frag3"):
            (folder / name).write_bytes(b"in progress")
        package = folder / "archive.download"
        package.mkdir()
        (package / "file").write_bytes(b"partial")
        self.assertEqual(list(backup.files([str(folder)], folder / "state", all_files=True)), [self.path])
        with self.assertRaisesRegex(OSError, "Download"):
            await self.upload()
        (folder / "test.bin.aria2").unlink()
        initial = backup.snapshot(self.path)
        self.path.write_bytes(b"growing download")
        with self.assertRaisesRegex(OSError, "Download"):
            await self.upload(initial=initial)
        self.assertEqual(self.sent, [])
        await self.upload()
        self.assertEqual(self.sent[-1][0], "JSON")

    async def test_file_changes_during_upload(self):
        real_send = self.send_file

        async def grow(*args, **kwargs):
            result = await real_send(*args, **kwargs)
            self.path.write_bytes(b"more data here")
            return result

        with patch.object(self, "send_file", grow), self.assertRaisesRegex(OSError, "Download"):
            await self.upload()
        self.assertEqual(self.sent, [("Bin", b"1234")])

    async def test_thumbnail_batch_resumes_by_file_and_clears_after_completion(self):
        folder = self.path.parent
        other = folder / "other.bin"
        other.write_bytes(b"other")
        entries = [(p, backup.snapshot(p)) for p in (self.path, other)]
        for path, info in entries:
            key = backup.file_key(path, info[2], str(info[3]))
            self.db.execute("INSERT INTO finished VALUES (?,1)", (key,))

        async def run():
            return await backup.repair_thumbnails(self, self.db, "Bin", "JSON", [str(folder)],
                                                  folder / "config", set(), lambda: False, batch_size=1)

        with patch.object(backup, "repair_thumbnail", AsyncMock(return_value=False)) as check, \
                patch.object(backup, "scan_entries", side_effect=[entries, entries[::-1], entries]):
            self.assertFalse(await run())
            self.assertTrue(await run())
            self.assertEqual([call.args[4] for call in check.await_args_list], [self.path, other])
            self.assertFalse(await run())
            self.assertEqual(check.await_count, 3)

    async def test_repair_skips_existing_and_never_resends_original(self):
        self.path = self.path.with_suffix(".txt")
        self.path.write_text("const value: number = 6;")
        await self.upload()
        original = len(self.sent)
        manifest = json.loads(self.sent[-1][1])
        asset, = manifest["assets"]
        self.get_messages = AsyncMock(side_effect=lambda peer, ids: [self.remote.get(i) for i in ids])
        self.download_media = AsyncMock(return_value=self.sent[-1][1])

        async def redo():
            await backup.repair_thumbnails(self, self.db, "Bin", "JSON", [str(self.path.parent)],
                                           self.path.parent / "config", set(), lambda: False)

        await redo()
        self.assertEqual(len(self.sent), original)
        del self.remote[asset["telegram_message_id"]]
        await redo()
        self.assertEqual(len(self.sent), original + 2)
        notice = json.loads(self.sent[-1][1])
        self.assertEqual(notice["thumbnail_for"], original)
        self.assertEqual(notice["parts"], [])
        self.assertEqual(notice["assets"][0]["kind"], "thumbnail")
        await redo()
        self.assertEqual(len(self.sent), original + 2)
        self.assertEqual(self.db.execute("SELECT message FROM finished").fetchone()[0], original)

    def test_document_cards_and_transport_detection(self):
        cards = backup.previews.file_cards
        self.assertTrue(cards.transport_stream((bytes([71]) + bytes(187)) * 3))
        self.assertFalse(cards.transport_stream(b"export interface A {}"))
        path = self.path.with_suffix(".docx")
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr("word/document.xml", "<doc><p>Report</p></doc>")
        self.assertEqual(cards.content(path, "docx"), ["Report"])
        self.assertIn("word/document.xml", cards.content(path, "zip"))
        self.assertEqual(backup.previews.generate(path)[0][0], "thumbnail")
        path = self.path.with_suffix(".sqlite")
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE accounts(id)")
        db.close()
        self.assertIn("accounts", cards.content(path, "sqlite"))
        path = self.path.with_suffix(".tsx")
        path.write_text('const title = "<script>नमस्ते</script>"')
        kind, ext, data = backup.previews.generate(path)[0]
        self.assertEqual((kind, ext), ("thumbnail", "svg"))
        self.assertNotIn(b"<script>", data)
        self.assertIn(b"&lt;script&gt;", data)

    async def test_csv_thumbnail_manifest(self):
        self.path = self.path.with_suffix(".CSV")
        self.path.write_text('Name;Value\r\n"A;B";"<tag>"\r\n', encoding="utf-8-sig")
        with patch.object(backup, "CHUNK", 1024):
            await self.upload()
        asset, = json.loads(self.sent[-1][1])["assets"]
        self.assertEqual(asset["kind"], "csv_thumbnail")
        data = self.sent[asset["telegram_message_id"] - 1][1]
        self.assertIn(b"A;B", data)
        self.assertIn(b"&lt;tag&gt;", data)
        self.assertEqual(hashlib.sha256(data).hexdigest(), asset["sha256"])

    async def test_html_card_is_safe_and_indexed(self):
        self.path = self.path.with_suffix(".html")
        self.path.write_text("<h1>Test &amp; title</h1><script>bad()</script><img src='https://example.org'>")
        with patch.object(backup, "CHUNK", 1024):
            await self.upload()
        asset, = json.loads(self.sent[-1][1])["assets"]
        self.assertEqual(asset["kind"], "html_thumbnail")
        card = self.sent[asset["telegram_message_id"] - 1][1]
        self.assertIn(b"Test &amp; title", card)
        self.assertNotIn(b"bad()", card)
        self.assertNotIn(b"example.org", card)
        self.assertEqual(asset["sha256"], hashlib.sha256(card).hexdigest())

    async def test_missing_decoder_keeps_original(self):
        self.path = self.path.with_suffix(".jpg")
        self.path.write_bytes(b"abc")
        with patch.object(backup.previews, "run", side_effect=FileNotFoundError):
            await self.upload()
        self.assertEqual(self.sent[0][1], b"abc")
        self.assertEqual(json.loads(self.sent[-1][1])["assets"], [])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
    def test_midpoint_still_and_clip(self):
        run = backup.previews.run
        movie = self.path.with_suffix(".mp4")
        run("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=128x96:d=2",
            "-f", "lavfi", "-i", "color=blue:s=128x96:d=2", "-filter_complex",
            "[0:v][1:v]concat=n=2:v=1:a=0", str(movie))
        assets = backup.previews.generate(movie)
        self.assertEqual([a[0] for a in assets], ["thumbnail", "preview"])
        for kind, ext, data in assets:
            output = movie.parent / f"{kind}.{ext}"
            output.write_bytes(data)
            red, green, blue = run("ffmpeg", "-v", "error", "-i", str(output), "-frames:v", "1",
                                   "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-")
            self.assertGreater(blue, 200)
            self.assertLess(red, 30)
            if kind == "thumbnail":
                self.assertTrue(backup.previews.generate(output)[0][2].startswith((b"\xff\xd8", b"RIFF")))

    @unittest.skipUnless(shutil.which("pdftoppm"), "Poppler required")
    def test_pdf_page(self):
        pdf = self.path.with_suffix(".pdf")
        data = b"%PDF-1.4\n"
        offsets = []
        for obj in [b"<< /Type /Catalog /Pages 2 0 R >>",
                    b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
                    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 80 80] /Resources << >> >>"]:
            offsets.append(len(data))
            data += f"{len(offsets)} 0 obj\n".encode() + obj + b"\nendobj\n"
        start = len(data)
        data += b"xref\n0 4\n0000000000 65535 f \n"
        for offset in offsets:
            data += f"{offset:010} 00000 n \n".encode()
        pdf.write_bytes(data + f"trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF".encode())
        kind, ext, image = backup.previews.generate(pdf)[0]
        self.assertEqual(kind, "pdf_thumbnail")
        self.assertTrue(image.startswith(b"\x89PNG"))

    async def test_rejected_pair_prompts_again_without_losing_history(self):
        self.db.execute("CREATE TABLE settings(id TEXT PRIMARY KEY,value TEXT)")
        self.db.executemany("INSERT INTO settings VALUES (?,?)",
                            [("folders", "saved"), ("api_id", "1"), ("api_hash", "a" * 32)])
        self.db.execute("INSERT INTO finished VALUES ('uploaded', 5)")
        rejected, accepted = AsyncMock(), AsyncMock()
        rejected.start.side_effect = backup.errors.ApiIdInvalidError(request=None)
        accepted.get_me.return_value = SimpleNamespace(id=9)
        save = Mock()
        with patch.object(backup, "TelegramClient", side_effect=[rejected, accepted]), \
                patch("builtins.input", return_value="2"), \
                patch.object(backup.getpass, "getpass", return_value="b" * 32):
            result = await backup.sign_in(self.path.parent, self.db, {"api_id": 1, "api_hash": "a"*32}, save)
        rejected.disconnect.assert_awaited_once()
        self.assertEqual(result, (accepted, 9))
        save.assert_called_once_with(api_id=2, api_hash="b"*32)
        self.assertEqual(self.db.execute("SELECT * FROM settings").fetchall(), [("folders", "saved")])
        self.assertTrue(backup.finished(self.db, "uploaded"))

    async def test_bad_input_never_sent_or_saved(self):
        save = Mock()
        with patch.object(backup, "TelegramClient") as client, patch("builtins.input", return_value="1"), \
                patch.object(backup.getpass, "getpass", return_value=""), self.assertRaises(SystemExit):
            await backup.sign_in(self.path.parent, self.db, {"api_id": 2, "api_hash": "a"*32}, save, True)
        client.assert_not_called()
        save.assert_not_called()

    async def test_shared_channel_rejected(self):
        class Client:
            async def get_entity(self, identity):
                return SimpleNamespace(broadcast=True, creator=True, username=None)

            async def __call__(self, request):
                return SimpleNamespace(full_chat=SimpleNamespace(participants_count=2))

        with self.assertRaises(SystemExit):
            await backup.channel(Client(), "Bin", 1)


class VideoDownloaderTests(unittest.IsolatedAsyncioTestCase):
    def test_validate_video_request_hosts(self):
        for platform, url in (
            ("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
            ("youtube", "https://youtu.be/dQw4w9WgXcQ"),
            ("youtube", "https://m.youtube.com/shorts/abc123"),
            ("youtube", "https://music.youtube.com/watch?v=abc123"),
            ("instagram", "https://www.instagram.com/reel/ABC123/"),
            ("instagram", "https://instagr.am/p/ABC123/"),
            ("instagram", "https://m.instagram.com/reel/ABC123/"),
        ):
            self.assertTrue(backup.validate_video_request({
                "schema": "bean-video-download-v1", "platform": platform, "url": url,
            }))
        self.assertFalse(backup.validate_video_request({
            "schema": "bean-video-download-v1", "platform": "youtube", "url": "https://example.com/v",
        }))

    def test_parse_downloader_line_extracts_progress_destination_and_merger(self):
        ev = backup.parse_downloader_line("\x1b[0;32m[download]  47.6% of   18.40MiB at    3.20MiB/s ETA 00:03\x1b[0m")
        self.assertEqual(ev[0], "progress")
        self.assertEqual(ev[1], 48)
        self.assertIn("48%", ev[2])
        self.assertIn("3.20MiB/s", ev[2])

        dest = backup.parse_downloader_line("[download] Destination: /tmp/My Clip [abc].mp4")
        self.assertEqual(dest, ("file", None, "My Clip [abc].mp4"))

        merge = backup.parse_downloader_line('[Merger] Merging formats into "/tmp/Final [abc].mp4"')
        self.assertEqual(merge, ("merge", 95, "Final [abc].mp4"))

    def test_build_download_attempts_avoids_incompatible_t_flag_and_adds_fallbacks(self):
        target = Path("/tmp/video-test")
        yt_attempts = backup.build_download_attempts(
            "youtube", "https://youtu.be/abc", target,
            yt_dlp="/usr/bin/yt-dlp", gallery_dl="/usr/bin/gallery-dl", browsers=["chrome", "firefox"],
        )
        self.assertGreaterEqual(len(yt_attempts), 3)
        for _tool, cmd, _desc in yt_attempts:
            self.assertNotIn("-t", cmd)
            self.assertIn("--newline", cmd)

        reel_attempts = backup.build_download_attempts(
            "instagram", "https://www.instagram.com/reel/XYZ/", target,
            yt_dlp="/usr/bin/yt-dlp", gallery_dl="/usr/bin/gallery-dl", browsers=["chrome"],
        )
        self.assertEqual(reel_attempts[0][0], "yt-dlp")
        self.assertTrue(any(tool == "gallery-dl" for tool, _cmd, _desc in reel_attempts))

        post_attempts = backup.build_download_attempts(
            "instagram", "https://www.instagram.com/p/XYZ/", target,
            yt_dlp="/usr/bin/yt-dlp", gallery_dl="/usr/bin/gallery-dl", browsers=["chrome"],
        )
        self.assertEqual(post_attempts[0][0], "gallery-dl")
        self.assertTrue(any(tool == "yt-dlp" for tool, _cmd, _desc in post_attempts))

    def test_collect_downloaded_media_recurses_and_skips_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            nested = root / "instagram" / "user"
            nested.mkdir(parents=True)
            clip = nested / "reel.mp4"
            clip.write_bytes(b"video-bytes")
            (nested / "reel.info.json").write_text("{}")
            (nested / "reel.mp4.part").write_bytes(b"partial")
            (nested / "empty.mp4").write_bytes(b"")
            self.assertEqual(backup.collect_downloaded_media(root), [clip])

    def test_desktop_notifier_uses_notify_send_replace_id_and_progress_bar(self):
        env = {"PATH": "/usr/bin", "DBUS_SESSION_BUS_ADDRESS": "unix:path=/run/user/1000/bus"}
        fake_res = SimpleNamespace(returncode=0, stdout="42\n", stderr="")
        with patch.object(sys, "platform", "linux"), \
                patch.object(backup, "find_cli", side_effect=lambda name, _e=None: "/usr/bin/notify-send" if name == "notify-send" else None), \
                patch.object(backup.subprocess, "run", return_value=fake_res) as run:
            notifier = backup.DesktopNotifier(env=env, min_interval=0)
            self.assertTrue(notifier.enabled)
            self.assertTrue(notifier.notify("req-1", "Downloading YouTube video · 50%", "50% · 4MiB/s", progress=50, force=True))
            cmd1 = run.call_args.args[0]
            self.assertEqual(cmd1[0], "/usr/bin/notify-send")
            self.assertIn("-p", cmd1)
            self.assertNotIn("-r", cmd1)
            self.assertIn("int:value:50", cmd1)

            self.assertTrue(notifier.notify("req-1", "Downloading YouTube video · 100%", "100%", progress=100, force=True))
            cmd2 = run.call_args.args[0]
            self.assertIn("-r", cmd2)
            self.assertEqual(cmd2[cmd2.index("-r") + 1], "42")
            self.assertIn("int:value:100", cmd2)

    async def test_video_upload_progress_works_with_real_upload_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db = sqlite3.connect(":memory:")
            db.executescript("CREATE TABLE chunks(id TEXT PRIMARY KEY,message INTEGER);"
                             "CREATE TABLE finished(id TEXT PRIMARY KEY,message INTEGER);")
            clip = root / "reel.mp4"
            clip.write_bytes(b"real-video-bytes-for-upload")
            sent = []
            remote = {}

            class FakeClient:
                async def send_file(self, peer, document, **kwargs):
                    data = document.read() if hasattr(document, "read") else bytes(document)
                    cb = kwargs.get("progress_callback")
                    if cb:
                        cb(0, len(data))
                        cb(len(data), len(data))
                    caption = kwargs.get("caption", "")
                    mid = len(sent) + 1
                    sent.append((peer, data, caption))
                    remote[mid] = SimpleNamespace(
                        id=mid, message=caption, raw_text=caption,
                        document=SimpleNamespace(size=len(data)),
                        file=SimpleNamespace(size=len(data)),
                    )
                    return remote[mid]

                async def get_messages(self, _peer, ids):
                    return [remote.get(mid) for mid in ids]

            events = []

            class FakeNotifier:
                def notify(self, tag, title, body="", *, progress=None, icon="folder-download", urgency="normal", force=False):
                    events.append((tag, title, progress))
                    return True

            progress = backup.VideoUploadProgress(FakeNotifier(), "vid-1", "Instagram", 1, 1)
            with patch.object(backup.previews, "generate", return_value=[]):
                ok = await backup.upload_file(
                    FakeClient(), db, "Bin", "JSON", clip, lambda: False,
                    initial=backup.snapshot(clip), progress=progress,
                )
            db.close()
            self.assertTrue(ok)
            self.assertEqual([peer for peer, _data, _cap in sent], ["Bin", "JSON"])
            self.assertTrue(any("Uploading Instagram video · 100%" in title for _t, title, _p in events))

    async def test_process_video_tasks_fallbacks_notifies_progress_and_uploads_immediately(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db = sqlite3.connect(":memory:")
            events = []

            class FakeNotifier:
                def notify(self, tag, title, body="", *, progress=None, icon="folder-download", urgency="normal", force=False):
                    events.append((tag, title, progress))
                    return True

            req_msg = SimpleNamespace(
                id=101,
                message=json.dumps({
                    "schema": "bean-video-download-v1",
                    "id": "yt-test-1",
                    "platform": "youtube",
                    "url": "https://youtu.be/abc123",
                }),
            )

            class FakeClient:
                def __init__(self):
                    self.edits = []

                async def iter_messages(self, *_args, **_kwargs):
                    yield req_msg

                async def edit_message(self, _peer, msg_id, text):
                    self.edits.append((msg_id, json.loads(text)))

            client = FakeClient()
            calls = []

            async def fake_run(command, _env, _updating, on_event=None, timeout=3600):
                calls.append(command)
                if len(calls) == 1:
                    return 1, "ERROR: ffmpeg not installed"
                target_dir = Path(command[command.index("-P") + 1])
                out = target_dir / "Sample [abc123].mp4"
                out.write_bytes(b"mp4-content-12345")
                if on_event:
                    on_event(("file", None, out.name))
                    on_event(("progress", 45, "45% · at 3.2MiB/s · ETA 00:02"))
                    on_event(("progress", 100, "100%"))
                return 0, "done"

            uploaded = []

            async def fake_upload(_client, _db, _media, _manifests, path, _updating, initial=None, history=None, progress=None):
                self.assertIsNotNone(initial)
                self.assertIsNotNone(progress)
                progress.start(path, path.stat().st_size)
                progress.display("Uploaded 1/1", path.stat().st_size, force=True)
                uploaded.append(path.name)

            with patch.object(backup, "find_cli", side_effect=lambda name, _e=None: "/usr/bin/yt-dlp" if name == "yt-dlp" else None), \
                    patch.object(backup, "run_maintenance_command", AsyncMock(return_value=(0, "ok"))), \
                    patch.object(backup, "run_downloader_with_progress", fake_run), \
                    patch.object(backup, "upload_file", fake_upload):
                await backup.process_video_tasks(
                    client, "TASK", "Bin", "JSON", db, root, lambda: False,
                    force=True, notifier=FakeNotifier(),
                )
            db.close()

            self.assertEqual(len(calls), 2)
            self.assertEqual(uploaded, ["Sample [abc123].mp4"])
            completed = json.loads((root / "completed.json").read_text(encoding="utf-8"))
            self.assertEqual(completed[0]["status"], "completed")
            self.assertEqual(completed[0]["files"], ["Sample [abc123].mp4"])
            self.assertFalse((root / "video-downloads" / "yt-test-1").exists())
            titles = [title for _tag, title, _pct in events]
            self.assertTrue(any("New YouTube video came in to download" in t for t in titles))
            self.assertTrue(any("Downloading YouTube video · 45%" in t for t in titles))
            self.assertTrue(any("Uploading YouTube video · 100%" in t for t in titles))
            self.assertTrue(any("YouTube video downloaded & backed up" in t for t in titles))

    async def test_ensure_video_tools_ready_auto_injects_chrome_cookies_and_upgrades(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ran = []

            async def fake_maint(cmd, _env, timeout=240):
                ran.append(cmd)
                return 0, "ok"

            bins = {"pipx": "/usr/bin/pipx", "yt-dlp": "/home/u/.local/bin/yt-dlp", "gallery-dl": "/home/u/.local/bin/gallery-dl"}
            with patch.object(backup, "find_cli", side_effect=lambda name, _e=None: bins.get(name)), \
                    patch.object(backup, "run_maintenance_command", fake_maint):
                changed = await backup.ensure_video_tools_ready(root, {"PATH": "/usr/bin"})
                self.assertTrue(changed)
                self.assertEqual(ran, [
                    ["/usr/bin/pipx", "inject", "yt-dlp", "secretstorage", "pycryptodomex"],
                    ["/usr/bin/pipx", "inject", "gallery-dl", "secretstorage", "pycryptodomex"],
                    ["/usr/bin/pipx", "upgrade", "yt-dlp"],
                    ["/usr/bin/pipx", "upgrade", "gallery-dl"],
                ])
                # Second call immediately after should be a fast no-op.
                ran.clear()
                changed_again = await backup.ensure_video_tools_ready(root, {"PATH": "/usr/bin"})
                self.assertFalse(changed_again)
                self.assertEqual(ran, [])


if __name__ == "__main__":
    unittest.main()
