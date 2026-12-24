"""Short lived local folder picker for Bean Uploader."""
import json
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from pathlib import Path


PAGE = r'''<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bean Uploader folders</title>
<style>body{font:16px system-ui;max-width:900px;margin:2rem auto;padding:0 1rem;background:#101820;color:#f4f4f4}button{padding:.55rem .8rem;margin:.25rem;border:0;border-radius:8px;cursor:pointer}li{padding:.35rem}.sel{background:#176b55;color:white}a{color:#9ee}#path{color:#aaa;word-break:break-all}</style>
<h1>Select folders to upload</h1><p id="path"></p><button onclick="back()">← Back</button><button onclick="load('/')">Home folders</button><ul id="list"></ul><h3>Selected folders</h3><ul id="selected"></ul><button onclick="finish()">Save selection and continue uploader</button>
<script>let stack=[],chosen=new Set(); async function load(p){stack.push(p);await render()} function back(){if(stack.length>1){stack.pop();render()}} async function render(){let p=stack.at(-1);document.querySelector('#path').textContent=p;let rows=await fetch('/list?p='+encodeURIComponent(p)).then(x=>x.json());let el=document.querySelector('#list');el.replaceChildren();for(let x of rows){let li=document.createElement('li'),b=document.createElement('button');b.textContent=chosen.has(x.path)?'✓ Selected':'＋ Select';b.className=chosen.has(x.path)?'sel':'';b.onclick=()=>{if(chosen.has(x.path))chosen.delete(x.path);else chosen.add(x.path);render()};li.append(b,document.createTextNode(' '));let a=document.createElement('a');a.href='#';a.textContent=x.name+' /';a.onclick=e=>{e.preventDefault();load(x.path)};li.append(a);el.append(li)}let s=document.querySelector('#selected');s.replaceChildren();for(let x of chosen){let li=document.createElement('li');li.textContent=x;s.append(li)}} async function finish(){if(!chosen.size)return alert('Select at least one folder');let r=await fetch('/select',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify([...chosen])});if(r.ok){document.body.innerHTML='<h1>Folders saved</h1><p>Return to the terminal. Uploader is continuing.</p>';setTimeout(()=>window.close(),500)}} addEventListener('pagehide',()=>navigator.sendBeacon('/closed',''));load('/');</script>'''


def choose(root, bases, discover, valid):
    selected = []
    stop = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_): pass
        def send(self, status, data, kind='application/json'):
            payload = data if isinstance(data, bytes) else json.dumps(data).encode()
            self.send_response(status); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(payload))); self.end_headers(); self.wfile.write(payload)
        def do_GET(self):
            q = parse_qs(urlparse(self.path).query)
            if self.path == '/': return self.send(200, PAGE.encode(), 'text/html; charset=utf-8')
            p = Path(q.get('p',['/'])[0])
            try:
                options = bases if str(p) == '/' else discover([p], root)
                self.send(200, [{'name':x.name,'path':str(x)} for x in options])
            except Exception: self.send(200, [])
        def do_POST(self):
            if self.path == '/closed':
                self.send(204, b''); stop.set(); return
            if self.path != '/select': return self.send(404, {})
            try:
                values=json.loads(self.rfile.read(int(self.headers.get('Content-Length','0'))))
                paths=[]
                for value in values:
                    p=Path(value).resolve()
                    if not valid(p): raise ValueError()
                    if p not in paths and not any(a in p.parents for a in paths):
                        paths=[a for a in paths if a not in p.parents]; paths.append(p)
                if not paths: raise ValueError()
                selected.extend(map(str,paths)); self.send(200, {'ok':True}); stop.set()
            except Exception: self.send(400, {'ok':False})
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler); server.timeout=.5
    url=f'http://127.0.0.1:{server.server_port}/'
    print('Opening local folder picker:',url,flush=True)
    threading.Thread(target=lambda:webbrowser.open(url),daemon=True).start()
    try:
        while not stop.is_set(): server.handle_request()
    finally: server.server_close()
    if not selected: raise SystemExit('Folder selection cancelled.')
    print('Selected folders:',*selected,sep='\n  ')
    return selected
