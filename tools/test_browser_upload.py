"""Run with Python Playwright and Vite on localhost:5186. No Telegram access."""
import io
import zipfile
from playwright.sync_api import sync_playwright


def test_browser_upload():
    with sync_playwright() as app:
        browser = app.chromium.launch(channel="chrome")
        page = browser.new_page()
        page.context.route("https://docs.google.com/**", lambda route: route.fulfill(body="Google editor test"))
        page.context.route("https://fonts.gstatic.com/**", lambda route: route.fulfill(status=204))
        page.set_default_timeout(10000)
        page.on("pageerror", lambda error: print(error))

        def inject(route):
            response = route.fetch()
            route.fulfill(response=response, body=response.text() + """
                window.setup = async () => {
                  uploadAccount = "100";
                  state.binPeer = {id:1};
                  state.jsonPeer = {id:2};
                  state.foldersPeer = {id:3};
                  state.rootFolderPeers = {root:{id:4}};
                  state.folders = [{id:"root", name:"Root"}, {id:"child", name:"Child", parentId:"root"}];
                  state.previewsVisible = false;
                  window.sent = []; window.media = {};
                  state.client = {sendFile: async (peer, {file}) => {
                    if (window.fail && file.name.endsWith("-2.bin")) throw Error("offline");
                    sent.push([peer.id, file.name, file.size, file.name.endsWith(".json") ? JSON.parse(await file.text()) : null]);
                    const id = Number(sessionStorage.seq = String(Number(sessionStorage.seq || 100) + 1));
                    media[id] = file;
                    return {id, date:Date.now()};
                  }};
                  window.dropFiles = (files, folder) => {
                    state.currentFolderId = folder;
                    const dataTransfer = new DataTransfer();
                    files.forEach(file => dataTransfer.items.add(file));
                    window.dispatchEvent(new DragEvent("drop", {dataTransfer}));
                    state.currentFolderId = null;
                  };
                  state.client.getMessages = async (peer, {ids}) => [{id:ids[0]}];
                  state.client.downloadMedia = async m => media[m.id] || new Blob([new Uint8Array(m.id === 101 ? 10485760 : 3)]);
                  window.download = () => fetchOriginalOnce(state.files[0]).then(blob => blob.size);
                  window.gallery = state; window.openPreview = openOriginal; window.saveTest = saveManifest; window.refresh = loadLocalFiles;
                  window.resume = uploads.resume;
                  window.rows = async store => {
                    const db = await new Promise(r => indexedDB.open("bean-browser-uploads").onsuccess = e => r(e.target.result));
                    return new Promise(r => db.transaction(store).objectStore(store).getAll().onsuccess = e => r(e.target.result));
                  };
                };
            """)

        page.route("**/src/main.js*", inject)
        page.goto("http://127.0.0.1:5186/")
        page.wait_for_function("!!window.setup")
        page.evaluate("""async () => {
          await setup();
          window.fail = true;
          dropFiles([new File([new Uint8Array(10485763)], "big.dat")], "child");
        }""")
        page.wait_for_function("document.querySelector('#uploadPanel').innerText.includes('offline')")
        assert page.evaluate("sent.map(s=>s[2])") == [10485760]
        page.evaluate("async () => {const {pruneUploads} = await import('/src/uploads.js'); await pruneUploads(Date.now()+86400000)}")
        assert page.evaluate("async () => (await rows('payloads')).length") == 1
        page.reload()
        page.wait_for_function("!!window.setup")
        page.evaluate("async () => {await setup(); await resume()}")
        assert page.evaluate("sent.map(s=>s[0])") == [1, 1, 3, 4]
        assert page.evaluate("sent[0][2]") == 3
        assert page.evaluate("download()") == 10485763
        assert page.evaluate("gallery.folderAssignments[gallery.files[0].file_id]") == "child"
        assert page.evaluate("gallery.hiddenFromHome.has(gallery.files[0].file_id)")
        page.evaluate("""async () => {
          const image = await new Promise(r => document.createElement("canvas").toBlob(r, "image/webp"));
          dropFiles([new File([image], "pic.webp"), new File(["test"],"test.txt")], null);
        }""")
        page.wait_for_function("gallery.files.length === 3")
        assert page.evaluate("sent.slice(4).map(s=>s[0])") == [1, 1, 2, 1, 1, 2]
        assert page.evaluate("sent[6][3].assets[0].kind") == "thumbnail"
        assert page.evaluate("""async () => {
          const {pruneUploads} = await import("/src/uploads.js");
          const jobs = await rows("jobs");
          const expiry = Math.min(...jobs.map(j=>j.expiresAt));
          await pruneUploads(expiry-1);
          if ((await rows("payloads")).length !== 3 || expiry < Date.now()+86300000) return false;
          await pruneUploads(Date.now()+86400000);
          return !(await rows("payloads")).length && !(await rows("jobs")).length && gallery.files.length===3;
        }""")
        page.evaluate("""() => {
          gallery.previewsVisible = true;
          dropFiles([new File(['const example: string = "<script>alert(1)</script>";'], "example.ts")], null);
        }""")
        page.wait_for_function("gallery.files.length === 4")
        page.wait_for_selector('#grid img[data-preview-ready="true"]')
        page.evaluate("openPreview(gallery.files.find(f=>f.extension==='ts'))")
        assert "const" in page.locator("#fullDocument .hljs-keyword").first.inner_text()
        assert page.locator("#fullDocument script").count() == 0
        assert page.locator("#fullDocument").is_visible()
        telegram = page.locator("#viewTelegram")
        picker = page.locator("#telegramPart")
        message = page.evaluate("gallery.files.find(f=>f.extension==='ts').parts[0].telegram_message_id")
        assert telegram.is_visible() and picker.is_hidden()
        assert telegram.get_attribute("href") == f"https://t.me/c/1/{message}"
        page.click("#closeModal")
        page.evaluate("""async () => {
          const file = gallery.files.find(f=>f.extension==='ts');
          const stamp = file.uploaded_at;
          const manifest = sent.at(-1)[3];
          await saveTest({...manifest, parts:[], thumbnail_for:123, assets:[{...manifest.assets[0], asset_id:"fixed"}]}, {id:998,date:Date.now()+5000});
          await refresh();
          const after = gallery.files.find(f=>f.file_id===file.file_id);
          if (after.uploaded_at!==stamp || after.assets.length!==2 || after.parts.length!==1) throw Error("Repair merge failed");
          await openPreview({...file,original_size:600000000});
        }""")
        assert page.locator("#fileSummary").is_visible()
        assert telegram.is_visible()
        # Use the browser's real writable file stream in temporary, origin-private storage.
        page.evaluate("""async () => {
          const root = await navigator.storage.getDirectory();
          window.testHandle = await root.getFileHandle("large-test.bin", {create:true});
          window.savedPicker = window.showSaveFilePicker;
          window.showSaveFilePicker = async () => testHandle;
          const size = 10 * 1024 * 1024;
          const bytes = new Uint8Array(size);
          media[9001] = new Blob([bytes]);
          bytes[0] = 77;
          media[9002] = new Blob([bytes]);
          window.largeTest = {...gallery.files[0], file_id:"large-test", display_name:"large-test.bin",
            extension:"bin", assets:[], original_size:46 * size,
            parts:Array.from({length:46}, (_,i) => ({part_number:i+1, total_parts:46,
              size_bytes:size, telegram_message_id:i===45 ? 9002 : 9001})).reverse()};
          await openPreview(largeTest);
        }""")
        page.click("#saveLargeFile")
        page.wait_for_function("document.querySelector('#modalStatus').textContent.startsWith('Saved large-test.bin')", timeout=90000)
        assert page.evaluate("""async () => {
          const file = await testHandle.getFile();
          return [file.size, ...new Uint8Array(await file.slice(450*1024*1024, 450*1024*1024+1).arrayBuffer())];
        }""") == [460 * 1024 * 1024, 77]
        page.evaluate("largeTest.parts.at(-2).sha256 = 'bad'")
        page.click("#saveLargeFile")
        page.wait_for_function("document.querySelector('#modalStatus').textContent.includes('Checksum mismatch in part 2')")
        assert page.evaluate("async () => (await testHandle.getFile()).size") == 460 * 1024 * 1024
        page.evaluate("""async () => {
          window.showSaveFilePicker = undefined;
          delete largeTest.parts.at(-2).sha256;
          window.originalClick = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function() { window.browserDownload = [this.download, this.href]; };
        }""")
        page.click("#saveLargeFile")
        page.wait_for_function("!!window.browserDownload", timeout=90000)
        assert page.evaluate("browserDownload[0]") == "large-test.bin"
        assert page.evaluate("async () => (await fetch(browserDownload[1], {headers:{Range:'bytes=0-0'}})).headers.get('Content-Range')") == "bytes 0-0/482344960"
        page.evaluate("""async () => {
          URL.revokeObjectURL(browserDownload[1]);
          HTMLAnchorElement.prototype.click = originalClick;
          window.showSaveFilePicker = savedPicker;
          await (await navigator.storage.getDirectory()).removeEntry("large-test.bin");
        }""")
        page.evaluate("""() => openPreview({...gallery.files[0], original_size:600000000,
          _peer:{id:"-1001234567890"}, parts:[
            {batch_id:"old",manifest_message_id:1,part_number:1,total_parts:1,telegram_message_id:99},
            {batch_id:"new",manifest_message_id:2,part_number:2,total_parts:2,telegram_message_id:42},
            {batch_id:"new",manifest_message_id:2,part_number:1,total_parts:2,telegram_message_id:40}]})""")
        assert picker.is_visible() and picker.locator("option").count() == 2
        assert telegram.get_attribute("href") == "https://t.me/c/1234567890/40"
        picker.select_option(index=1)
        assert telegram.get_attribute("href") == "https://t.me/c/1234567890/42"
        page.evaluate("openPreview({...gallery.files[0],original_size:600000000,parts:[]})")
        assert telegram.is_hidden() and telegram.get_attribute("href") is None
        page.click("#closeModal")
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as office:
            office.writestr("word/document.xml", "<doc><p>Meeting minutes</p></doc>")
        page.evaluate("data => dropFiles([new File([new Uint8Array(data)], 'notes.docx')], null)", list(archive.getvalue()))
        page.wait_for_function("gallery.files.length === 5")
        page.evaluate("openPreview(gallery.files.find(f=>f.extension==='docx'))")
        assert page.locator("#fullDocument pre").inner_text() == "Meeting minutes"
        editor = page.locator("#googleEditor .editor-link")
        assert editor.inner_text() == "Open in Google Docs"
        assert "logo_docs_" in editor.locator("img").get_attribute("src")
        with page.expect_download() as download, page.expect_popup() as popup:
            editor.click()
        assert download.value.suggested_filename == "notes.docx"
        popup.value.wait_for_url("https://docs.google.com/document/u/0/")
        popup.value.close()
        page.once("dialog", lambda dialog: dialog.accept())
        page.locator("#googleEditor input").set_input_files({
            "name": "notes.docx", "mimeType": "application/octet-stream", "buffer": archive.getvalue()
        })
        page.wait_for_function("gallery.files.some(file=>file.display_name==='notes (edited).docx')")
        assert page.evaluate("gallery.files.filter(f=>f.extension==='docx').length") == 2
        for ext, product, path in [("xlsx", "Sheets", "spreadsheets"), ("pptx", "Slides", "presentation")]:
            page.evaluate("ext=>openPreview({...gallery.files.find(f=>f.extension==='docx'),extension:ext})", ext)
            assert editor.inner_text() == "Open in Google " + product
            assert editor.get_attribute("href") == f"https://docs.google.com/{path}/u/0/"
            assert f"logo_{product.lower()}_" in editor.locator("img").get_attribute("src")
        page.click("#closeModal")
        page.evaluate("openPreview(gallery.files.find(f=>f.extension==='dat'))")
        assert page.locator("#googleEditor").is_hidden()
        assert page.locator("#fileSummary").is_visible()
        page.click("#closeModal")
        page.evaluate("""async () => {
          gallery.previewsVisible = false;
          for (const [i, name] of ["older.map","newer.map","demo.pdf","demo.html","demo.mp4","demo.csv"].entries()) {
            const path = "/Desktop/" + name;
            await saveTest({schema:"ubuntu-linked-backup-v1", batch_id:name, parts:[{
              path, original_size:20, mtime_ns:String(500-i), part_id:name, total_parts:1,
              part_number:1, size_bytes:20, telegram_message_id:700+i
            }]}, {id:700-i, date:1700000000+i});
          }
          await refresh();
        }""")
        names = page.locator("#grid .name")
        assert set(names.all_text_contents()) == {"pic.webp", "demo.pdf", "demo.html", "demo.mp4"}
        page.fill("#query", ".map")
        assert names.all_text_contents() == ["newer.map", "older.map"]
        page.fill("#query", ".ts")
        assert names.all_text_contents() == ["example.ts"]
        page.fill("#query", "csv")
        assert names.all_text_contents() == ["demo.csv"]
        page.fill("#query", "")
        assert names.count() == 4
        browser.close()


if __name__ == "__main__":
    test_browser_upload()
