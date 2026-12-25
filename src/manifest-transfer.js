// A batch can contain several files and even different versions of the same path.
export function splitManifest(manifest, file, timestamp) {
  if (manifest?.schema !== "ubuntu-linked-backup-v1") throw new Error("Unsupported source manifest.");
  const matches = row => row.path === file.path &&
    Number(row.original_size || 0) === Number(file.original_size) &&
    String(row.mtime_ns || "0") === String(file.mtime_ns);
  const original_uploaded_at = uploadTime(manifest, timestamp);
  const moving = { ...manifest, original_uploaded_at, parts: [], assets: [], gallery_operations: [] };
  const remaining = { ...manifest, original_uploaded_at, parts: [], assets: [] };
  for (const field of ["parts", "assets"]) {
    for (const row of manifest[field] || []) (matches(row) ? moving : remaining)[field].push(row);
  }
  if (!moving.parts.length && !moving.assets.length) throw new Error("The source no longer contains this version. Sync and retry.");
  return {
    moving,
    remainder: remaining.parts.length || remaining.assets.length || remaining.gallery_operations?.length ? remaining : null,
  };
}

export function copyManifest(manifest, file, id) {
  const path = `browser/copies/${id}/${file.display_name}`;
  return {
    ...manifest, batch_id: id, original_uploaded_at: file.uploaded_at,
    parts: manifest.parts.map(part => ({ ...part, path })),
    assets: manifest.assets.map(asset => ({ ...asset, path })),
  };
}

export function uploadTime(manifest, timestamp) {
  return manifest.thumbnail_for ? 0 : Number(manifest.original_uploaded_at) || Date.parse(manifest.generated_at) || timestamp;
}

// Merge old JSON-channel operations with newer folder metadata, even on a stale device.
export function galleryHistory(operations, folders) {
  const events = Object.entries(folders?.recycle_state || {}).map(([old_file_id, change]) =>
    ({ old_file_id, type: change.deleted ? "delete" : "restore", updated_at: change.time }));
  return [...(operations || []), ...events].sort((a, b) => (a.updated_at || 0) - (b.updated_at || 0));
}

export function missingHomeManifest(file, homeId, messages) {
  return Boolean(file.parts?.length) && file.parts.every(row => {
    if (row.manifest_chat_id && row.manifest_chat_id !== homeId) return false;
    const message = messages.get(row.manifest_message_id);
    return message === null || (message instanceof Set && !message.has(row.part_id));
  });
}
