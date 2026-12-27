export const SHARE_TARGET_PATH = "/share-target";
export const SHARE_DB_NAME = "bean-share-target";
export const SHARE_STORE = "shares";
export const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

function trimTrailingPunctuation(raw) {
  return String(raw || "").replace(/[),.!?;:'"\]}]+$/g, "");
}

export function extractUrlsFromText(input) {
  const source = String(input || "");
  if (!source) return [];
  const matches = source.match(URL_PATTERN) || [];
  const seen = new Set();
  const out = [];
  for (const raw of matches) {
    const cleaned = trimTrailingPunctuation(raw);
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        seen.add(cleaned);
        out.push(cleaned);
      }
    } catch {
      // Ignore malformed tokens that happen to start with http(s)://
    }
  }
  return out;
}

export function detectVideoPlatform(rawUrl) {
  if (!rawUrl) return null;
  let parsed;
  try {
    parsed = new URL(String(rawUrl).trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "instagram.com" || host === "instagr.am" || host === "m.instagram.com") return "instagram";
  if (host === "youtube.com" || host === "youtu.be" || host === "m.youtube.com" || host === "music.youtube.com") return "youtube";
  return null;
}

export function classifySharedPayload(payload = {}) {
  const title = String(payload?.title || "").trim();
  const text = String(payload?.text || "").trim();
  const url = String(payload?.url || "").trim();
  const files = Array.isArray(payload?.files)
    ? payload.files.filter((item) => item && Number(item.size) > 0)
    : [];

  const candidates = [
    ...extractUrlsFromText(url),
    ...extractUrlsFromText(text),
    ...extractUrlsFromText(title),
  ];
  let videoUrl = "";
  let platform = null;
  for (const candidate of candidates) {
    const matched = detectVideoPlatform(candidate);
    if (matched) {
      videoUrl = candidate;
      platform = matched;
      break;
    }
  }

  if (files.length > 0) {
    return {
      kind: "files",
      files,
      title,
      text,
      url,
      videoUrl,
      platform,
    };
  }

  if (videoUrl && platform) {
    return {
      kind: "video-url",
      videoUrl,
      platform,
      title,
      text,
      url: url || videoUrl,
      files: [],
    };
  }

  if (title || text || url) {
    const firstLine = (title || text).split(/\r?\n/).map((line) => line.trim()).find(Boolean) || "";
    let taskTitle = firstLine;
    if (!taskTitle && url) {
      try {
        taskTitle = new URL(url).hostname.replace(/^www\./, "");
      } catch {
        taskTitle = url;
      }
    }
    if (taskTitle.length > 90) taskTitle = `${taskTitle.slice(0, 87).trimEnd()}…`;
    if (!taskTitle) taskTitle = "Shared note";

    const noteParts = [];
    if (text && text !== taskTitle) noteParts.push(text);
    if (url && !noteParts.some((part) => part.includes(url)) && !taskTitle.includes(url)) {
      noteParts.push(url);
    }
    const taskNotes = noteParts.join("\n\n").trim();

    return {
      kind: "note",
      title,
      text,
      url: url || candidates[0] || "",
      taskTitle,
      taskNotes,
      files: [],
    };
  }

  return {
    kind: "empty",
    title: "",
    text: "",
    url: "",
    files: [],
  };
}

export function extractShareRequestFromLocation(loc, hist) {
  if (!loc) return null;
  const params = new URLSearchParams(loc.search || "");
  const shareId = String(params.get("share") || "").trim();
  if (shareId) {
    params.delete("share");
    const nextSearch = params.toString();
    const nextPath = loc.pathname === SHARE_TARGET_PATH ? "/" : (loc.pathname || "/");
    const nextUrl = `${nextPath}${nextSearch ? `?${nextSearch}` : ""}${loc.hash || ""}`;
    try { hist?.replaceState?.(hist.state, "", nextUrl); } catch {}
    return { type: "id", id: shareId };
  }

  if (loc.pathname === SHARE_TARGET_PATH) {
    const title = String(params.get("title") || "").trim();
    const text = String(params.get("text") || "").trim();
    const url = String(params.get("url") || "").trim();
    try { hist?.replaceState?.(hist.state, "", "/"); } catch {}
    if (title || text || url) {
      return { type: "inline", payload: { title, text, url, files: [] } };
    }
  }
  return null;
}

let dbPromise = null;

function openShareDb() {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is unavailable"));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(SHARE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SHARE_STORE)) {
          db.createObjectStore(SHARE_STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
  }
  return dbPromise;
}

export async function pruneSharedPayloads(now = Date.now()) {
  try {
    const db = await openShareDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SHARE_STORE, "readwrite");
      const store = tx.objectStore(SHARE_STORE);
      store.openCursor().onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor) return;
        const createdAt = Number(cursor.value?.createdAt || 0);
        if (!createdAt || now - createdAt > SHARE_MAX_AGE_MS) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal cleanup error.
  }
}

export async function saveSharedPayload({ title = "", text = "", url = "", files = [] } = {}) {
  const id = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `share-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const record = {
    id,
    createdAt: Date.now(),
    title: String(title || ""),
    text: String(text || ""),
    url: String(url || ""),
    files: Array.isArray(files) ? files.filter((file) => file && Number(file.size) > 0) : [],
  };
  const db = await openShareDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE, "readwrite");
    tx.objectStore(SHARE_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
  void pruneSharedPayloads();
  return id;
}

export async function readSharedPayload(id) {
  if (!id) return null;
  const db = await openShareDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE, "readonly");
    const req = tx.objectStore(SHARE_STORE).get(String(id));
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteSharedPayload(id) {
  if (!id) return;
  try {
    const db = await openShareDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SHARE_STORE, "readwrite");
      tx.objectStore(SHARE_STORE).delete(String(id));
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors.
  }
}
