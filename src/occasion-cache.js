const DB_NAME = "bean-occasion-cache";
const DB_VERSION = 1;
const STORES = ["icons", "music"];
let dbPromise = null;
const inflight = new Map();

function openDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(storeName, key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(storeName, value) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbGetAll(storeName) {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbDeleteMany(storeName, keys) {
  if (!keys.length) return;
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      for (const key of keys) store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function pruneExpired(now = Date.now(), activeOccasion = null) {
  for (const storeName of STORES) {
    const entries = await idbGetAll(storeName);
    const stale = entries
      .filter((entry) => {
        if (!entry) return false;
        if (entry.validUntil && Number(entry.validUntil) < now) return true;
        if (activeOccasion === null) return Boolean(entry.occasion);
        if (activeOccasion && entry.occasion && entry.occasion !== activeOccasion) return true;
        return false;
      })
      .map((entry) => entry.key);
    await idbDeleteMany(storeName, stale);
  }
}

export async function readCachedBlob(storeName, key, remoteUrl, now = Date.now()) {
  const entry = await idbGet(storeName, key);
  if (!entry || !entry.blob) return null;
  if (remoteUrl && entry.url !== remoteUrl) return null;
  if (entry.validUntil && Number(entry.validUntil) < now) return null;
  return entry.blob;
}

/**
 * Reads all non-expired cached assets for a single occasion straight from IndexedDB
 * so the active occasion's icons paint instantaneously without waiting for GitHub.
 */
export async function readOccasionBlobs(storeName, occasion, now = Date.now()) {
  if (!occasion) return [];
  const entries = await idbGetAll(storeName);
  return entries.filter((entry) => (
    entry
    && entry.occasion === occasion
    && entry.blob
    && (!entry.validUntil || Number(entry.validUntil) >= now)
  ));
}

export async function getOccasionCacheStats(occasion, now = Date.now()) {
  if (!occasion) return { iconCount: 0, totalBytes: 0 };
  const entries = await readOccasionBlobs("icons", occasion, now);
  let totalBytes = 0;
  for (const entry of entries) {
    totalBytes += Number(entry.blob?.size || 0);
  }
  return { iconCount: entries.length, totalBytes };
}

export async function cacheAsset(storeName, key, remoteUrl, { occasion = "", validUntil = 0, name = "" } = {}) {
  const existing = await readCachedBlob(storeName, key, remoteUrl);
  if (existing) return existing;
  const inflightKey = `${storeName}:${key}:${remoteUrl}`;
  if (inflight.has(inflightKey)) return inflight.get(inflightKey);
  const task = (async () => {
    const response = await fetch(remoteUrl, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Asset fetch failed (${response.status})`);
    const blob = await response.blob();
    if (!blob.size) throw new Error("Empty asset blob");
    await idbPut(storeName, {
      key,
      occasion,
      url: remoteUrl,
      name,
      blob,
      validUntil: Number(validUntil) || Date.now() + 30 * 24 * 60 * 60 * 1000,
      cachedAt: Date.now(),
    });
    return blob;
  })().finally(() => inflight.delete(inflightKey));
  inflight.set(inflightKey, task);
  return task;
}

export function cacheAssetInBackground(storeName, key, remoteUrl, meta) {
  return cacheAsset(storeName, key, remoteUrl, meta).catch(() => null);
}
