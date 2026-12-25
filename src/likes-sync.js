const prefix = "BEAN_GALLERY_LIKE_V1 ";

function merge(records, event) {
  if (!event || typeof event.file_id !== "string" || !event.file_id || typeof event.liked !== "boolean") return;
  const time = Number(event.updated_at) || 0;
  const previous = records.get(event.file_id);
  // On an exact tie, every device must choose the same result.
  if (!previous || time > previous.updated_at || (time === previous.updated_at && !event.liked)) {
    records.set(event.file_id, { file_id: event.file_id, liked: event.liked, updated_at: time });
  }
}

export function migrateLikes(ids = [], records = {}, pending = []) {
  const events = new Map();
  for (const file_id of ids) merge(events, { file_id, liked: true, updated_at: 0 });
  for (const event of [...Object.values(records), ...pending]) merge(events, event);
  // Reconcile with the whole channel once, including events missed by old cursors.
  return { records: events, pending: new Map(events), cursor: 0 };
}

export function editLikes(data, changes) {
  for (const [file_id, liked] of changes) {
    const updated_at = Math.max(Date.now(), (data.records.get(file_id)?.updated_at || 0) + 1);
    const event = { file_id, liked, updated_at };
    data.records.set(file_id, event);
    data.pending.set(file_id, event);
  }
}

async function readEvent(client, message) {
  const body = message.message || "";
  if (body.startsWith(prefix)) {
    try { return JSON.parse(body.slice(prefix.length)); } catch { return null; }
  }
  const name = message.file?.name || message.media?.document?.attributes?.find(a => a.fileName)?.fileName;
  if (!message.media || !name?.toLowerCase().endsWith(".json")) return null;
  const bytes = await client.downloadMedia(message);
  if (!bytes || !(bytes.size ?? bytes.byteLength ?? bytes.length)) throw new Error("Could not download a Likes update");
  const text = await new Blob([bytes]).text();
  try {
    const payload = JSON.parse(text.replace(/^\uFEFF/, ""));
    return payload?.schema === "bean-gallery-like-v1" ? payload.event : null;
  } catch (error) {
    if (name.startsWith("like-")) throw error;
    return null;
  }
}

export async function syncChannel({ client, peer, read, update }, full = false) {
  const cursor = full ? 0 : (await read()).cursor;
  let newest = cursor, offsetId = 0;
  const remote = new Map();
  while (true) {
    const messages = Array.from(await client.getMessages(peer, { limit: 100, minId: cursor, offsetId }));
    if (!messages.length) break;
    for (const message of messages) {
      if (Number(message.id) <= cursor) continue;
      newest = Math.max(newest, Number(message.id));
      merge(remote, await readEvent(client, message));
    }
    const oldest = Math.min(...messages.map(m => Number(m.id)));
    if (messages.length < 100 || oldest <= cursor + 1) break;
    if (offsetId && oldest >= offsetId) throw new Error("Likes history did not advance");
    offsetId = oldest;
  }

  // Read the latest local edits inside each transaction, never across network awaits.
  const data = await update(current => {
    for (const event of remote.values()) merge(current.records, event);
    for (const [id, event] of (full ? current.records : current.pending)) {
      const other = remote.get(id);
      const winner = current.records.get(id);
      if (other && winner.updated_at === other.updated_at && winner.liked === other.liked) current.pending.delete(id);
      else current.pending.set(id, event);
    }
    current.cursor = Math.max(newest, current.cursor);
  });
  for (const event of data.pending.values()) {
    await client.sendMessage(peer, { message: prefix + JSON.stringify(event), parseMode: false });
    await update(current => {
      if (current.pending.get(event.file_id)?.updated_at === event.updated_at) current.pending.delete(event.file_id);
    });
  }
}
