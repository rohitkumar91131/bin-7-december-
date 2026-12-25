import { manifestCaption, syncChannel } from "../src/likes-sync.js";
import { transferManifests } from "../src/manifest-transfer.js";
import { TelegramGalleryService } from "./telegram-gallery.js";

const CHANNEL_TITLE = "Likes Private Channel";

function peerId(peer) { return String(peer?.id ?? peer?.channelId ?? peer?.chatId ?? ""); }
function messageName(message) { return message?.file?.name || message?.media?.document?.attributes?.find(attribute => attribute.fileName)?.fileName || ""; }

export class TelegramLikesService {
  constructor({ auth, store }) { this.gallery = new TelegramGalleryService({ auth, store }); this.auth = auth; this.store = store; this.syncing = false; }

  async resolvePeer() {
    const client = this.auth.getClient();
    const saved = this.store.getSyncState("likes_chat_id");
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    let dialog = saved ? dialogs.find(item => [item?.id, item?.entity?.id, item?.entity?.channelId].some(value => value !== undefined && String(value) === String(saved))) : null;
    if (!dialog) dialog = dialogs.find(item => String(item?.title || item?.entity?.title || "").trim().toLowerCase() === CHANNEL_TITLE.toLowerCase());
    const jsonId = this.gallery.selection()?.json;
    const jsonDialog = dialogs.find(item => jsonId && [peerId(item), peerId(item.entity)].includes(String(jsonId)));
    const jsonPeer = jsonDialog?.entity || jsonDialog;
    if (dialog) return { client, peer: dialog.entity || dialog, id: peerId(dialog), jsonPeer };
    const peer = await client.createChannel({ title: CHANNEL_TITLE, about: "Mr. bean likes sync", megagroup: false });
    const id = peerId(peer);
    if (!id) throw new Error("Telegram did not return the Likes channel ID");
    this.store.setSyncState("likes_chat_id", id);
    return { client, peer, id, jsonPeer };
  }

  async sync() {
    if (this.syncing) throw new Error("Likes sync is already running");
    this.syncing = true;
    try {
      const { client, peer, jsonPeer } = await this.resolvePeer();
      const data = {
        records: new Map(), pending: new Map(),
        cursor: Number(this.store.getSyncState("likes_cursor") || 0),
        returnedCursor: Number(this.store.getSyncState("likes_return_cursor") || 0),
      };
      let scanned = 0;
      await syncChannel({
        client, peer, jsonPeer, read: () => data,
        index: async (message, source) => {
          if (!await this.gallery.processMessage(message, peerId(source))) throw new Error("Could not index Likes JSON");
        },
        update: change => {
          change(data);
          for (const event of data.records.values()) {
            const previous = this.store.getLike(event.file_id);
            if (!previous || event.updated_at > previous.updated_at || (event.updated_at === previous.updated_at && !event.liked)) {
              this.store.setLike(event.file_id, event.liked, event.updated_at, true);
            }
          }
          this.store.setSyncState("likes_cursor", data.cursor);
          this.store.setSyncState("likes_return_cursor", data.returnedCursor);
          return data;
        },
        onScan: () => scanned++,
      });
      return { count: this.store.listLikes().length, scanned };
    } finally { this.syncing = false; }
  }

  async setLike(fileId, liked) {
    const file = this.store.getFile(fileId);
    if (!file) throw Object.assign(new Error("File not found"), { status: 404 });
    if (typeof liked !== "boolean") throw new TypeError("liked must be true or false");
    const event = { file_id: fileId, liked, updated_at: Math.max(Date.now(), (this.store.getLike(fileId)?.updated_at || 0) + 1) };
    const { client, peer, jsonPeer } = await this.resolvePeer();
    if (!jsonPeer || peerId(peer) === peerId(jsonPeer)) throw new Error("Select a separate JSON backup channel first");
    const source = { ...file.payload, path: file.path, original_size: file.size };
    const normalized = id => String(id).replace(/^-100/, "");
    const moved = await transferManifests(source, liked ? peer : jsonPeer, {
      client, jsonPeer, peerId, messageName, label: manifestCaption(event), repost: !liked,
      peerForManifestChat: id => [jsonPeer, peer].find(item => normalized(peerId(item)) === normalized(id)),
      manifestTimestamp: message => message.date instanceof Date ? message.date.getTime() : Number(message.date || 0) * 1000,
      postManifestToPeer: async (target, manifest, caption) => {
        const file = new File([JSON.stringify(manifest)], "media-manifest.json", { type: "application/json" });
        const sent = await client.sendFile(target, { file, caption });
        if (!sent?.id || !await this.gallery.processMessage(sent, peerId(target), await file.arrayBuffer())) {
          throw new Error("Could not confirm the destination manifest");
        }
      },
    });
    if (!moved) throw new Error("Sync the source JSON before liking this file");
    this.store.setLike(fileId, liked, event.updated_at);
    return { ...event, count: this.store.listLikes().length };
  }

  list() { return this.store.listLikes(); }
}
