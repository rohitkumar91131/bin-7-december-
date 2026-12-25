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
  return { records: events, pending: new Map(pending.map(event => [event.file_id, event])), cursor: 0 };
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

// The caption is attached to the actual backup manifest. No extra status post.
export function manifestCaption(event) {
  return `${event.liked ? "BeanLiked" : "BeanLikeReturn"} ${event.file_id} ${event.updated_at}`;
}

export function manifestEvent(message) {
  const match = /^(BeanLiked|BeanLikeReturn) (\S+) (\d+)$/.exec(message.message || "");
  if (!match || !message.media) return null;
  return { file_id: match[2], liked: match[1] === "BeanLiked", updated_at: Number(match[3]) };
}

async function scan(client, peer, cursor, returned, visit) {
  let newest = cursor, offsetId = 0;
  while (true) {
    const messages = Array.from(await client.getMessages(peer, {
      limit: 100, minId: cursor, offsetId, ...(returned ? { search: "BeanLikeReturn" } : {}),
    }));
    if (!messages.length) break;
    for (const message of messages) {
      if (Number(message.id) <= cursor) continue;
      newest = Math.max(newest, Number(message.id));
      await visit(message);
    }
    const oldest = Math.min(...messages.map(m => Number(m.id)));
    if (messages.length < 100 || oldest <= cursor + 1) break;
    if (offsetId && oldest >= offsetId) throw new Error("Likes history did not advance");
    offsetId = oldest;
  }
  return newest;
}

export async function syncChannel({ client, peer, jsonPeer, read, update, index, move, cleanup, onScan }, full = false) {
  const acknowledge = event => update(current => {
    if (current.pending.get(event.file_id)?.updated_at === event.updated_at) current.pending.delete(event.file_id);
    if (current.cleanup?.event.file_id === event.file_id && current.cleanup.event.updated_at === event.updated_at) delete current.cleanup;
  });
  const before = await read();
  if (before.cleanup) {
    await cleanup(before.cleanup.groups);
    await acknowledge(before.cleanup.event);
  }
  const remote = new Map();
  const imports = [];
  const visit = returned => async message => {
    onScan?.();
    const event = manifestEvent(message);
    if (event && event.liked !== returned) {
      imports.push({ message, event });
      merge(remote, event);
    } else if (!returned && !event) merge(remote, await readEvent(client, message));
  };
  const cursor = await scan(client, peer, full ? 0 : before.cursor, false, visit(false));
  const returnedCursor = jsonPeer ? await scan(client, jsonPeer, full ? 0 : before.returnedCursor || 0, true, visit(true)) : 0;
  // Index all parts of the newest transfer before advancing either cursor.
  for (const { message, event } of imports) {
    const winner = remote.get(event.file_id);
    if (winner.updated_at === event.updated_at && winner.liked === event.liked) {
      await index(message, event.liked ? peer : jsonPeer, event);
    }
  }
  const data = await update(current => {
    for (const event of remote.values()) {
      merge(current.records, event);
      const pending = current.pending.get(event.file_id);
      if (pending && current.records.get(event.file_id).liked !== pending.liked) current.pending.delete(event.file_id);
    }
    current.cursor = Math.max(cursor, current.cursor);
    current.returnedCursor = Math.max(returnedCursor, current.returnedCursor || 0);
  });
  for (const event of data.pending.values()) {
    await move(event);
    await acknowledge(event);
  }
}
