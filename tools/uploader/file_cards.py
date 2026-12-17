"""Bounded local previews. No execution, network requests or archive extraction."""
import html
import io
import json
import re
import sqlite3
import struct
import subprocess
import textwrap
import zipfile
import zlib
from contextlib import closing
from xml.etree import ElementTree as ET

CODE = set("""ts tsx js jsx mjs cjs mts cts vue svelte py pyw rb rs go java kt kts swift scala
c h cpp cc cxx hpp cs fs asm php dart lua r pl sh bash zsh fish ps1 bat cmd sql graphql
css scss sass less yaml yml toml ini cfg conf properties json jsonl xml svg md mdx txt log
rst tex diff patch gradle lock env dockerfile makefile ipynb map srt vtt""".split())
ZIPS = set("zip apk jar epub docx pptx xlsx odt ods odp".split())
AUDIO = set("mp3 aac m4a wav ogg opus flac wma".split())
TOKEN = re.compile(r"""(//.*|\#.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:const|class|import|export|default|from|return|function|def|let|var|async|await|if|else|for|in|new|true|false|null|type|interface|public|private|static|void|int|string|number|bool|extends|package|fn|use|impl)\b|\b\d+\b)""")


def read_start(path):
    with path.open("rb") as stream:
        return stream.read(65536)


def transport_stream(data):
    return any(len(data) > start + 376 and all(data[start + n * 188] == 71 for n in range(3))
               for start in (0, 4))


def checked_zip(path):
    # Reject very large central directories before loading a listing into memory.
    with path.open("rb") as f:
        f.seek(max(0, path.stat().st_size - 65557))
        tail = f.read()
    end = tail.rfind(b"PK\x05\x06")
    if end < 0 or int.from_bytes(tail[end+12:end+16], "little") > 8_000_000:
        raise ValueError("Archive too large")
    return zipfile.ZipFile(path)


def apk_icon(path):
    with checked_zip(path) as archive:
        candidates = [item for item in archive.infolist() if not item.flag_bits & 1 and
                      item.file_size <= 512 * 1024 and re.fullmatch(
                          r"res/(mipmap|drawable)[^/]*/(ic_launcher|app_icon|icon)\.(png|webp)", item.filename)]
        for item in sorted(candidates, key=lambda x: x.file_size, reverse=True)[:3]:
            data = archive.read(item)
            if data.startswith(b"\x89PNG\r\n\x1a\n") or data[8:12] == b"WEBP":
                return "thumbnail", item.filename.rsplit(".", 1)[1], data


def archive_lines(path, ext):
    with checked_zip(path) as archive:
        def xml(name):
            with archive.open(name) as stream:
                data = stream.read(2_000_001)
            if len(data) > 2_000_000 or b"<!DOCTYPE" in data.upper():
                raise ValueError("Unsupported XML")
            return ET.fromstring(data)

        names = archive.namelist()
        if ext == "xlsx" and "xl/worksheets/sheet1.xml" in names:
            strings = ["".join(item.itertext()) for item in xml("xl/sharedStrings.xml")] if "xl/sharedStrings.xml" in names else []
            lines = []
            for row in xml("xl/worksheets/sheet1.xml").iterfind(".//{*}row"):
                cells = []
                for cell in row[:5]:
                    value = "".join(cell.itertext())
                    if cell.get("t") == "s" and value.isdigit() and int(value) < len(strings):
                        value = strings[int(value)]
                    cells.append(value[:20])
                lines.append("  |  ".join(cells))
                if len(lines) >= 12:
                    break
            return lines
        part = {"docx": "word/document.xml", "pptx": "ppt/slides/slide1.xml",
                "odt": "content.xml", "ods": "content.xml", "odp": "content.xml"}.get(ext)
        if part in names:
            return ["".join(p.itertext()) for p in xml(part).iterfind(".//{*}p")][:20]
        return [f"{len(names)} entries", *names[:12]]


def content(path, ext):
    if ext in ZIPS:
        return archive_lines(path, ext)
    if ext in ("db", "sqlite", "sqlite3") and read_start(path).startswith(b"SQLite format 3"):
        with closing(sqlite3.connect(path.absolute().as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            db.execute("PRAGMA trusted_schema=OFF")
            return ["Tables and views", *[r[0] for r in db.execute(
                "SELECT name FROM sqlite_master WHERE type IN ('table','view') LIMIT 12")]]
    if ext in ("7z", "rar"):
        listing = subprocess.run(["7z", "l", "-ba", "--", str(path.absolute())], stdin=subprocess.DEVNULL,
                                 capture_output=True, timeout=10, check=True)
        return listing.stdout.decode("utf8", "replace").splitlines()[:12]
    data = read_start(path)
    if b"\x00" in data or ext == "bin":
        return []
    text = data.decode("utf-8-sig", "replace")
    if text.count("\ufffd") > len(text) / 100:
        return []
    if ext == "json":
        try:
            text = json.dumps(json.loads(text), indent=2, ensure_ascii=False)
        except (ValueError, RecursionError):
            pass
    return text.expandtabs(2).splitlines()[:24]


def card(path, ext, lines):
    """Use WebP where Pillow is available, otherwise a self-contained SVG."""
    rows = []
    for line in lines:
        clean = "".join(c for c in line[:520] if c.isprintable())
        rows.extend(textwrap.wrap(clean, 42, drop_whitespace=False) or [""])
        if len(rows) >= 13:
            break
    if not any(rows):
        rows = ["File details", path.name, f"{path.stat().st_size:,} bytes"]
    labels = [(36, 102, 24, "#72e4c2", (ext or "FILE").upper()[:12]),
              (36, 146, 25, "#f0f3ff", path.name[:36])]
    for index, row in enumerate(rows[:13]):
        x, y = 36, 202 + index * 31
        for i, token in enumerate(TOKEN.split(row)):
            if not token:
                continue
            color = "#d5def2"
            if i % 2 and ext in CODE:
                color = ("#95a6bb" if token.startswith(("#", "//")) else
                         "#a7e6a2" if token[0] in "'\"" else "#ffc37a" if token.isdigit() else "#c79bff")
            labels.append((x, y, 21, color, token))
            x += 13 * len(token)
    labels = [(x, y, size, color, "".join(c for c in s if c.isprintable())) for x, y, size, color, s in labels]
    if all(s.isascii() for *_, s in labels):
        try:
            from PIL import Image, ImageDraw, ImageFont
            image = Image.new("RGB", (640, 640), "#101827")
            draw = ImageDraw.Draw(image)
            fonts = {n: ImageFont.truetype("DejaVuSansMono.ttf", n) for n in (21, 24, 25)}
            for x, y, size, color, text in labels:
                draw.text((x, y), text, fill=color, font=fonts[size], anchor="ls")
            output = io.BytesIO()
            image.save(output, "WEBP", quality=88)
            return "thumbnail", "webp", output.getvalue()
        except (ImportError, OSError, ValueError, KeyError):
            pass
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" font-family="monospace" xml:space="preserve">',
           '<rect width="640" height="640" fill="#101827"/>']
    for x, y, size, color, text in labels:
        svg.append(f'<text x="{x}" y="{y}" font-size="{size}" fill="{color}">{html.escape(text)}</text>')
    return "thumbnail", "svg", ("".join(svg) + "</svg>").encode()


def generate_card(path, ext):
    try:
        if ext == "apk":
            icon = apk_icon(path)
            if icon:
                return icon
        lines = content(path, ext)
    except (OSError, ValueError, RuntimeError, KeyError, EOFError, ET.ParseError, zipfile.BadZipFile, zlib.error, struct.error,
            sqlite3.Error, subprocess.SubprocessError):
        lines = []
    return card(path, ext, lines)
