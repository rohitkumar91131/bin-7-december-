// One document per edit in the user's private Saved Messages. Resets are
// messages too, so an old installation cannot resurrect a cleared preview.
const tag = "BeanCardPreviewV1";
const extensions = new Map([["image/jpeg", "jpg"], ["image/png", "png"], ["image/gif", "gif"]]);

function parse(message) {
  const body = message.message || "";
  if (!body.startsWith(tag + " ") || message.fwdFrom) return;
  try {
    const { id, at, hash, type } = JSON.parse(body.slice(tag.length + 1));
    if (!id || typeof id !== "string" || !Number.isSafeInteger(at) || at < 0) return;
    if (type === "reset" ? hash !== "" : !extensions.has(type) || !/^[a-f0-9]{64}$/.test(hash) || !message.media) return;
    return { id, at, hash, type, messageId: Number(message.id) };
  } catch { return; }
}

export function createPreviewSync({ db, client, account, digest, changed }) {
  const prefix = "card-preview:" + account + ":";
  const indexKey = "preview-index:" + account;
  let records = new Map();
  let running, again = false, stopped = false;

  // Serialize changes across tabs and commit blob + pending revision together.
  function update(mutate, notify = true) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("meta", "readwrite");
      const store = tx.objectStore("meta");
      const read = store.get(indexKey);
      let index, dirty;
      read.onsuccess = () => {
        index = read.result?.value || { cursor: 0, rows: new Map() };
        dirty = mutate(index, store);
        if (dirty) store.put({ key: indexKey, value: index });
      };
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        records = index.rows;
        if (!stopped && notify) changed(records);
        resolve(index);
      };
    });
  }

  function init(keys) {
    return update(({ rows }) => {
      let added = false;
      for (const key of keys) {
        const id = key.slice(prefix.length);
        if (rows.has(id)) continue;
        // Pre-sync blobs have no timestamp. A known Telegram edit takes priority.
        rows.set(id, { id, at: 0 });
        added = true;
      }
      return added;
    });
  }

  async function local(id) {
    return new Promise((resolve, reject) => {
      const read = db.transaction("meta").objectStore("meta").get(prefix + id);
      read.onsuccess = () => resolve(read.result?.value);
      read.onerror = () => reject(read.error);
    });
  }

  async function blob(id) {
    const row = records.get(id);
    const cached = await local(id);
    if (cached) return cached;
    if (!row?.messageId || row.type === "reset" || stopped) throw new Error("Preview unavailable");
    const [message] = await client.getMessages("me", { ids: [row.messageId] });
    if (parse(message)?.hash !== row.hash) throw new Error("Telegram preview unavailable");
    const data = await client.downloadMedia(message);
    const result = new Blob([data], { type: row.type });
    if (await digest(result) !== row.hash) throw new Error("Incomplete Telegram preview");
    if (!stopped) await update(({ rows }, store) => {
      if (rows.get(id)?.messageId === row.messageId) store.put({ key: prefix + id, value: result });
      return false;
    }, false);
    return result;
  }

  async function save(id, value) {
    const hash = value ? await digest(value) : "";
    if (stopped) return;
    await update(({ rows }, store) => {
      const at = Math.max(Date.now(), (rows.get(id)?.at || 0) + 1);
      rows.set(id, { id, at, hash, type: value?.type || "reset" });
      if (value) store.put({ key: prefix + id, value });
      else store.delete(prefix + id);
      return true;
    });
  }

  async function reconcile() {
    if (stopped) return;
    const { cursor } = await update(() => false, false);
    const remote = [];
    let offsetId = 0, newest = cursor;
    while (!stopped) {
      const page = Array.from(await client.getMessages("me", { search: tag, limit: 100, offsetId }));
      for (const message of page) {
        newest = Math.max(newest, Number(message.id));
        const row = parse(message);
        if (row) remote.push(row);
      }
      const last = Number(page.at(-1)?.id);
      if (page.length < 100 || last <= cursor || !last || last === offsetId) break;
      offsetId = last;
    }
    if (stopped) return;
    const { rows } = await update((index, store) => {
      let dirty = newest > index.cursor;
      index.cursor = Math.max(index.cursor, newest);
      for (const row of remote) {
        const old = index.rows.get(row.id);
        // Equal timestamps use Telegram order. A matching pending event may
        // already have reached Telegram before the browser lost connectivity.
        if (old && (old.at > row.at || (old.at === row.at && old.messageId >= row.messageId))) continue;
        if (old?.hash !== row.hash) store.delete(prefix + row.id);
        index.rows.set(row.id, row);
        dirty = true;
      }
      return dirty;
    });
    for (const row of rows.values()) {
      if (stopped || row.messageId) continue;
      const value = row.type === "reset" ? null : await local(row.id);
      if (row.type !== "reset" && !value) {
        if (records.get(row.id)?.at === row.at) throw new Error("Local preview unavailable");
        continue;
      }
      const type = value?.type || "reset";
      const hash = value ? await digest(value) : "";
      if (stopped || (row.hash !== undefined && row.hash !== hash)) continue;
      const event = { id: row.id, at: row.at, hash, type };
      const caption = tag + " " + JSON.stringify(event);
      const sent = value
        ? await client.sendFile("me", {
          file: new File([value], "preview." + extensions.get(type), { type }),
          caption, forceDocument: true, parseMode: false,
        })
        : await client.sendMessage("me", { message: caption, parseMode: false });
      if (!sent?.id) throw new Error("Telegram did not confirm preview sync");
      await update(({ rows }) => {
        const current = rows.get(row.id);
        if (current?.at !== row.at || current.messageId) return false;
        rows.set(row.id, { ...event, messageId: Number(sent.id) });
        return true;
      }, row.at === 0);
    }
  }

  function sync() {
    if (running) { again = true; return running; }
    const run = async () => {
      do {
        again = false;
        await reconcile();
      } while (again && !stopped);
    };
    running = (navigator.locks ? navigator.locks.request(indexKey, run) : run())
      .finally(() => { running = null; });
    return running;
  }

  return { init, blob, save, sync, stop() { stopped = true; } };
}
