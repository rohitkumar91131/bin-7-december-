"""Build a deterministic, directly executable ZIP. Run in a clean release env."""
import hashlib
import json
import zipfile
from importlib.metadata import distribution
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "tools/uploader"
PUBLIC = ROOT / "public"


def build():
    output = PUBLIC / "bean-uploader.zip"
    files = {name: (SOURCE / name).read_bytes() for name in
             ("__main__.py", "backup.py", "web_picker.py", "previews.py", "file_cards.py", "mongo_sync.py", "README.md", "bean-uploader.service", "bean-mongo-sync.service", "bean-mongo-sync.timer", "VERSION", "requirements.txt")}
    for line in files["requirements.txt"].decode().splitlines():
        name, version = line.split("==")
        package = distribution(name)
        if package.version != version:
            raise ValueError(f"Install {line} before building")
        for entry in package.files:
            if entry.name.lower().startswith("license"):
                target = f"licenses/{name}/{entry.name}"
            elif entry.suffix == ".py" and not entry.parts[0].endswith((".dist-info", ".egg-info")):
                target = entry.as_posix()
            else:
                continue
            files[target] = entry.locate().read_bytes()
        if not any(k.startswith(f"licenses/{name}/") for k in files):
            raise ValueError(f"Missing license for {name}")
    with zipfile.ZipFile(output, "w") as archive:
        for name, data in sorted(files.items()):
            archive.writestr(zipfile.ZipInfo(name), data, zipfile.ZIP_DEFLATED, 9)
    release = dict(version=int(files["VERSION"]), sha256=hashlib.sha256(output.read_bytes()).hexdigest())
    (PUBLIC / "uploader-release.json").write_text(json.dumps(release, indent=2) + "\n")
    print(release)


if __name__ == "__main__":
    build()
