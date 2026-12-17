"""Run with Python Playwright and Vite on localhost:5186. No Telegram access."""
from playwright.sync_api import sync_playwright


def test_browser_upload():
    with sync_playwright() as app:
        browser = app.chromium.launch(channel="chrome")
        page = browser.new_page()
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
                  window.sent = [];
                  state.client = {sendFile: async (peer, {file}) => {
                    if (window.fail && file.name.endsWith("-2.bin")) throw Error("offline");
                    sent.push([peer.id, file.name, file.size, file.name.endsWith(".json") ? JSON.parse(await file.text()) : null]);
                    return {id: Number(sessionStorage.seq = String(Number(sessionStorage.seq || 100) + 1)), date:Date.now()};
                  }};
                  window.dropFiles = (files, folder) => {
                    state.currentFolderId = folder;
                    const dataTransfer = new DataTransfer();
                    files.forEach(file => dataTransfer.items.add(file));
                    window.dispatchEvent(new DragEvent("drop", {dataTransfer}));
                    state.currentFolderId = null;
                  };
                  state.client.getMessages = async (peer, {ids}) => [{id:ids[0]}];
                  state.client.downloadMedia = async m => new Blob([new Uint8Array(m.id === 101 ? 10485760 : 3)]);
                  window.download = () => fetchOriginalOnce(state.files[0]).then(blob => blob.size);
                  window.gallery = state;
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
        assert page.evaluate("sent.map(s=>s[0])") == [1, 3, 4]
        assert page.evaluate("sent[0][2]") == 3
        assert page.evaluate("download()") == 10485763
        assert page.evaluate("gallery.folderAssignments[gallery.files[0].file_id]") == "child"
        assert page.evaluate("gallery.hiddenFromHome.has(gallery.files[0].file_id)")
        page.evaluate("""async () => {
          const image = await new Promise(r => document.createElement("canvas").toBlob(r, "image/webp"));
          dropFiles([new File([image], "pic.webp"), new File(["test"],"test.txt")], null);
        }""")
        page.wait_for_function("gallery.files.length === 3")
        assert page.evaluate("sent.slice(3).map(s=>s[0])") == [1, 1, 2, 1, 2]
        assert page.evaluate("sent[5][3].assets[0].kind") == "thumbnail"
        assert page.evaluate("""async () => {
          const {pruneUploads} = await import("/src/uploads.js");
          const jobs = await rows("jobs");
          const expiry = Math.min(...jobs.map(j=>j.expiresAt));
          await pruneUploads(expiry-1);
          if ((await rows("payloads")).length !== 3 || expiry < Date.now()+86300000) return false;
          await pruneUploads(Date.now()+86400000);
          return !(await rows("payloads")).length && !(await rows("jobs")).length && gallery.files.length===3;
        }""")
        browser.close()


if __name__ == "__main__":
    test_browser_upload()
