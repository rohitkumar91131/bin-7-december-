import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const SCHEMA = "bean-gallery-folders-v1";
function peerId(peer) { return String(peer?.id ?? peer?.channelId ?? peer?.chatId ?? ""); }

export class TelegramFolderService {
  constructor({ auth, store }) { this.auth = auth; this.store = store; this.busy = false; }

  async resolvePeer() {
    const client = this.auth.getClient();
    const saved = this.store.getSyncState("folders_chat_id");
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    let dialog = saved ? dialogs.find(item => [item?.id, item?.entity?.id, item?.entity?.channelId].some(value => value !== undefined && String(value) === String(saved))) : null;
    if (!dialog) dialog = dialogs.find(item => String(item?.title || item?.entity?.title || "").trim().toLowerCase() === "folders");
    if (dialog) { this.store.setSyncState("folders_chat_id", peerId(dialog)); return { client, peer: dialog.entity || dialog }; }
    const peer = await client.createChannel({ title: "Folders", about: "Mr. bean folder tree and file locations", megagroup: false });
    this.store.setSyncState("folders_chat_id", peerId(peer));
    return { client, peer };
  }

  async sync() {
    if (this.busy) throw new Error("Folder sync is already running");
    this.busy = true;
    try {
      const { client, peer } = await this.resolvePeer();
      const messages = Array.from(await client.getMessages(peer, { limit: 100 }));
      let newest = null;
      for (const message of messages) {
        const filename = message?.file?.name || message?.media?.document?.attributes?.find(item => item.fileName)?.fileName || "";
        if (!message?.media || !filename.toLowerCase().endsWith(".json")) continue;
        try {
          const data = JSON.parse(Buffer.from(await client.downloadMedia(message)).toString("utf8").replace(/^\uFEFF/, ""));
          if (data?.schema === SCHEMA && (!newest || Number(data.revision || 0) > Number(newest.revision || 0))) newest = data;
        } catch {}
      }
      if (newest) this.store.setFolderState(newest);
      return { ...this.store.getFolderState(), synced: Boolean(newest) };
    } finally { this.busy = false; }
  }

  get() { return this.store.getFolderState(); }

  async create({ name, parentId = null }) {
    const cleanName = this.validateName(name);
    const state = this.get();
    if (parentId && !state.folders.some(folder => folder.id === parentId)) throw new TypeError("Parent folder does not exist");
    if (state.folders.some(folder => folder.parentId === parentId && folder.name.toLowerCase() === cleanName.toLowerCase())) throw new Error("A folder with that name already exists here");
    state.folders.push({ id: randomUUID(), name: cleanName, parentId });
    await this.save(state);
    return state.folders.at(-1);
  }

  async rename(folderId, name) {
    const state = this.get();
    const folder = state.folders.find(item => item.id === folderId);
    if (!folder) throw Object.assign(new Error("Folder not found"), { status: 404 });
    const cleanName = this.validateName(name);
    if (state.folders.some(item => item.id !== folderId && item.parentId === folder.parentId && item.name.toLowerCase() === cleanName.toLowerCase())) throw new Error("A folder with that name already exists here");
    folder.name = cleanName;
    await this.save(state);
    return folder;
  }

  async remove(folderId) {
    const state = this.get();
    if (!state.folders.some(folder => folder.id === folderId)) throw Object.assign(new Error("Folder not found"), { status: 404 });
    if (state.folders.some(folder => folder.parentId === folderId)) throw new Error("Move or delete child folders first");
    const nextAssignments = Object.fromEntries(Object.entries(state.assignments).filter(([, assignment]) => assignment.folderId !== folderId));
    state.folders = state.folders.filter(folder => folder.id !== folderId);
    state.assignments = nextAssignments;
    await this.save(state);
    return { deleted: true, id: folderId };
  }

  async move(fileId, { folderId = null, hiddenFromHome = false } = {}) {
    if (!this.store.getFile(fileId)) throw Object.assign(new Error("File not found"), { status: 404 });
    const state = this.get();
    if (folderId && !state.folders.some(folder => folder.id === folderId)) throw new TypeError("Folder does not exist");
    if (folderId) state.assignments[fileId] = { folderId, hiddenFromHome: Boolean(hiddenFromHome) };
    else delete state.assignments[fileId];
    await this.save(state);
    return { fileId, folderId, hiddenFromHome: Boolean(hiddenFromHome) };
  }

  validateName(value) {
    const name = String(value || "").trim();
    if (!name || /[\/\\\0\x00-\x1f]/.test(name) || name.length > 100) throw new TypeError("Enter a valid folder name");
    return name;
  }

  async save(state) {
    state.revision = Number(state.revision || 0) + 1;
    state.updated_at = Date.now();
    const { client, peer } = await this.resolvePeer();
    const data = { schema: SCHEMA, ...state, hidden_from_home: Object.entries(state.assignments).filter(([, assignment]) => assignment.hiddenFromHome).map(([id]) => id) };
    await mkdir(this.store.dataDir, { recursive: true, mode: 0o700 });
    const temporary = path.join(this.store.dataDir, `${randomUUID()}.json`);
    await writeFile(temporary, JSON.stringify(data), { mode: 0o600 });
    try {
      const sent = await client.sendFile(peer, { file: temporary, caption: `Folders revision ${state.revision}` });
      if (!sent?.id) throw new Error("Telegram did not confirm the folder state");
      this.store.setSyncState("folders_state_message", Number(sent.id));
      this.store.setFolderState(state);
    } finally { await rm(temporary, { force: true }); }
    return this.get();
  }
}
