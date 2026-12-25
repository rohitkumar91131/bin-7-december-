const PREFIX = "BEAN_GALLERY_LIKE_V1 ";
const CHANNEL_TITLE = "Likes Private Channel";

function peerId(peer) { return String(peer?.id ?? peer?.channelId ?? peer?.chatId ?? ""); }
function validEvent(event) {
  if (!event || typeof event.file_id !== "string" || typeof event.liked !== "boolean") return null;
  return { file_id: event.file_id, liked: event.liked, updated_at: Number(event.updated_at) || 0 };
}
function messageName(message) { return message?.file?.name || message?.media?.document?.attributes?.find(attribute => attribute.fileName)?.fileName || ""; }

export class TelegramLikesService {
  constructor({ auth, store }) { this.auth = auth; this.store = store; this.syncing = false; }

  async resolvePeer() {
    const client = this.auth.getClient();
    const saved = this.store.getSyncState("likes_chat_id");
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    let dialog = saved ? dialogs.find(item => [item?.id, item?.entity?.id, item?.entity?.channelId].some(value => value !== undefined && String(value) === String(saved))) : null;
    if (!dialog) dialog = dialogs.find(item => String(item?.title || item?.entity?.title || "").trim().toLowerCase() === CHANNEL_TITLE.toLowerCase());
    if (dialog) return { client, peer: dialog.entity || dialog, id: peerId(dialog) };
    const peer = await client.createChannel({ title: CHANNEL_TITLE, about: "Mr. bean likes sync", megagroup: false });
    const id = peerId(peer);
    if (!id) throw new Error("Telegram did not return the Likes channel ID");
    this.store.setSyncState("likes_chat_id", id);
    return { client, peer, id };
  }

  async readEvent(message, client) {
    const text = String(message?.message || "");
    if (text.startsWith(PREFIX)) { try { return validEvent(JSON.parse(text.slice(PREFIX.length))); } catch { return null; } }
    if (!message?.media || !messageName(message).toLowerCase().endsWith(".json")) return null;
    const data = await client.downloadMedia(message);
    if (!data?.length) throw new Error("Could not download Likes update");
    try {
      const payload = JSON.parse(Buffer.from(data || []).toString("utf8").replace(/^\uFEFF/, ""));
      return payload?.schema === "bean-gallery-like-v1" ? validEvent(payload.event) : null;
    } catch { return null; }
  }

  async sync() {
    if (this.syncing) throw new Error("Likes sync is already running");
    this.syncing = true;
    try {
      const { client, peer } = await this.resolvePeer();
      let cursor = Number(this.store.getSyncState("likes_cursor") || 0);
      let newest = cursor, scanned = 0, offsetId = 0;
      while (true) {
        const params = cursor ? { limit: 100, minId: cursor, reverse: true } : { limit: 100, ...(offsetId ? { offsetId } : {}) };
        const messages = Array.from(await client.getMessages(peer, params));
        if (!messages.length) break;
        for (const message of messages) {
          scanned++;
          const messageId = Number(message.id || 0);
          newest = Math.max(newest, messageId);
          const event = await this.readEvent(message, client);
          const previous = event && this.store.getLike(event.file_id);
          if (event && (!previous || event.updated_at > previous.updated_at || (event.updated_at === previous.updated_at && !event.liked))) {
            this.store.setLike(event.file_id, event.liked, event.updated_at, true);
          }
        }
        if (cursor) {
          const batchNewest = Math.max(...messages.map(message => Number(message.id) || 0));
          if (messages.length < 100 || batchNewest <= cursor) break;
          cursor = batchNewest;
        } else {
          offsetId = Math.min(...messages.map(message => Number(message.id) || 0));
          if (messages.length < 100 || !offsetId) break;
        }
      }
      if (newest) this.store.setSyncState("likes_cursor", newest);
      return { count: this.store.listLikes().length, scanned };
    } finally { this.syncing = false; }
  }

  async setLike(fileId, liked) {
    const file = this.store.getFile(fileId);
    if (!file) throw Object.assign(new Error("File not found"), { status: 404 });
    if (typeof liked !== "boolean") throw new TypeError("liked must be true or false");
    const event = { file_id: fileId, liked, updated_at: Math.max(Date.now(), (this.store.getLike(fileId)?.updated_at || 0) + 1) };
    const { client, peer } = await this.resolvePeer();
    await client.sendMessage(peer, { message: PREFIX + JSON.stringify(event), parseMode: false });
    this.store.setLike(fileId, liked, event.updated_at);
    return { ...event, count: this.store.listLikes().length };
  }

  list() { return this.store.listLikes(); }
}
