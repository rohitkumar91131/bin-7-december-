"""Short lived local folder picker for Bean Uploader."""
import json
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from pathlib import Path


PAGE = r'''<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bean Uploader folders</title>
<style>body{font:16px system-ui;max-width:900px;margin:2rem auto;padding:0 1rem;background:#101820;color:#f4f4f4}button{padding:.45rem .65rem;margin:.2rem;border:0;border-radius:7px;cursor:pointer}li{list-style:none;padding:.25rem}.tree{padding-left:1.3rem}.toggle{width:2rem;background:#263746;color:white}.check{width:1.2rem;height:1.2rem;vertical-align:middle}.empty{display:inline-block;width:2.4rem}#selected{padding-left:1rem;color:#b9dbc9}</style>
<h1>Select folders to upload</h1><p>Press &gt; to expand subfolders. Tick the folders to include. A selected parent includes its subfolders.</p><button onclick="drawRoots()">Refresh folders</button><ul id="tree"></ul><h3>Selected folders</h3><button onclick="clearSelection()">Clear all selections</button><ul id="selected"></ul><button onclick="finish()">Save selection and restart scan</button>
<script>let chosen=new Set(__INITIAL__),excluded=new Set(__EXCLUDED__);function within(path,root){return path===root||path.startsWith(root.replace(/\/$/,'')+'/')}function included(path){let matches=[...chosen].map(root=>[root,true]).concat([...excluded].map(root=>[root,false])).filter(([root])=>within(path,root)).sort((a,b)=>b[0].length-a[0].length);return matches.length?matches[0][1]:false}async function children(p){return fetch('/list?p='+encodeURIComponent(p)).then(x=>x.json())}function node(x){let li=document.createElement('li'),row=document.createElement('div'),toggle=document.createElement('button'),check=document.createElement('input'),label=document.createElement('span'),sub=document.createElement('ul');sub.className='tree';toggle.className='toggle';toggle.textContent='>';check.type='checkbox';check.className='check';check.dataset.path=x.path;label.textContent=' '+x.name;check.onchange=()=>{let ancestor=[...chosen].some(root=>root!==x.path&&within(x.path,root)),blocked=[...excluded].some(root=>within(x.path,root));if(check.checked){for(let p of [...excluded])if(within(p,x.path))excluded.delete(p);if(blocked||!ancestor)chosen.add(x.path)}else{for(let p of [...chosen])if(within(p,x.path))chosen.delete(p);for(let p of [...excluded])if(within(p,x.path))excluded.delete(p);if(ancestor)excluded.add(x.path)}drawSelected()};toggle.onclick=async()=>{if(sub.dataset.open==='1'){sub.replaceChildren();sub.dataset.open='0';toggle.textContent='>';return}toggle.textContent='⌄';sub.dataset.open='1';let rows=await children(x.path);for(let y of rows)sub.append(node(y));drawSelected();if(!rows.length)toggle.textContent='·'};row.append(toggle,check,label);li.append(row,sub);return li}async function drawRoots(){let tree=document.querySelector('#tree');tree.replaceChildren();for(let x of await children('/'))tree.append(node(x));drawSelected()}function drawSelected(){for(let check of document.querySelectorAll('.check')){check.checked=included(check.dataset.path);check.indeterminate=[...chosen,...excluded].some(path=>path!==check.dataset.path&&within(path,check.dataset.path))}let s=document.querySelector('#selected');s.replaceChildren();if(!chosen.size){let li=document.createElement('li');li.textContent='No folders selected';s.append(li)}for(let x of chosen){let li=document.createElement('li');li.textContent='✓ Include '+x;s.append(li)}for(let x of excluded){let li=document.createElement('li');li.textContent='⊖ Exclude '+x;s.append(li)}}function clearSelection(){chosen.clear();excluded.clear();drawSelected()}async function finish(){if(!chosen.size)return alert('Select at least one folder');let r=await fetch('/select',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({folders:[...chosen],excluded:[...excluded]})});if(!r.ok)return alert((await r.json()).error || 'Check the selected folders and try again.');if(r.ok){document.body.innerHTML='<h1>Folders saved</h1><p>See the terminal for saved folders and scan progress.</p>';setTimeout(()=>window.close(),500)}}addEventListener('pagehide',()=>navigator.sendBeacon('/closed',''));drawRoots();</script>'''


def choose(root, bases, discover, valid, initial=(), initial_excluded=(), persist=None):
    selected = []
    saving = threading.Lock()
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
                page = page.replace('__EXCLUDED__', json.dumps(list(initial_excluded)))
                return self.send(200, page.encode(), 'text/html; charset=utf-8')
            p = Path(q.get('p',['/'])[0])
            try:
                options = bases if str(p) == '/' else discover([p], root)
                self.send(200, [{'name':x.name,'path':str(x)} for x in options])
            except Exception: self.send(200, [])
        def do_POST(self):
            if self.path == '/closed':
                with saving:
                    stop.set()
                return self.send(204, b'')
            if self.path != '/select': return self.send(404, {})
            try:
                body=json.loads(self.rfile.read(int(self.headers.get('Content-Length','0'))))
                values=body.get('folders', []) if isinstance(body, dict) else body
                exclusions=body.get('excluded', []) if isinstance(body, dict) else []
                paths = list(dict.fromkeys(Path(v).resolve() for v in values))
                excluded = list(dict.fromkeys(Path(v).resolve() for v in exclusions))
                if not paths or set(paths).intersection(excluded):
                    raise ValueError()
                if any(not valid(p) for p in paths + excluded):
                    raise ValueError()
                if any(not any(parent in paths for parent in p.parents) for p in excluded):
                    raise ValueError()
            except (ValueError, TypeError, OSError, RuntimeError):
                return self.send(400, {'ok': False})
            # Preserve explicit re-inclusions below excluded directories.
            choice = {'folders': list(map(str, paths)), 'excluded': list(map(str, excluded))}
            with saving:
                if stop.is_set():
                    return self.send(409, {'error': 'Picker closed. Reopen it to edit folders.'})
                if persist:
                    try:
                        persist(choice)
                    except Exception as error:
                        print(f"Folder save failed: {error}", flush=True)
                        return self.send(500, {'error': 'Folders could not be saved. Please retry.'})
                selected.append(choice)
                stop.set()
            self.send(200, {'ok': True})
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler); server.timeout=.5
    url=f'http://127.0.0.1:{server.server_port}/'
    print('Opening local folder picker:',url,flush=True)
    threading.Thread(target=lambda:webbrowser.open(url),daemon=True).start()
    try:
        while not stop.is_set(): server.handle_request()
    finally: server.server_close()
    if not selected: raise SystemExit('Folder selection cancelled.')
    choice = selected[0]
    if not persist:
        print('Selected folders:', *choice['folders'], sep='\n  ')
        if choice['excluded']:
            print('Excluded subfolders:', *choice['excluded'], sep='\n  ')
    return choice
