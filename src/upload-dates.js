// Bin message IDs increase in upload order. Reposting a JSON manifest does not
// change the original media message, even when the file has multiple parts.
export function firstBinId(file) {
  let id = Infinity;
  for (const part of file.parts || []) {
    const value = Number(part.telegram_message_id);
    if (Number(part.part_number || 1) === 1 && Number.isSafeInteger(value) && value > 0) id = Math.min(id, value);
  }
  return Number.isFinite(id) ? id : null;
}

export function mergeUploadDate(record, previous, fallback) {
  const id = firstBinId(record);
  if (id && previous?.dated_bin_id === id) {
    record.dated_bin_id = id;
    record.uploaded_at = previous.uploaded_at;
  } else {
    const earlier = Number(previous?.uploaded_at || 0);
    record.uploaded_at = earlier && fallback ? Math.min(earlier, fallback) : earlier || fallback;
  }
}

export async function resolveUploadDates(files, lookup, save) {
  const pending = new Map();
  for (const file of files) {
    const id = firstBinId(file);
    if (!id || file.dated_bin_id === id || file.stale_manifest) continue;
    if (!pending.has(id)) pending.set(id, []);
    pending.get(id).push(file.file_id);
  }
  const ids = [...pending.keys()];
  let count = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const updates = [];
    for (const message of await lookup(batch)) {
      const id = Number(message?.id);
      if (!message?.media || !batch.includes(id)) continue;
      const raw = Number(message.date);
      const time = raw < 1e12 ? raw * 1000 : raw;
      if (!Number.isFinite(time) || time <= 0) continue;
      for (const fileId of pending.get(id)) updates.push({ fileId, id, time });
    }
    if (updates.length) await save(updates);
    count += updates.length;
  }
  return count;
}

// Re-read inside the write transaction so a concurrent transfer cannot be undone.
export function saveUploadDates(db, updates) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    const store = tx.objectStore("files");
    for (const { fileId, id, time } of updates) {
      const request = store.get(fileId);
      request.onsuccess = () => {
        const file = request.result;
        if (file && firstBinId(file) === id) store.put({ ...file, dated_bin_id: id, uploaded_at: time });
      };
    }
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
