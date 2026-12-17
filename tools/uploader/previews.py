"""Local preview generation. Never run HTML scripts or load linked resources."""
import html
import math
import subprocess
import tempfile
import textwrap
from html.parser import HTMLParser
from pathlib import Path

IMAGES = set("jpg jpeg png webp gif bmp tif tiff avif heic heif jpe ico jxl".split())
VIDEOS = set("mp4 mov mkv webm avi m4v 3gp mpeg mpg ts m2ts flv wmv ogv".split())
TEXT = set("html htm xhtml txt md csv json log xml".split())
# Limit FFmpeg to local media demuxers. In particular, exclude playlists and concat.
INPUT = ["-protocol_whitelist", "file", "-format_whitelist",
         "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,asf,ogg,"
         "image2,jpeg_pipe,mjpeg,png_pipe,webp_pipe,bmp_pipe,tiff_pipe,gif,ico,jpegxl_pipe"]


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


def run(*args):
    return subprocess.run(args, check=True, timeout=60, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout


def generate(path):
    ext = path.suffix.lower()[1:]
    if ext in TEXT:
        return [text_card(path, ext)]
    if ext not in IMAGES | VIDEOS | {"pdf"}:
        return []
    with tempfile.TemporaryDirectory(prefix="bean-preview-") as folder:
        base = Path(folder) / "thumb"
        if ext == "pdf":
            run("pdftoppm", "-f", "1", "-l", "1", "-singlefile", "-scale-to", "640",
                "-png", str(path), str(base))
            return [("pdf_thumbnail", "png", base.with_suffix(".png").read_bytes())]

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
