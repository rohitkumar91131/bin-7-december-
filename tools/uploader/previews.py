"""Local preview generation. Never run HTML scripts or load linked resources."""
import csv
import file_cards
import html
import io
from itertools import islice
import math
import subprocess
import tempfile
import textwrap
from html.parser import HTMLParser
from pathlib import Path

IMAGES = set("jpg jpeg png webp gif bmp tif tiff avif heic heif jpe ico jxl psd".split())
VIDEOS = set("mp4 mov mkv webm avi m4v 3gp mpeg mpg ts m2ts flv wmv ogv".split())
TEXT = set("html htm xhtml".split())
# Limit FFmpeg to local media demuxers. In particular, exclude playlists and concat.
INPUT = ["-protocol_whitelist", "file", "-format_whitelist",
         "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,asf,ogg,"
         "image2,jpeg_pipe,mjpeg,png_pipe,webp_pipe,bmp_pipe,tiff_pipe,gif,ico,jpegxl_pipe,psd_pipe,mp3,wav,flac,aac"]


class PageText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hidden = 0
        self.lines = []

    def handle_starttag(self, tag, attrs):
        if tag in ("style", "script", "template", "noscript"):
            self.hidden += 1

    def handle_endtag(self, tag):
        if self.hidden and tag in ("style", "script", "template", "noscript"):
            self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden:
            self.lines.append(data)


def text_card(path, ext):
    with path.open("rb") as source:
        text = source.read(65536).decode("utf-8", "replace")
    is_html = ext in ("html", "htm", "xhtml")
    if is_html:
        page = PageText()
        page.feed(text)
        text = " ".join(page.lines)
    text = " ".join(text.split())
    text = "".join(c for c in text if c.isprintable()) or path.name
    lines = textwrap.wrap(text[:1200], 42)[:12]
    rows = "".join(f'<text x="28" y="{100 + n * 31}">{html.escape(line)}</text>'
                   for n, line in enumerate(lines))
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">'
           f'<rect width="640" height="480" fill="#fffaf0"/>'
           f'<text x="28" y="50" font-size="26" fill="#6546c9">{ext.upper()}</text>'
           f'<g font-family="monospace" font-size="22" fill="#212132">{rows}</g></svg>')
    return ("html_thumbnail" if is_html else "thumbnail", "svg", svg.encode())


def csv_card(path):
    with path.open("rb") as source:
        text = source.read(65536).decode("utf-8-sig", "replace")
    # Compare the first record with each delimiter, respecting quoted separators.
    def records(delimiter):
        return csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)

    try:
        delimiter = max(",;\t|", key=lambda sep: len(next(records(sep), [])))
        rows = list(islice((row[:3] for row in records(delimiter) if row), 7))
    except csv.Error:
        return text_card(path, "csv")
    width = 444 // max([1] + [len(row) for row in rows])
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" font-family="sans-serif">',
           '<rect width="480" height="480" fill="#f1f8f6"/>',
           '<text x="20" y="91" font-size="28" font-weight="bold" fill="#116751">CSV</text>']
    for index, row in enumerate(rows):
        y = 110 + index * 46
        bg = "#116751" if not index else ("#fff" if index % 2 else "#dcf0eb")
        fg = "#fff" if not index else "#152d29"
        for col, value in enumerate(row):
            x = 18 + col * width
            label = "".join(c for c in " ".join(value.split()) if c.isprintable())
            limit = (width - 16) // 12
            if len(label) > limit:
                label = label[:limit - 1] + "…"
            svg.append(f'<rect x="{x}" y="{y}" width="{width}" height="46" fill="{bg}" stroke="#cfdfd9"/>')
            svg.append(f'<text x="{x + 8}" y="{y + 30}" font-size="19" fill="{fg}">{html.escape(label)}</text>')
    svg.append("</svg>")
    return "csv_thumbnail", "svg", "".join(svg).encode()


def run(*args):
    return subprocess.run(args, check=True, timeout=60, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout


def generate(path):
    ext = path.suffix.lower()[1:]
    if ext in IMAGES and path.stat().st_size <= 64 * 1024 * 1024:
        # Pillow also handles the first frame of animated WebP stickers.
        try:
            from PIL import Image, ImageOps
            try:
                image = Image.open(path)
            except Image.DecompressionBombError as error:
                raise ValueError("Image exceeds preview size limit") from error
            with image:
                if image.width * image.height <= 32_000_000:
                    image.thumbnail((640, 640))
                    out = io.BytesIO()
                    ImageOps.exif_transpose(image).convert("RGBA").save(out, format="WEBP", quality=86)
                    return [("thumbnail", "webp", out.getvalue())]
        except (ImportError, OSError, SyntaxError, KeyError):
            pass
    if ext == "csv":
        return [csv_card(path)]
    if ext in TEXT:
        return [text_card(path, ext)]
    if ext == "ts" and not file_cards.transport_stream(file_cards.read_start(path)):
        return [file_cards.generate_card(path, ext)]
    if ext not in IMAGES | VIDEOS | file_cards.AUDIO | {"pdf"}:
        return [file_cards.generate_card(path, ext)]
    with tempfile.TemporaryDirectory(prefix="bean-preview-") as folder:
        base = Path(folder) / "thumb"
        if ext == "pdf":
            run("pdftoppm", "-f", "1", "-l", "1", "-singlefile", "-scale-to", "640",
                "-png", str(path), str(base))
            return [("pdf_thumbnail", "png", base.with_suffix(".png").read_bytes())]

        if ext in file_cards.AUDIO:
            wave = base.with_suffix(".webp")
            run("ffmpeg", "-nostdin", "-v", "error", *INPUT, "-t", "60", "-i", str(path),
                "-filter_complex", "aformat=channel_layouts=mono,showwavespic=s=640x320:colors=0x72e4c2",
                "-frames:v", "1", str(wave))
            return [("thumbnail", "webp", wave.read_bytes())]
        video = ext in VIDEOS
        seek = []
        if video:
            duration = float(run("ffprobe", "-v", "error", *INPUT, "-show_entries",
                                 "format=duration", "-of", "csv=p=0", str(path)))
            if not math.isfinite(duration) or duration <= 0:
                raise ValueError("Unknown video duration")
            seek = ["-ss", f"{duration / 2:.6f}"]
        command = ["ffmpeg", "-nostdin", "-v", "error", *INPUT, *seek, "-i", str(path),
                   "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1"]
        still = base.with_suffix(".jpg")
        run(*command, "-frames:v", "1", "-vf", "scale=640:640:force_original_aspect_ratio=decrease",
            "-q:v", "4", str(still))
        results = [("thumbnail", "jpg", still.read_bytes())]
        if video:
            clip = base.with_suffix(".mp4")
            try:
                run(*command, "-t", "3", "-vf",
                    "fps=10,scale=420:420:force_original_aspect_ratio=decrease:force_divisible_by=2",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "28",
                    "-movflags", "+faststart", str(clip))
                if clip.stat().st_size > 1024:
                    results.append(("preview", "mp4", clip.read_bytes()))
            except (OSError, subprocess.SubprocessError):
                print(f"Clip unavailable for {path.name}. Using midpoint still.")
        return results
