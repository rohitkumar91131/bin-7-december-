"""Short lived local folder picker for Bean Uploader."""
import json
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from pathlib import Path


PAGE = r'''<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bean Uploader folders</title>
<style>body{font:16px system-ui;max-width:900px;margin:2rem auto;padding:0 1rem;background:#101820;color:#f4f4f4}button{padding:.45rem .65rem;margin:.2rem;border:0;border-radius:7px;cursor:pointer}li{list-style:none;padding:.25rem}.tree{padding-left:1.3rem}.toggle{width:2rem;background:#263746;color:white}.check{width:1.2rem;height:1.2rem;vertical-align:middle}.empty{display:inline-block;width:2.4rem}#selected{padding-left:1rem;color:#b9dbc9}</style>
<h1>Select folders to upload</h1><p>Press &gt; to expand subfolders. Tick the folders to include.</p><button onclick="drawRoots()">Refresh folders</button><ul id="tree"></ul><h3>Selected folders</h3><ul id="selected"></ul><button onclick="finish()">Save selection and restart scan</button>
<script>let chosen=new Set(__INITIAL__);async function children(p){return fetch('/list?p='+encodeURIComponent(p)).then(x=>x.json())}function node(x){let li=document.createElement('li'),row=document.createElement('div'),toggle=document.createElement('button'),check=document.createElement('input'),label=document.createElement('span'),sub=document.createElement('ul');sub.className='tree';toggle.className='toggle';toggle.textContent='>';check.type='checkbox';check.className='check';check.checked=chosen.has(x.path);label.textContent=' '+x.name;check.onchange=()=>{if(check.checked)chosen.add(x.path);else chosen.delete(x.path);drawSelected()};toggle.onclick=async()=>{if(sub.dataset.open==='1'){sub.replaceChildren();sub.dataset.open='0';toggle.textContent='>';return}toggle.textContent='⌄';sub.dataset.open='1';let rows=await children(x.path);for(let y of rows)sub.append(node(y));if(!rows.length)toggle.textContent='·'};row.append(toggle,check,label);li.append(row,sub);return li}async function drawRoots(){let tree=document.querySelector('#tree');tree.replaceChildren();for(let x of await children('/'))tree.append(node(x));drawSelected()}function drawSelected(){let s=document.querySelector('#selected');s.replaceChildren();for(let x of chosen){let li=document.createElement('li');li.textContent='✓ '+x;s.append(li)}}async function finish(){if(!chosen.size)return alert('Select at least one folder');let r=await fetch('/select',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify([...chosen])});if(r.ok){document.body.innerHTML='<h1>Folders saved</h1><p>Return to the terminal. The uploader will rescan when the service starts.</p>';setTimeout(()=>window.close(),500)}}addEventListener('pagehide',()=>navigator.sendBeacon('/closed',''));drawRoots();</script>'''


def choose(root, bases, discover, valid, initial=()):
    selected = []
    stop = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_): pass
        def send(self, status, data, kind='application/json'):
            payload = data if isinstance(data, bytes) else json.dumps(data).encode()
            self.send_response(status); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(payload))); self.end_headers(); self.wfile.write(payload)
        def do_GET(self):
            q = parse_qs(urlparse(self.path).query)
            if self.path == '/':
                page = PAGE.replace('__INITIAL__', json.dumps(list(initial)))
                return self.send(200, page.encode(), 'text/html; charset=utf-8')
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
