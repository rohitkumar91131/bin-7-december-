import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const DAY_SCHEMA = "bean-work-day-v1";
const CATEGORY_SCHEMA = "bean-work-categories-v1";
const DAY_CAPTION = /^Work tasks (\d{4}-\d{2}-\d{2})$/;

function peerId(peer) { return String(peer?.id ?? peer?.channelId ?? peer?.chatId ?? ""); }
function titleOf(dialog) { return String(dialog?.title || dialog?.entity?.title || "").trim().toLowerCase(); }
function decode(data) { return Buffer.isBuffer(data) ? data.toString("utf8") : data instanceof Uint8Array ? Buffer.from(data).toString("utf8") : String(data || ""); }
function normalizeTask(task) { return { ...task, id: String(task.id || ""), date: String(task.date || ""), title: String(task.title || "").trim(), category: String(task.category || ""), status: ["pending", "in_progress", "completed"].includes(task.status) ? task.status : "pending", description: String(task.description || ""), attachments: Array.isArray(task.attachments) ? task.attachments : [], updated_at: String(task.updated_at || new Date().toISOString()) }; }

export class TelegramWorkService {
  constructor({ auth, store }) { this.auth = auth; this.store = store; this.busy = false; }

  async resolvePeer() {
    const client = this.auth.getClient();
    const saved = this.store.getSyncState("work_chat_id");
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    let dialog = saved ? dialogs.find(item => [item?.id, item?.entity?.id, item?.entity?.channelId].some(value => value !== undefined && String(value) === String(saved))) : null;
    if (!dialog) dialog = dialogs.find(item => titleOf(item) === "work");
    if (dialog) {
      const peer = dialog.entity || dialog;
      this.store.setSyncState("work_chat_id", peerId(dialog));
      return { client, peer };
    }
    const peer = await client.createChannel({ title: "Work", about: "Private daily task JSON files and task media for Mr. bean", megagroup: false });
    this.store.setSyncState("work_chat_id", peerId(peer));
    return { client, peer };
  }

  async sync() {
    if (this.busy) throw new Error("Work sync is already running");
    this.busy = true;
    try {
      const { client, peer } = await this.resolvePeer();
      const messages = Array.from(await client.getMessages(peer, { limit: 1000 }));
      const days = new Map(); let categoryMessage = null, scanned = 0;
      for (const message of messages) {
        const caption = String(message.message || "");
        if (caption === "Work categories") { if (!categoryMessage || Number(message.id) > Number(categoryMessage.id)) categoryMessage = message; continue; }
        const match = caption.match(DAY_CAPTION);
        if (!match) continue;
        const current = days.get(match[1]);
        if (!current || Number(message.id) > Number(current.id)) days.set(match[1], message);
      }
      let categories = this.store.getSyncState("work_categories") || [];
      if (categoryMessage) {
        this.store.setSyncState("work_categories_message", Number(categoryMessage.id));
        try { const data = JSON.parse(decode(await client.downloadMedia(categoryMessage))); if (data.schema === CATEGORY_SCHEMA && Array.isArray(data.categories)) categories = [...new Set([...categories, ...data.categories.filter(item => typeof item === "string")])]; } catch {}
      }
      for (const [day, message] of days) {
        this.store.setSyncState(`work_day:${day}`, Number(message.id));
        scanned++;
        try {
          const data = JSON.parse(decode(await client.downloadMedia(message)));
          if (data.schema !== DAY_SCHEMA || data.date !== day || !Array.isArray(data.tasks)) continue;
          const newer = data.tasks.map(normalizeTask).filter(task => task.id && task.title).filter(task => {
            const local = this.store.getWorkTask(task.id);
            return !local || task.updated_at >= local.updated_at;
          });
          this.store.upsertWorkTasks(newer);
          categories = [...new Set([...categories, ...(data.categories || []).filter(item => typeof item === "string"), ...newer.map(task => task.category).filter(Boolean)])];
        } catch {}
      }
      categories.sort((a, b) => a.localeCompare(b));
      this.store.setSyncState("work_categories", categories);
      if (!categoryMessage && categories.length) await this.publishCategories(categories, client, peer);
      return { tasks: this.store.listWorkTasks().length, categories, scannedDays: scanned };
    } finally { this.busy = false; }
  }

  list(query = {}) {
    return { items: this.store.listWorkTasks({ date: query.date, status: query.status, category: query.category, q: query.q }), categories: this.store.getSyncState("work_categories") || [] };
  }

  async save(input) {
    const task = normalizeTask(input || {});
    if (!task.id) task.id = randomUUID();
    if (!task.date || !/^\d{4}-\d{2}-\d{2}$/.test(task.date)) throw new TypeError("Task date must use YYYY-MM-DD");
    if (!task.title) throw new TypeError("Task title is required");
    task.updated_at = new Date().toISOString();
    this.store.upsertWorkTasks([task]);
    const categories = [...new Set([...(this.store.getSyncState("work_categories") || []), ...(task.category ? [task.category] : [])])].sort((a, b) => a.localeCompare(b));
    this.store.setSyncState("work_categories", categories);
    const { client, peer } = await this.resolvePeer();
    await this.publishDay(task.date, client, peer);
    await this.publishCategories(categories, client, peer);
    return task;
  }

  async remove(id) {
    const task = this.store.getWorkTask(id);
    if (!task) throw Object.assign(new Error("Work task not found"), { status: 404 });
    this.store.deleteWorkTask(id);
    const { client, peer } = await this.resolvePeer();
    await this.publishDay(task.date, client, peer);
    return { deleted: true, id };
  }

  async publishDay(day, client, peer) {
    const data = { schema: DAY_SCHEMA, date: day, updated_at: new Date().toISOString(), tasks: this.store.listWorkTasks({ date: day }) };
    await this.publish(`work-${day}.json`, `Work tasks ${day}`, data, `work_day:${day}`, client, peer);
  }

  async publishCategories(categories, client, peer) {
    const data = { schema: CATEGORY_SCHEMA, updated_at: new Date().toISOString(), categories };
    await this.publish("categories.json", "Work categories", data, "work_categories_message", client, peer);
  }

  async publish(name, caption, data, key, client, peer) {
    await mkdir(this.store.dataDir, { recursive: true, mode: 0o700 });
    const temporary = path.join(this.store.dataDir, `${randomUUID()}.json`);
    await writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
    try {
      const previous = this.store.getSyncState(key);
      if (previous) {
        const edited = await client.editMessage(peer, { message: Number(previous), file: temporary, text: caption, forceDocument: true });
        if (!edited?.id) throw new Error(`Telegram did not confirm ${name} update`);
      } else {
        const sent = await client.sendFile(peer, { file: temporary, caption });
        if (!sent?.id) throw new Error(`Telegram did not confirm ${name}`);
        this.store.setSyncState(key, Number(sent.id));
      }
    } finally { await rm(temporary, { force: true }); }
  }
}
