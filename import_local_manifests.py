"""One-time bulk import from the existing local backup manifest folder."""
import json
import os
from pathlib import Path

from dotenv import load_dotenv
from manifest_sync import get_client, rows_from_manifest

load_dotenv()
FOLDER = Path(os.getenv("MANIFEST_DIR", "/home/rohit-kumar/telegram-backup/manifests")).expanduser()


def main():
    if not FOLDER.is_dir():
        raise SystemExit(f"Manifest folder not found: {FOLDER}")
    batches, files, parts, assets = {}, {}, {}, {}
    errors = []
    manifests = sorted(FOLDER.glob("*.json"))
    for path in manifests:
        try:
            obj = json.loads(path.read_text(encoding="utf-8"))
            b, f, p, a = rows_from_manifest(obj, path.name, None, None)
            batches.update({row["batch_id"]: row for row in b})
            files.update({row["file_id"]: row for row in f})
            parts.update({row["part_id"]: row for row in p})
            assets.update({row["asset_id"]: row for row in a})
        except Exception as exc:
            errors.append(f"{path.name}: {exc}")

    db = get_client()
    for table, rows in (("backup_batches", list(batches.values())),
                        ("backup_files", list(files.values())),
                        ("backup_parts", list(parts.values())),
                        ("backup_assets", list(assets.values()))):
        for offset in range(0, len(rows), 100):
            db.table(table).upsert(rows[offset:offset + 100]).execute()

    print(f"Read {len(manifests)} manifests")
    print(f"Imported {len(batches)} batches, {len(files)} files, {len(parts)} parts, {len(assets)} assets")
    if errors:
        print(f"Skipped {len(errors)} invalid manifests:")
        for error in errors[:20]:
            print(f"  {error}")


if __name__ == "__main__":
    main()
