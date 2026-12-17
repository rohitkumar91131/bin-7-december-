const PART_SIZE = 10 * 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;

// Keep payloads separate from checkpoints so each part only updates metadata.
const ready = new Promise((resolve, reject) => {
  const request = indexedDB.open("bean-browser-uploads", 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("jobs", { keyPath: "id" });
    request.result.createObjectStore("payloads");
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transaction(mode, run) {
  const db = await ready;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["jobs", "payloads"], mode);
    const request = run(tx.objectStore("jobs"), tx.objectStore("payloads"));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error);
  });
}

const checkpoint = job => transaction("readwrite", jobs => jobs.put(job));

export async function pruneUploads(now = Date.now()) {
  await transaction("readwrite", (jobs, payloads) => {
    jobs.openCursor().onsuccess = event => {
      const cursor = event.target.result;
      if (!cursor) return;
      if (cursor.value.expiresAt && cursor.value.expiresAt <= now) {
        payloads.delete(cursor.key);
        cursor.delete();
      }
      cursor.continue();
    };
  });
}

async function stage(file, target) {
  if (!file.size) throw new Error("Empty files and directories are unsupported.");
  const id = crypto.randomUUID();
  const job = {
    id, ...target, name: file.name, created: Date.now(),
    entry: { path: "browser/" + id + "/" + file.name, original_size: file.size,
      mtime_ns: String(BigInt(file.lastModified || Date.now()) * 1000000n) },
    parts: [], assets: [],
  };
  await transaction("readwrite", (jobs, payloads) => {
    payloads.add(file, id);
    jobs.add(job);
  });
}

async function thumbnail(file) {
  if (!file.type.startsWith("image/") && !/\.(webp|png|jpe?g|gif|avif|bmp)$/i.test(file.name)) return null;
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 640 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
  } finally { image.close(); }
}

async function upload(job, { send, publish, digest, progress }) {
  const file = await transaction("readonly", (_, payloads) => payloads.get(job.id));
  const count = Math.ceil(file.size / PART_SIZE);
  for (let i = job.parts.length; i < count; i++) {
    progress(job, i + 1, count);
    const part = file.slice(i * PART_SIZE, (i + 1) * PART_SIZE);
    const part_id = job.id + "-" + (i + 1);
    const sha256 = await digest(part);
    const telegram_message_id = await send(job, part, part_id + ".bin", fraction =>
      progress(job, i + 1, count, (i * PART_SIZE + fraction * part.size) / file.size));
    job.parts.push({ ...job.entry, part_id, part_number: i + 1, total_parts: count,
      size_bytes: part.size, sha256, telegram_message_id });
    await checkpoint(job);
  }
  if (!job.assets.length && !job.message) {
    const preview = await thumbnail(file).catch(() => null);
    if (preview) {
      const sha256 = await digest(preview);
      const telegram_message_id = await send(job, preview, job.id + ".jpg");
      job.assets.push({ ...job.entry, kind: "thumbnail", asset_id: job.id,
        size_bytes: preview.size, sha256, telegram_message_id });
      await checkpoint(job);
    }
  }
  await publish(job, { schema: "ubuntu-linked-backup-v1", batch_id: job.id,
    parts: job.parts, assets: job.assets }, checkpoint);
  job.expiresAt = Date.now() + DAY;
  await checkpoint(job);
  setTimeout(cleanup, DAY);
}

function cleanup() {
  pruneUploads().catch(error => console.warn("Upload cleanup failed", error));
}

export function bindUploads({ destination, send, publish, digest, refresh, toast }) {
  const overlay = document.querySelector("#dropOverlay");
  const panel = document.querySelector("#uploadPanel");
  const status = panel.querySelector("span");
  const retry = panel.querySelector("button");
  let queue = Promise.resolve();
  let hideTimer;
  function report(text, failed = false) {
    clearTimeout(hideTimer);
    panel.hidden = false;
    status.textContent = text;
    retry.hidden = !failed;
  }
  function progress(job, part, total, fraction) {
    if (job.owner !== destination()?.owner) return;
    const percent = fraction == null ? "" : " · " + Math.floor(fraction * 100) + "%";
    report("Uploading " + job.name + " → " + job.label + " · " + part + "/" + total + percent);
  }
  async function drain(owner) {
    const jobs = await transaction("readonly", store => store.getAll());
    const pending = jobs.filter(job => job.owner === owner && !job.expiresAt)
      .sort((a, b) => a.created - b.created);
    if (!pending.length) { panel.hidden = true; return; }
    const failures = [];
    for (const job of pending) {
      if (owner !== destination()?.owner) return;
      try {
        await upload(job, { send, publish, digest, progress });
      } catch (error) {
        failures.push(job.name + " · " + error.message);
      }
    }
    if (owner !== destination()?.owner) return;
    if (failures.length) report(failures.length + " pending · " + failures[0], true);
    else {
      report("Uploaded " + pending.length + " file(s) to Telegram");
      hideTimer = setTimeout(() => { panel.hidden = true; }, 4000);
    }
    await refresh();
  }
  function resume() {
    const owner = destination()?.owner;
    if (!owner) return;
    const run = () => drain(owner);
    queue = queue.then(() => navigator.locks ? navigator.locks.request("bean-uploads", run) : run())
      .catch(error => report(error.message, true));
    return queue;
  }
  retry.onclick = resume;
  window.addEventListener("online", resume);
  window.addEventListener("dragover", event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    const target = destination();
    event.dataTransfer.dropEffect = target?.label ? "copy" : "none";
    overlay.hidden = false;
    overlay.textContent = target?.label ? "Drop to upload → " + target.label : "Open Home or a gallery folder to upload";
  });
  window.addEventListener("dragleave", event => {
    if (!event.relatedTarget) overlay.hidden = true;
  });
  window.addEventListener("dragend", () => { overlay.hidden = true; });
  window.addEventListener("drop", async event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    overlay.hidden = true;
    const target = destination();
    if (!target?.label) return toast("Connect Telegram and open Home or a gallery folder.", "error");
    const files = Array.from(event.dataTransfer.files);
    report("Saving " + files.length + " file(s) locally…");
    let saved = 0;
    for (const file of files) {
      try { await stage(file, target); saved++; }
      catch (error) { toast("Could not save " + file.name + " · " + error.message, "error"); }
    }
    if (!saved) panel.hidden = true;
    else resume();
  });
  cleanup();
  setInterval(cleanup, 60_000);
  return { resume, hide: () => { panel.hidden = true; } };
}
