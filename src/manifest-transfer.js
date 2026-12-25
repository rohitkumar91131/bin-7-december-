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

export async function transferManifests(file, destinationPeer, {
  client, jsonPeer, peerId, peerForManifestChat, postManifestToPeer, messageName, manifestTimestamp,
  label = "Mr. bean moved file manifest", repost = false, confirmed,
}) {
  const entries = [...(file.parts || []), ...(file.assets || [])];
  const sources = new Map();
  for (const entry of entries) {
    const chatId = entry.manifest_chat_id || peerId(jsonPeer);
    // A legacy like only had a status record. Repost its JSON with the return
    // caption so other devices can distinguish an unlike from that old record.
    if (chatId === peerId(destinationPeer) && !repost) continue;
    const peer = peerForManifestChat(chatId);
    if (!peer) throw new Error("A source folder channel for this file could not be found. Reconnect and sync before moving it.");
    const ids = sources.get(chatId) || new Set();
    if (!Number(entry.manifest_message_id)) throw new Error("Missing source manifest ID. Sync before retrying.");
    ids.add(Number(entry.manifest_message_id));
    sources.set(chatId, ids);
  }
  if (!entries.length) return false;
  if (!sources.size) return true;
  const plans = [];
  for (const [chatId, idSet] of sources) {
    const sourcePeer = peerForManifestChat(chatId);
    const ids = [...idSet];
    for (let offset = 0; offset < ids.length; offset += 100) {
      const messages = Array.from(await client.getMessages(sourcePeer, { ids: ids.slice(offset, offset + 100) }));
      for (const id of ids.slice(offset, offset + 100)) {
        const message = messages.find(item => Number(item?.id) === id);
        if (!message?.media || !messageName(message).toLowerCase().endsWith(".json")) {
          throw new Error("Missing source JSON. Sync before retrying.");
        }
        const bytes = await client.downloadMedia(message);
        const text = await new Blob([bytes]).text();
        const manifest = JSON.parse(text.replace(/^\uFEFF/, ""));
        const split = splitManifest(manifest, file, manifestTimestamp(message));
        plans.push({ ...split, peer: sourcePeer, id });
      }
    }
  }
  if (!plans.length) return false;
  for (const { moving, remainder, peer } of plans) {
    if (remainder) await postManifestToPeer(peer, remainder, "Mr. bean remaining file records");
    await postManifestToPeer(destinationPeer, moving, label);
  }
  const byPeer = new Map();
  for (const plan of plans) {
    const key = peerId(plan.peer), group = byPeer.get(key) || { peer: plan.peer, ids: [] };
    group.ids.push(plan.id); byPeer.set(key, group);
  }
  // Persist the exact source IDs only after all replacement uploads succeeded.
  if (confirmed) await confirmed([...byPeer].map(([chatId, { ids }]) => ({ chatId, ids })));
  for (const group of byPeer.values()) {
    for (let offset = 0; offset < group.ids.length; offset += 100) {
      await client.deleteMessages(group.peer, group.ids.slice(offset, offset + 100), { revoke: true });
    }
  }
  return true;
}
