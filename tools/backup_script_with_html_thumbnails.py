#!/usr/bin/env python3
import asyncio, hashlib, html, json, os, re, shutil, signal, sqlite3, subprocess, tempfile, time
from pathlib import Path
from datetime import datetime, timezone
from html.parser import HTMLParser
from telethon import TelegramClient
from telethon.errors import FloodWaitError
from telethon.tl.types import DocumentAttributeFilename

HOME=Path.home()
ROOT=HOME/'telegram-backup'
SCAN_FOLDERS=('Downloads','Desktop','Documents','Pictures','Videos','Music','BackupSource')
SOURCE=tuple(HOME/name for name in SCAN_FOLDERS)
DELETE_ROOT=HOME/'BackupSource'
BIN=-1005959711219
JSON_CHAT=-1005818508537
PART_SIZE=10*1024*1024
BATCH_SIZE=None  # DESKTOP_UNLIMITED_V4
SCAN_SECONDS=60
CYCLE_SECONDS=25*3600
DB=ROOT/'data/ubuntu_allfolders.sqlite3'
SKIP_DIRS={'.cache','.config','.local','.mozilla','.thunderbird','.ssh','.gnupg','.git','.venv','venv','node_modules','__pycache__','.npm','.rustup','.cargo','.var','.steam','snap','.Trash-1000','Trash','lost+found'}
SKIP_PREFIXES=('/proc/','/sys/','/dev/','/run/')
IMAGES={'.jpg','.jpeg','.png','.webp','.gif','.bmp','.tif','.tiff','.heic','.heif','.avif'}
VIDEOS={'.mp4','.mkv','.mov','.avi','.webm','.3gp','.m4v','.mpeg','.mpg','.ts'}
PDFS={'.pdf'}
STOP=False

def utc():return datetime.now(timezone.utc).isoformat()
def stable(*v):return hashlib.sha256(json.dumps(v,ensure_ascii=False).encode()).hexdigest()[:32]
def sha256(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()
def credentials():
    p=HOME/'.config/telegram-backup/credentials'
    cfg=dict(s.strip().split('=',1) for s in p.read_text().splitlines() if '=' in s and not s.lstrip().startswith('#'))
    return int(cfg['API_ID']),cfg['API_HASH']
def database():
    DB.parent.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(DB)
    db.execute('PRAGMA journal_mode=WAL')
    db.executescript('''
    CREATE TABLE IF NOT EXISTS parts(part_id TEXT PRIMARY KEY,path TEXT,size INTEGER,mtime_ns INTEGER,idx INTEGER,total INTEGER,bytes INTEGER,sha256 TEXT,msg_id INTEGER,batch INTEGER);
    CREATE TABLE IF NOT EXISTS assets(asset_id TEXT PRIMARY KEY,path TEXT,size INTEGER,mtime_ns INTEGER,kind TEXT,bytes INTEGER,sha256 TEXT,msg_id INTEGER,batch INTEGER);
    CREATE TABLE IF NOT EXISTS batches(batch INTEGER PRIMARY KEY,json_msg_id INTEGER,created_at TEXT);
    CREATE TABLE IF NOT EXISTS completed(path TEXT,size INTEGER,mtime_ns INTEGER,deleted INTEGER DEFAULT 0,PRIMARY KEY(path,size,mtime_ns));
    ''')
    db.commit();return db

def files():
    for root in SOURCE:
        if not root.is_dir() or root.is_symlink():
            continue
        for base,dirs,names in os.walk(root,topdown=True,followlinks=False):
            basepath=Path(base)
            dirs[:]=sorted(d for d in dirs if not d.startswith('.') and d not in SKIP_DIRS and not (basepath/d).is_symlink())
            for name in sorted(names):
                if name.startswith('.'):continue
                p=basepath/name
                try:
                    if p.is_symlink() or not p.is_file():continue
                    st=p.stat()
                    if st.st_size>0:yield p,st.st_size,st.st_mtime_ns
                except OSError:continue

def batch(db):
    row=db.execute('SELECT batch FROM batches WHERE json_msg_id IS NULL ORDER BY batch LIMIT 1').fetchone()
    if row:return row[0]
    n=db.execute('SELECT COALESCE(MAX(batch),0)+1 FROM batches').fetchone()[0]
    db.execute('INSERT INTO batches VALUES(?,NULL,?)',(n,utc()));db.commit();return n

def used(db,b):
    a=db.execute('SELECT COALESCE(SUM(bytes),0) FROM parts WHERE batch=?',(b,)).fetchone()[0]
    c=db.execute('SELECT COALESCE(SUM(bytes),0) FROM assets WHERE batch=?',(b,)).fetchone()[0]
    return a+c

async def send_original(client, source, chunk, filename, caption, number, total):
    # A private, locked marker distinguishes a live send from a stale file after a crash.
    marker = None
    try:
        try:
            import fcntl
            marker = tempfile.NamedTemporaryFile(dir=ROOT, prefix=".sending-", suffix=".json")
            marker.write(json.dumps(f"{source.absolute()} | Part {number}/{total}").encode())
            marker.flush()
            fcntl.flock(marker, fcntl.LOCK_EX)
        except (OSError, ImportError):
            pass
        return await client.send_file(BIN, str(chunk), force_document=True,
                                      attributes=[DocumentAttributeFilename(file_name=filename)],
                                      caption=caption)
    finally:
        if marker:
            marker.close()


async def retry(label,fn):
    attempt=0
    while True:
        try:return await fn()
        except asyncio.CancelledError:raise
        except FloodWaitError as e:delay=e.seconds+2
        except Exception as e:
            attempt+=1;delay=min(300,5*2**min(attempt-1,6))
            print(f'RETRY {label}: {type(e).__name__}: {e}; {delay}s',flush=True)
        await asyncio.sleep(delay)

def make_manifest(db,b):
    parts=[]
    for pid,path,size,mtime,idx,total,n,sha,msg in db.execute('SELECT part_id,path,size,mtime_ns,idx,total,bytes,sha256,msg_id FROM parts WHERE batch=? ORDER BY rowid',(b,)):
        parts.append(dict(part_id=pid,path=path,original_size=size,mtime_ns=mtime,part_number=idx+1,total_parts=total,size_bytes=n,sha256=sha,telegram_message_id=msg,previous_part=stable(path,size,mtime,idx-1) if idx else None,next_part=stable(path,size,mtime,idx+1) if idx+1<total else None))
    assets=[]
    for aid,path,size,mtime,kind,n,sha,msg in db.execute('SELECT asset_id,path,size,mtime_ns,kind,bytes,sha256,msg_id FROM assets WHERE batch=? ORDER BY rowid',(b,)):
        assets.append(dict(asset_id=aid,path=path,original_size=size,mtime_ns=mtime,kind=kind,size_bytes=n,sha256=sha,telegram_message_id=msg))
    return dict(schema='ubuntu-linked-backup-v1',batch_id=b,generated_at=utc(),bin_chat_id=BIN,chunk_size_bytes=PART_SIZE,batch_limit_bytes=BATCH_SIZE,uploaded_bytes=used(db,b),parts=parts,assets=assets)

async def finalize(client,db,b):
    if not used(db,b):return
    folder=ROOT/'manifests';folder.mkdir(parents=True,exist_ok=True)
    path=folder/f'laptop - batch_{b:06d}.json'
    path.write_text(json.dumps(make_manifest(db,b),ensure_ascii=False,indent=2))
    msg=await retry('JSON',lambda:client.send_file(JSON_CHAT,str(path),force_document=True,caption=f'Laptop backup - batch {b}'))
    db.execute('UPDATE batches SET json_msg_id=? WHERE batch=?',(msg.id,b));db.commit()
    print(f'JSON CONFIRMED batch={b} message={msg.id}',flush=True)


async def room(client,db,n):
    return batch(db)


def make_chunk(p,idx,size):
    folder=ROOT/'chunks';folder.mkdir(parents=True,exist_ok=True)
    fd,name=tempfile.mkstemp(prefix='part_',suffix='.bin',dir=folder)
    try:
        with os.fdopen(fd,'wb') as out,p.open('rb') as src:
            src.seek(idx*PART_SIZE)
            remain=min(PART_SIZE,size-idx*PART_SIZE)
            while remain:
                data=src.read(min(remain,1024*1024))
                if not data:raise IOError('Unexpected EOF')
                out.write(data);remain-=len(data)
        return Path(name)
    except BaseException:
        Path(name).unlink(missing_ok=True);raise


def run_command(cmd, timeout=180):
    result = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout
    )
    if result.returncode != 0:
        raise RuntimeError(
            result.stderr.decode(errors='replace')[-500:]
        )
    return result.stdout


def make_webp(src, out, check_blank=False):
    helper = """
import sys
from PIL import Image

im = Image.open(sys.argv[1]).convert('RGBA')
bg = Image.new('RGBA', im.size, 'white')
bg.alpha_composite(im)
im = bg.convert('RGB')

if sys.argv[3] == '1':
    hist = im.convert('L').histogram()
    total = im.width * im.height
    dark = sum(hist[:245])

    if dark / total < 0.001:
        sys.exit(10)

im.thumbnail((640, 640), Image.Resampling.LANCZOS
             if hasattr(Image, 'Resampling')
             else Image.LANCZOS)

im.save(sys.argv[2], 'WEBP', quality=80)
"""

    result = subprocess.run(
        ['/usr/bin/python3', '-c', helper,
         str(src), str(out),
         '1' if check_blank else '0'],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=60
    )

    if result.returncode == 10:
        return False

    if result.returncode != 0:
        raise RuntimeError(
            result.stderr.decode(errors='replace')
        )

    return True


def pdf_icon(out):
    helper = """
import sys
from PIL import Image, ImageDraw

im = Image.new('RGB', (320, 320), 'white')
d = ImageDraw.Draw(im)

d.rounded_rectangle(
    (65, 25, 255, 295),
    radius=20,
    fill='#eeeeee',
    outline='#cccccc',
    width=3
)

d.rounded_rectangle(
    (40, 125, 280, 210),
    radius=12,
    fill='#c62828'
)

label = Image.new('RGB', (60, 22), '#c62828')
ld = ImageDraw.Draw(label)
ld.text((20, 5), 'PDF', fill='white')
label = label.resize((180, 66))
im.paste(label, (70, 135))

im.save(sys.argv[1], 'WEBP', quality=85)
"""
    run_command(
        ['/usr/bin/python3', '-c', helper, str(out)]
    )


class SafeHTMLPreview(HTMLParser):
    """Keep static HTML/CSS for screenshots while removing active/external content."""

    VOID = {'area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'}
    DROP_CONTENT = {'script','iframe','frame','frameset','object','embed','applet','noscript'}
    URL_ATTRIBUTES = {'src','srcset','href','poster','action','formaction','cite','background','xlink:href'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.output=[]
        self.drop_stack=[]
        self.open_tags=[]

    def handle_starttag(self, tag, attrs):
        tag=tag.lower()
        if self.drop_stack:
            if tag in self.DROP_CONTENT:self.drop_stack.append(tag)
            return
        if tag in self.DROP_CONTENT:
            if tag not in self.VOID:self.drop_stack.append(tag)
            return
        if tag == 'link':return
        if tag == 'meta' and any(k and k.lower() == 'http-equiv' and v and v.lower() == 'refresh' for k,v in attrs):return
        safe=[]
        for key,value in attrs:
            if not key:continue
            key=key.lower()
            if key.startswith('on') or key in {'srcdoc','integrity','crossorigin'}:continue
            if key in self.URL_ATTRIBUTES:
                if key == 'src' and tag == 'img' and value and re.match(r'^data:image/(png|jpeg|gif|webp);base64,',value,re.I):
                    safe.append((key,value))
                elif value and value.lstrip().startswith('#') and key in {'href','xlink:href'}:
                    safe.append((key,value))
                continue
            if key == 'style':
                value=re.sub(r'@import[^;]*;?','',value,flags=re.I)
                value=re.sub(r'url\s*\([^)]*\)','none',value,flags=re.I)
            safe.append((key,value))
        attrs_text=''.join(f' {k}="{html.escape(str(v or ""),quote=True)}"' for k,v in safe)
        self.output.append(f'<{tag}{attrs_text}>')
        if tag not in self.VOID:self.open_tags.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag,attrs)
        if tag.lower() not in self.VOID:self.handle_endtag(tag)

    def handle_endtag(self, tag):
        tag=tag.lower()
        if self.drop_stack:
            if tag == self.drop_stack[-1]:self.drop_stack.pop()
            return
        if tag in self.open_tags:
            while self.open_tags:
                current=self.open_tags.pop()
                self.output.append(f'</{current}>')
                if current == tag:break

    def handle_data(self, data):
        if self.drop_stack:return
        if self.open_tags and self.open_tags[-1] == 'style':
            data=re.sub(r'@import[^;]*;?','',data,flags=re.I)
            data=re.sub(r'url\s*\([^)]*\)','none',data,flags=re.I)
            self.output.append(data)
        else:
            self.output.append(html.escape(data))

    def handle_decl(self, decl):
        if not self.drop_stack:self.output.append(f'<!{decl}>')

    def handle_comment(self, data):
        return

    def document(self, source):
        self.feed(source)
        self.close()
        while self.open_tags:
            self.output.append(f'</{self.open_tags.pop()}>')
        body=''.join(self.output)
        csp='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; font-src data:; script-src \'none\';">'
        default_style='<meta charset="utf-8"><style>html,body{margin:0;min-height:100%;overflow:hidden}body{font-family:Arial,sans-serif}</style>'
        lowered=body.lower()
        head_start=lowered.find('<head')
        if head_start >= 0:
            head_end=body.find('>',head_start)+1
            body=body[:head_end]+csp+default_style+body[head_end:]
        else:
            html_start=lowered.find('<html')
            if html_start >= 0:
                html_end=body.find('>',html_start)+1
                body=body[:html_end]+'<head>'+csp+default_style+'</head>'+body[html_end:]
            else:
                body='<!doctype html><html><head>'+csp+default_style+'</head><body>'+body+'</body></html>'
        return body


def html_thumbnail(p,out):
    browsers=('chromium','chromium-browser','google-chrome','google-chrome-stable','chrome')
    browser=next((shutil.which(name) for name in browsers if shutil.which(name)),None)
    if not browser:raise RuntimeError('No Chromium or Chrome browser is installed for HTML thumbnails')
    print(f'HTML thumbnail rendering: {p.name}',flush=True)
    source=p.read_text(encoding='utf-8',errors='replace')
    safe=SafeHTMLPreview().document(source)
    with tempfile.TemporaryDirectory(prefix='bean-html-thumb-') as tmp:
        tmpdir=Path(tmp)
        html_path=tmpdir/'preview.html'
        png_path=tmpdir/'preview.png'
        profile=tmpdir/'profile'
        html_path.write_text(safe,encoding='utf-8')
        run_command([
            browser,'--headless','--disable-gpu','--disable-dev-shm-usage',
            '--disable-background-networking','--disable-extensions','--disable-sync',
            '--no-first-run','--no-default-browser-check','--hide-scrollbars',
            '--window-size=640,640',f'--user-data-dir={profile}',
            f'--screenshot={png_path}',html_path.as_uri()
        ],timeout=60)
        if not png_path.is_file() or png_path.stat().st_size == 0:
            raise RuntimeError('Chromium did not produce an HTML screenshot')
        make_webp(png_path,out)
        print(f'HTML thumbnail rendered: {p.name}',flush=True)


def encode(p, out, kind):

    if kind == 'html_thumbnail':
        html_thumbnail(p,out)
        return

    # PDF: first non-blank page among first 10 pages.
    if kind == 'pdf_thumbnail':

        info = run_command(
            ['pdfinfo', str(p)]
        ).decode(errors='replace')

        pages = next(
            int(line.split(':', 1)[1].strip())
            for line in info.splitlines()
            if line.startswith('Pages:')
        )

        with tempfile.TemporaryDirectory() as tmp:
            prefix = Path(tmp) / 'page'
            png = prefix.with_suffix('.png')

            for page in range(1, min(pages, 10) + 1):

                png.unlink(missing_ok=True)

                run_command([
                    'pdftoppm',
                    '-f', str(page),
                    '-l', str(page),
                    '-singlefile',
                    '-scale-to', '640',
                    '-png',
                    str(p), str(prefix)
                ])

                if make_webp(png, out, True):
                    print(
                        f'PDF thumbnail: page {page} | {p.name}',
                        flush=True
                    )
                    return

                print(
                    f'PDF blank page {page}: {p.name}',
                    flush=True
                )

        pdf_icon(out)
        print(f'PDF icon fallback: {p.name}', flush=True)
        return

    # Dedicated AVIF decoder.
    if kind == 'thumbnail' and p.suffix.lower() == '.avif':

        with tempfile.TemporaryDirectory() as tmp:
            png = Path(tmp) / 'avif.png'

            run_command([
                'avifdec', str(p), str(png)
            ])

            make_webp(png, out)

        print(f'AVIF thumbnail generated: {p.name}', flush=True)
        return

    # Existing image and video thumbnails.
    if kind == 'thumbnail':

        cmd = [
            'ffmpeg', '-nostdin', '-hide_banner',
            '-loglevel', 'error', '-y',
            '-i', str(p),
            '-frames:v', '1',
            '-vf',
            'scale=320:320:force_original_aspect_ratio=decrease',
            '-c:v', 'libwebp',
            '-quality', '35',
            str(out)
        ]

    else:

        cmd = [
            'ffmpeg', '-nostdin', '-hide_banner',
            '-loglevel', 'error', '-y',
            '-i', str(p),
            '-t', '3', '-an',
            '-vf',
            'scale=320:-2:force_original_aspect_ratio=decrease',
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-crf', '38',
            '-movflags', '+faststart',
            str(out)
        ]

    run_command(cmd)

    if not out.exists() or out.stat().st_size == 0:
        raise RuntimeError('Empty asset')



def fallback_thumbnail(p, out, kind, error):

    locked = (
        "password" in str(error).lower()
        or "encrypted" in str(error).lower()
    )

    label = (
        "PDF" if kind == "pdf_thumbnail"
        else "HTML" if kind == "html_thumbnail"
        else "VIDEO" if p.suffix.lower() in VIDEOS
        else "IMAGE"
    )

    helper = """
import sys
from PIL import Image, ImageDraw, ImageFont

dest, label, locked = sys.argv[1:4]

color = {
    "PDF": "#dc2626",
    "VIDEO": "#2563eb",
    "IMAGE": "#059669"
}.get(label, "#64748b")

im = Image.new("RGB", (640,640), "#f1f5f9")
d = ImageDraw.Draw(im)

d.rounded_rectangle(
    (140,60,500,570),
    radius=30,
    fill="white",
    outline=color,
    width=5
)

d.rounded_rectangle(
    (100,220,540,350),
    radius=20,
    fill=color
)

def center(text,y,size,fill):
    try:
        font = ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            size
        )
    except Exception:
        font = ImageFont.load_default()

    d.text(
        (320,y),text,
        font=font,
        fill=fill,
        anchor="mm"
    )

center(label,285,64,"white")

if locked == "1":

    d.arc(
        (280,375,360,460),
        180,360,
        fill="#374151",
        width=12
    )

    d.rounded_rectangle(
        (265,415,375,485),
        radius=10,
        fill="#374151"
    )

    center("LOCKED",525,30,"#374151")

else:
    center("!",425,100,color)
    center("PREVIEW UNAVAILABLE",515,24,"#374151")

im.save(dest,"WEBP",quality=85)
"""

    run_command([
        "/usr/bin/python3",
        "-c",
        helper,
        str(out),
        label,
        "1" if locked else "0"
    ])


def save_preview_failure(db,aid,error):

    db.execute("""
        CREATE TABLE IF NOT EXISTS preview_failures(
            asset_id TEXT PRIMARY KEY,
            error TEXT,
            created_at TEXT
        )
    """)

    db.execute(
        "INSERT OR REPLACE INTO preview_failures VALUES(?,?,?)",
        (aid,str(error)[-1000:],utc())
    )

    db.commit()


async def asset(client,db,p,rel,size,mtime,kind):
    aid=stable('asset',rel,size,mtime,kind+'.pdf-v2' if kind=='pdf_thumbnail' else kind)
    if db.execute('SELECT 1 FROM assets WHERE asset_id=?',(aid,)).fetchone():return

    db.execute("""
        CREATE TABLE IF NOT EXISTS preview_failures(
            asset_id TEXT PRIMARY KEY,
            error TEXT,
            created_at TEXT
        )
    """)

    if kind == 'preview' and db.execute(
        "SELECT 1 FROM preview_failures WHERE asset_id=?",
        (aid,)
    ).fetchone():
        return
    folder=ROOT/'previews';folder.mkdir(parents=True,exist_ok=True)
    ext='.webp' if kind in ('pdf_thumbnail','thumbnail','html_thumbnail') else '.mp4'
    out=folder/(aid+ext)
    try:
        try:
            await asyncio.to_thread(encode,p,out,kind)

        except Exception as e:

            save_preview_failure(db,aid,e)

            if kind == 'preview':
                print(
                    f'VIDEO PREVIEW SKIPPED: {rel}',
                    flush=True
                )
                return

            out.unlink(missing_ok=True)

            await asyncio.to_thread(
                fallback_thumbnail,p,out,kind,e
            )

            print(
                f'FALLBACK THUMBNAIL: {rel}',
                flush=True
            )
        n=out.stat().st_size;b=await room(client,db,n)
        filename=p.name+('.pdf-thumb.webp' if kind=='pdf_thumbnail' else '.html-thumb.webp' if kind=='html_thumbnail' else '.thumb.webp' if kind=='thumbnail' else '.preview.mp4')
        msg=await retry(kind,lambda:client.send_file(BIN,str(out),force_document=True,caption=f'{kind}: {rel}',attributes=[DocumentAttributeFilename(file_name=filename)]))
        db.execute('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?,?)',(aid,rel,size,mtime,kind,n,sha256(out),msg.id,b));db.commit()
        print(f'{kind.upper()} uploaded: {rel}',flush=True)
    finally:out.unlink(missing_ok=True)


def same(p, size, mtime):
    st = p.stat()
    if st.st_size != size or st.st_mtime_ns != mtime:
        raise RuntimeError("File changed during backup")

def can_delete(p):
    try:return p.is_relative_to(DELETE_ROOT)
    except AttributeError:return DELETE_ROOT==p or DELETE_ROOT in p.parents

def all_json_confirmed(db,rel,size,mtime):
    if not original_complete(db,rel,size,mtime):
        return False

    rows=db.execute('SELECT DISTINCT batch FROM parts WHERE path=? AND size=? AND mtime_ns=? UNION SELECT DISTINCT batch FROM assets WHERE path=? AND size=? AND mtime_ns=?',(rel,size,mtime,rel,size,mtime)).fetchall()
    return bool(rows) and all(db.execute('SELECT json_msg_id FROM batches WHERE batch=?',(b,)).fetchone()[0] is not None for (b,) in rows)


async def finalize_file(client,db,rel,size,mtime):

    rows = db.execute("""
        SELECT DISTINCT batch FROM parts
        WHERE path=? AND size=? AND mtime_ns=?

        UNION

        SELECT DISTINCT batch FROM assets
        WHERE path=? AND size=? AND mtime_ns=?
    """,(rel,size,mtime,rel,size,mtime)).fetchall()

    for (b,) in rows:

        row = db.execute(
            "SELECT json_msg_id FROM batches WHERE batch=?",
            (b,)
        ).fetchone()

        if row and row[0] is None and used(db,b):
            await finalize(client,db,b)


async def process(client,db,p,size,mtime):
    rel=str(p.relative_to(HOME))

    pending = db.execute(
        "SELECT batch FROM batches WHERE json_msg_id IS NULL"
    ).fetchall()

    for (b,) in pending:

        other = db.execute("""
            SELECT 1 FROM parts
            WHERE batch=? AND NOT (
                path=? AND size=? AND mtime_ns=?
            )
            UNION ALL
            SELECT 1 FROM assets
            WHERE batch=? AND NOT (
                path=? AND size=? AND mtime_ns=?
            )
            LIMIT 1
        """,(b,rel,size,mtime,b,rel,size,mtime)).fetchone()

        if other and used(db,b):
            await finalize(client,db,b)

    completed=db.execute('SELECT deleted FROM completed WHERE path=? AND size=? AND mtime_ns=?',(rel,size,mtime)).fetchone()
    if completed:
        if p.suffix.lower() in PDFS | {'.avif', '.html', '.htm'} and p.is_file():
            kind = 'pdf_thumbnail' if p.suffix.lower() in PDFS else 'html_thumbnail' if p.suffix.lower() in {'.html','.htm'} else 'thumbnail'
            await safe_asset(client,db,p,rel,size,mtime,kind)
        await finalize_file(client,db,rel,size,mtime)

        if can_delete(p) and not completed[0] and all_json_confirmed(db,rel,size,mtime):
            same(p,size,mtime);p.unlink()
            db.execute('UPDATE completed SET deleted=1 WHERE path=? AND size=? AND mtime_ns=?',(rel,size,mtime));db.commit()
            print(f'DELETED ORIGINAL: {rel}',flush=True)
        return
    total=(size+PART_SIZE-1)//PART_SIZE
    for idx in range(total):
        pid=stable(rel,size,mtime,idx)
        if db.execute('SELECT 1 FROM parts WHERE part_id=?',(pid,)).fetchone():continue
        same(p,size,mtime)
        tmp=make_chunk(p,idx,size)
        try:
            n=tmp.stat().st_size;b=await room(client,db,n)
            filename=p.name if total==1 else f'{p.name}.part{idx+1:04d}'
            checksum=sha256(tmp)
            msg = await retry(filename, lambda: send_original(
                client, p, tmp, filename, f'{rel} | {idx+1}/{total} | {pid}', idx+1, total))
            db.execute('INSERT INTO parts VALUES(?,?,?,?,?,?,?,?,?,?)',(pid,rel,size,mtime,idx,total,n,checksum,msg.id,b));db.commit()
            print(f'PART uploaded: {rel} {idx+1}/{total} batch={b}',flush=True)
        finally:tmp.unlink(missing_ok=True)
    same(p, size, mtime)

    if not original_complete(
        db, rel, size, mtime
    ):
        raise RuntimeError(
            "Original file parts incomplete"
        )

    await finalize_file(
        client, db, rel, size, mtime
    )

    # TypeScript .ts files are source code, not video.
    # Do not send them to FFmpeg.
    media_ext = p.suffix.lower()
    if media_ext == '.ts':
        media_ext = ''

    if media_ext in IMAGES | VIDEOS:
        await safe_asset(client,db,p,rel,size,mtime,'thumbnail')
    if media_ext in VIDEOS:
        await safe_asset(client,db,p,rel,size,mtime,'preview')
    if media_ext in PDFS:
        await safe_asset(client,db,p,rel,size,mtime,'pdf_thumbnail')
    if media_ext in {'.html','.htm'}:
        await safe_asset(client,db,p,rel,size,mtime,'html_thumbnail')
    same(p,size,mtime)

    # STRICT_1GB_BATCHING
    # Upload complete, but JSON confirmation may be pending.

    db.execute(
        'INSERT OR IGNORE INTO completed VALUES(?,?,?,0)',
        (rel,size,mtime)
    )
    db.commit()

    await finalize_file(client,db,rel,size,mtime)

    if all_json_confirmed(db,rel,size,mtime):

        if can_delete(p):
            same(p,size,mtime)
            p.unlink()

            db.execute(
                'UPDATE completed SET deleted=1 '
                'WHERE path=? AND size=? AND mtime_ns=?',
                (rel,size,mtime)
            )
            db.commit()

            print(
                f'DELETED ORIGINAL after JSON confirmation: {rel}',
                flush=True
            )
        else:
            print(f'KEPT ORIGINAL: {rel}',flush=True)

    else:
        print(
            f'UPLOAD COMPLETE | WAITING FOR BATCH JSON: {rel}',
            flush=True
        )


def stop():
    global STOP
    STOP=True
    print('STOP requested: finishing current file and JSON',flush=True)


# AUTO_HEALTH_REPAIR_V1

HEALTH_CHECK_SECONDS = 3600
ASSET_TIMEOUT = 300


def original_complete(db, rel, size, mtime):

    total = (size + PART_SIZE - 1) // PART_SIZE

    row = db.execute("""
        SELECT COUNT(*),
               COUNT(DISTINCT idx),
               COALESCE(SUM(bytes), 0),
               MIN(idx),
               MAX(idx),
               MIN(total),
               MAX(total)
        FROM parts
        WHERE path=? AND size=? AND mtime_ns=?
    """, (rel, size, mtime)).fetchone()

    return row == (
        total, total, size,
        0, total - 1, total, total
    )


def expected_assets(p):

    ext = p.suffix.lower()

    if ext == '.ts':
        return []

    if ext in PDFS:
        return ['pdf_thumbnail']

    if ext in {'.html','.htm'}:
        return ['html_thumbnail']

    if ext in VIDEOS:
        return ['thumbnail', 'preview']

    if ext in IMAGES:
        return ['thumbnail']

    return []


def get_asset_id(rel, size, mtime, kind):

    return stable(
        'asset', rel, size, mtime,
        kind + '.pdf-v2'
        if kind == 'pdf_thumbnail'
        else kind
    )


async def safe_asset(
    client, db, p, rel, size, mtime, kind
):

    try:

        same(p, size, mtime)

        await asyncio.wait_for(
            asset(
                client, db, p,
                rel, size, mtime, kind
            ),
            timeout=ASSET_TIMEOUT
        )

        return True

    except asyncio.CancelledError:
        raise

    except Exception as e:

        aid = get_asset_id(
            rel, size, mtime, kind
        )

        save_preview_failure(
            db, aid, str(e)
        )

        print(
            f'OPTIONAL ASSET FAILED: '
            f'{kind} | {rel} | {e}',
            flush=True
        )

        return False


async def health_check_and_repair(client, db):

    print(
        "\\n========== HEALTH CHECK START ==========",
        flush=True
    )

    stats = {
        'checked': 0,
        'incomplete': 0,
        'originals_repaired': 0,
        'missing_assets': 0,
        'assets_repaired': 0,
        'assets_failed': 0,
        'json_repaired': 0,
        'source_missing': 0,
        'errors': 0
    }

    db.execute("""
        CREATE TABLE IF NOT EXISTS preview_failures(
            asset_id TEXT PRIMARY KEY,
            error TEXT,
            created_at TEXT
        )
    """)

    db.commit()

    records = db.execute("""
        SELECT path, size, mtime_ns FROM parts

        UNION

        SELECT path, size, mtime_ns FROM assets

        UNION

        SELECT path, size, mtime_ns FROM completed
    """).fetchall()

    for rel, size, mtime in records:

        if STOP:
            break

        stats['checked'] += 1

        p = HOME / rel

        try:

            complete = original_complete(
                db, rel, size, mtime
            )

            missing_assets = []

            for kind in expected_assets(p):

                aid = get_asset_id(
                    rel, size, mtime, kind
                )

                exists = db.execute(
                    'SELECT 1 FROM assets '
                    'WHERE asset_id=?',
                    (aid,)
                ).fetchone()

                if not exists:
                    missing_assets.append(kind)

            stats['missing_assets'] += len(
                missing_assets
            )

            if not complete:
                stats['incomplete'] += 1

            if complete and not all_json_confirmed(
                db, rel, size, mtime
            ):

                await finalize_file(
                    client, db, rel, size, mtime
                )

                if all_json_confirmed(
                    db, rel, size, mtime
                ):
                    stats['json_repaired'] += 1

            if complete and not missing_assets:
                continue

            if (
                not p.is_file()
                or p.is_symlink()
                or not p.resolve().is_relative_to(
                    HOME.resolve()
                )
            ):

                stats['source_missing'] += 1

                print(
                    f'SOURCE MISSING: {rel}',
                    flush=True
                )

                continue

            try:
                same(p, size, mtime)
            except Exception:

                print(
                    f'SOURCE CHANGED: {rel}',
                    flush=True
                )

                continue

            # Repair missing original parts.

            if not complete:

                print(
                    f'REPAIR ORIGINAL: {rel}',
                    flush=True
                )

                total = (
                    size + PART_SIZE - 1
                ) // PART_SIZE

                for idx in range(total):

                    if STOP:
                        break

                    pid = stable(
                        rel, size, mtime, idx
                    )

                    exists = db.execute(
                        'SELECT 1 FROM parts '
                        'WHERE part_id=?',
                        (pid,)
                    ).fetchone()

                    if exists:
                        continue

                    same(p, size, mtime)

                    tmp = make_chunk(
                        p, idx, size
                    )

                    try:

                        n = tmp.stat().st_size

                        b = await room(
                            client, db, n
                        )

                        filename = (
                            p.name if total == 1
                            else f'{p.name}.part{idx+1:04d}'
                        )

                        checksum = sha256(tmp)

                        msg = await retry(filename, lambda: send_original(
                            client, p, tmp, filename, f'{rel} | {idx+1}/{total} | {pid}', idx+1, total))

                        db.execute(
                            'INSERT INTO parts '
                            'VALUES(?,?,?,?,?,?,?,?,?,?)',
                            (
                                pid, rel, size, mtime,
                                idx, total, n, checksum,
                                msg.id, b
                            )
                        )

                        db.commit()

                        print(
                            f'REPAIRED PART: {rel} '
                            f'{idx+1}/{total}',
                            flush=True
                        )

                    finally:
                        tmp.unlink(missing_ok=True)

                same(p, size, mtime)

                if original_complete(
                    db, rel, size, mtime
                ):

                    await finalize_file(
                        client, db, rel, size, mtime
                    )

                    db.execute(
                        'INSERT OR IGNORE INTO completed '
                        'VALUES(?,?,?,0)',
                        (rel, size, mtime)
                    )

                    db.commit()

                    stats['originals_repaired'] += 1

            # Repair missing optional assets.

            for kind in missing_assets:

                if STOP:
                    break

                aid = get_asset_id(
                    rel, size, mtime, kind
                )

                db.execute(
                    'DELETE FROM preview_failures '
                    'WHERE asset_id=?',
                    (aid,)
                )

                db.commit()

                print(
                    f'REPAIR {kind.upper()}: {rel}',
                    flush=True
                )

                await safe_asset(
                    client, db, p,
                    rel, size, mtime, kind
                )

                repaired = db.execute(
                    'SELECT 1 FROM assets '
                    'WHERE asset_id=?',
                    (aid,)
                ).fetchone()

                if repaired:

                    stats['assets_repaired'] += 1

                    print(
                        f'ASSET REPAIRED: {kind} | {rel}',
                        flush=True
                    )

                else:
                    stats['assets_failed'] += 1

            await finalize_file(
                client, db, rel, size, mtime
            )

        except asyncio.CancelledError:
            raise

        except Exception as e:

            stats['errors'] += 1

            print(
                f'REPAIR ERROR: {rel} | {e}',
                flush=True
            )

    print(
        "\\n========== HEALTH CHECK RESULT ==========",
        flush=True
    )

    for key, value in stats.items():
        print(f'{key}: {value}', flush=True)

    print(
        '========== HEALTH CHECK COMPLETE ==========\\n',
        flush=True
    )


async def main():
    ROOT.mkdir(parents=True,exist_ok=True)
    aid,ahash=credentials();db=database()
    client=TelegramClient(str(ROOT/'ubuntu_session'),aid,ahash,auto_reconnect=True,connection_retries=5,request_retries=5,retry_delay=5)
    loop=asyncio.get_running_loop()
    for sig in (signal.SIGINT,signal.SIGTERM):
        try:loop.add_signal_handler(sig,stop)
        except NotImplementedError:pass
    cycle_start=time.monotonic();cycle=1
    try:
        await retry('login',client.start)
        print(f'RUNNING | folders={", ".join(SCAN_FOLDERS)} | delete only={DELETE_ROOT} | 25-hour repeating cycles | Unlimited size | One JSON per file',flush=True)
        last_health_check = None

        while not STOP:

            if (
                last_health_check is None
                or time.monotonic() - last_health_check
                >= HEALTH_CHECK_SECONDS
            ):

                try:

                    await health_check_and_repair(
                        client, db
                    )

                except Exception as e:

                    print(
                        f'HEALTH CHECK ERROR: {e}',
                        flush=True
                    )

                last_health_check = time.monotonic()


            if time.monotonic()-cycle_start>=CYCLE_SECONDS:
                cycle+=1;cycle_start=time.monotonic()
                print(f'25-HOUR CYCLE {cycle} STARTED',flush=True)
            for p,size,mtime in files():
                if STOP:break
                try:
                    await process(client,db,p,size,mtime)

                except Exception as e:
                    print(
                        f'FILE ERROR {p}: {type(e).__name__}: {e}',
                        flush=True
                    )
            print(f'SCAN complete; rescan in {SCAN_SECONDS} seconds | cycle={cycle}',flush=True)
            for _ in range(SCAN_SECONDS):
                if STOP:break
                await asyncio.sleep(1)
        print(
            'Pending incomplete files retained for resume',
            flush=True
        )
    finally:
        await client.disconnect();db.close()
        print('STOPPED',flush=True)

if __name__=='__main__':asyncio.run(main())
