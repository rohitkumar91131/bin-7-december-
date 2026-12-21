import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_PAGE_SIZE = 60;
const MAX_PAGE_SIZE = 200;
const TYPE_FILTERS = {
  photo: "mime LIKE 'image/%'", video: "mime LIKE 'video/%'",
  audio: "mime LIKE 'audio/%'", pdf: "(mime = 'application/pdf' OR lower(name) LIKE '%.pdf')",
  html: "(lower(name) LIKE '%.html' OR lower(name) LIKE '%.htm')",
  csv: "(lower(name) LIKE '%.csv' OR lower(name) LIKE '%.tsv')",
  archive: "(lower(name) LIKE '%.zip' OR lower(name) LIKE '%.7z' OR lower(name) LIKE '%.rar' OR lower(name) LIKE '%.tar' OR lower(name) LIKE '%.gz')",
};

export function defaultDataPaths(env = process.env, home = os.homedir()) {
  const dataHome = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  const cacheHome = env.XDG_CACHE_HOME || path.join(home, ".cache");
  return {
    dataDir: path.join(dataHome, "bean-gallery"),
    cacheDir: path.join(cacheHome, "bean-gallery"),
  };
}

function safeLimit(raw) {
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? Math.max(1, Math.min(MAX_PAGE_SIZE, value)) : DEFAULT_PAGE_SIZE;
}

function encodeCursor(file) {
  return Buffer.from(JSON.stringify([file.modified_at, file.file_id])).toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2 || !Number.isFinite(parsed[0]) || typeof parsed[1] !== "string") return null;
    return parsed;
  } catch { return null; }
}

function normalizeFile(file) {
  if (!file || typeof file.file_id !== "string" || !file.file_id.trim()) throw new TypeError("file_id must be a non-empty string");
  if (typeof file.name !== "string" || !file.name.trim()) throw new TypeError("name must be a non-empty string");
  return {
    file_id: file.file_id,
    name: file.name,
    path: typeof file.path === "string" ? file.path : "",
    mime: typeof file.mime === "string" ? file.mime.toLowerCase() : "application/octet-stream",
    size: Number.isSafeInteger(file.size) && file.size >= 0 ? file.size : 0,
    modified_at: Number.isFinite(file.modified_at) ? Math.trunc(file.modified_at) : Date.now(),
    hidden: file.hidden ? 1 : 0,
    payload: JSON.stringify(file.payload ?? {}),
  };
}

export function openDataStore(options = {}) {
  const paths = options.dataDir && options.cacheDir ? options : defaultDataPaths();
  const dataDir = options.dataDir || paths.dataDir;
  const cacheDir = options.cacheDir || paths.cacheDir;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(path.join(cacheDir, "thumbnails"), { recursive: true, mode: 0o700 });
  mkdirSync(path.join(cacheDir, "files"), { recursive: true, mode: 0o700 });
  const dbPath = options.dbPath || path.join(dataDir, "gallery.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      file_id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT 'application/octet-stream', size INTEGER NOT NULL DEFAULT 0,
      modified_at INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS files_recent_idx ON files(modified_at DESC, file_id DESC);
    CREATE INDEX IF NOT EXISTS files_path_idx ON files(path);
    CREATE INDEX IF NOT EXISTS files_mime_idx ON files(mime);
    CREATE TABLE IF NOT EXISTS folders (
      folder_id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT,
      payload TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS file_folders (
      file_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL, hidden_from_home INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS file_folders_folder_idx ON file_folders(folder_id);
    CREATE TABLE IF NOT EXISTS sync_state (
      key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS likes (
      file_id TEXT PRIMARY KEY, liked INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS work_tasks (
      id TEXT PRIMARY KEY, date TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending', updated_at TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS work_tasks_date_idx ON work_tasks(date DESC, updated_at DESC);
    CREATE TABLE IF NOT EXISTS files_search_map (
      file_id TEXT PRIMARY KEY REFERENCES files(file_id) ON DELETE CASCADE,
      search_rowid INTEGER NOT NULL UNIQUE
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS files_search USING fts5(name, path, tokenize='unicode61 remove_diacritics 2');
  `);

  const upsertStatement = db.prepare(`INSERT INTO files(file_id,name,path,mime,size,modified_at,hidden,payload)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET name=excluded.name,path=excluded.path,
    mime=excluded.mime,size=excluded.size,modified_at=excluded.modified_at,hidden=excluded.hidden,payload=excluded.payload`);
  const searchLookup = db.prepare("SELECT search_rowid FROM files_search_map WHERE file_id = ?");
  const searchDelete = db.prepare("DELETE FROM files_search WHERE rowid = ?");
  const searchInsertWithId = db.prepare("INSERT INTO files_search(rowid,name,path) VALUES(?,?,?)");
  const searchInsertNew = db.prepare("INSERT INTO files_search(name,path) VALUES(?,?)");
  const searchMapInsert = db.prepare(`INSERT INTO files_search_map(file_id,search_rowid) VALUES(?,?)
    ON CONFLICT(file_id) DO UPDATE SET search_rowid=excluded.search_rowid`);
  function upsertFiles(files) {
    if (!Array.isArray(files)) throw new TypeError("files must be an array");
    const rows = files.map(normalizeFile);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const file of rows) {
        upsertStatement.run(file.file_id, file.name, file.path, file.mime, file.size, file.modified_at, file.hidden, file.payload);
        const existing = searchLookup.get(file.file_id);
        if (existing) {
          searchDelete.run(existing.search_rowid);
          searchInsertWithId.run(existing.search_rowid, file.name, file.path);
          searchMapInsert.run(file.file_id, existing.search_rowid);
        } else {
          const result = searchInsertNew.run(file.name, file.path);
          searchMapInsert.run(file.file_id, Number(result.lastInsertRowid));
        }
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return rows.length;
  }

  function listFiles(query = {}) {
    const limit = safeLimit(query.limit);
    const clauses = [query.hidden === "all" ? "1=1" : query.hidden === "1" || query.hidden === 1 || query.hidden === true ? "f.hidden = 1" : "f.hidden = 0"];
    const params = [];
    if (query.folder) { clauses.push("f.path = ? OR f.path LIKE ?"); params.push(query.folder, `${query.folder}/%`); }
    if (query.folderId && query.folderId !== "home") { clauses.push("EXISTS(SELECT 1 FROM file_folders ff WHERE ff.file_id=f.file_id AND ff.folder_id=?)"); params.push(query.folderId); }
    if (query.folderId === "home") clauses.push("NOT EXISTS(SELECT 1 FROM file_folders ff WHERE ff.file_id=f.file_id AND ff.hidden_from_home=1)");
    const type = String(query.type || "").toLowerCase();
    if (TYPE_FILTERS[type]) clauses.push(TYPE_FILTERS[type]);
    if (query.liked === "1" || query.liked === 1 || query.liked === true) clauses.push("EXISTS(SELECT 1 FROM likes l WHERE l.file_id=f.file_id AND l.liked=1)");
    const search = String(query.q || "").trim();
    if (search) {
      const expression = search.split(/\s+/).filter(Boolean).map(word => `"${word.replaceAll('"', '""')}"`).join(" AND ");
      clauses.push("f.file_id IN (SELECT file_id FROM files_search_map WHERE search_rowid IN (SELECT rowid FROM files_search WHERE files_search MATCH ?))");
      params.push(expression);
    }
    const cursor = decodeCursor(query.cursor);
    if (query.cursor && !cursor) throw new TypeError("cursor is invalid");
    const order = query.sort === "oldest" ? "ASC" : "DESC";
    if (cursor) {
      const operator = order === "ASC" ? ">" : "<";
      clauses.push(`(f.modified_at ${operator} ? OR (f.modified_at = ? AND f.file_id ${operator} ?))`);
      params.push(cursor[0], cursor[0], cursor[1]);
    }
    const rows = db.prepare(`SELECT f.file_id,f.name,f.path,f.mime,f.size,f.modified_at,f.hidden,f.payload,
      EXISTS(SELECT 1 FROM likes l WHERE l.file_id=f.file_id AND l.liked=1) AS liked
      FROM files f WHERE ${clauses.map(value => `(${value})`).join(" AND ")}
      ORDER BY f.modified_at ${order}, f.file_id ${order} LIMIT ?`).all(...params, limit + 1);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).map(row => ({ ...row, payload: JSON.parse(row.payload), hidden: Boolean(row.hidden), liked: Boolean(row.liked) }));
    return { items: page, nextCursor: hasMore ? encodeCursor(page.at(-1)) : null, hasMore };
  }

  function countFiles() { return Number(db.prepare("SELECT COUNT(*) AS count FROM files WHERE hidden=0").get().count); }
  function getFile(fileId) {
    const row = db.prepare("SELECT f.*, EXISTS(SELECT 1 FROM likes l WHERE l.file_id=f.file_id AND l.liked=1) AS liked FROM files f WHERE f.file_id=?").get(fileId);
    return row ? { ...row, payload: JSON.parse(row.payload), hidden: Boolean(row.hidden), liked: Boolean(row.liked) } : null;
  }
  function deleteFile(fileId) {
    const indexed = searchLookup.get(fileId);
    if (indexed) searchDelete.run(indexed.search_rowid);
    const result = db.prepare("DELETE FROM files WHERE file_id=?").run(fileId);
    db.prepare("DELETE FROM likes WHERE file_id=?").run(fileId);
    return Number(result.changes) > 0;
  }
  function setFileHidden(fileId, hidden = true) {
    const result = db.prepare("UPDATE files SET hidden=? WHERE file_id=?").run(hidden ? 1 : 0, fileId);
    return Number(result.changes) > 0;
  }
  function pathExists(filePath, exceptFileId = "") {
    return Boolean(db.prepare("SELECT 1 AS found FROM files WHERE path=? AND file_id<>? LIMIT 1").get(filePath, exceptFileId));
  }
  function setLike(fileId, liked, updatedAt = Date.now()) {
    if (!getFile(fileId)) return false;
    db.prepare(`INSERT INTO likes(file_id,liked,updated_at) VALUES(?,?,?)
      ON CONFLICT(file_id) DO UPDATE SET liked=excluded.liked,updated_at=excluded.updated_at`).run(fileId, liked ? 1 : 0, updatedAt);
    return true;
  }
  function getLike(fileId) {
    const row = db.prepare("SELECT file_id,liked,updated_at FROM likes WHERE file_id=?").get(fileId);
    return row ? { file_id: row.file_id, liked: Boolean(row.liked), updated_at: row.updated_at } : null;
  }
  function listLikes() { return db.prepare("SELECT file_id,liked,updated_at FROM likes WHERE liked=1 ORDER BY updated_at DESC").all().map(row => ({ file_id: row.file_id, liked: Boolean(row.liked), updated_at: row.updated_at })); }
  function upsertWorkTasks(tasks) {
    if (!Array.isArray(tasks)) throw new TypeError("tasks must be an array");
    const save = db.prepare(`INSERT INTO work_tasks(id,date,title,category,status,updated_at,payload) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET date=excluded.date,title=excluded.title,category=excluded.category,status=excluded.status,updated_at=excluded.updated_at,payload=excluded.payload`);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const task of tasks) {
        if (!task || typeof task.id !== "string" || !task.id || !/^\d{4}-\d{2}-\d{2}$/.test(String(task.date || "")) || !String(task.title || "").trim()) throw new TypeError("Each task requires id, YYYY-MM-DD date and title");
        const normalized = { ...task, title: String(task.title).trim(), category: String(task.category || ""), status: ["pending", "in_progress", "completed"].includes(task.status) ? task.status : "pending", updated_at: String(task.updated_at || new Date().toISOString()), attachments: Array.isArray(task.attachments) ? task.attachments : [] };
        save.run(normalized.id, normalized.date, normalized.title, normalized.category, normalized.status, normalized.updated_at, JSON.stringify(normalized));
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return tasks.length;
  }
  function listWorkTasks(query = {}) {
    const clauses = ["1=1"], params = [];
    if (query.date) { clauses.push("date=?"); params.push(query.date); }
    if (query.status && query.status !== "all") { clauses.push("status=?"); params.push(query.status); }
    if (query.category) { clauses.push("category=?"); params.push(query.category); }
    if (query.q) { clauses.push("lower(title || ' ' || category || ' ' || payload) LIKE ?"); params.push(`%${String(query.q).toLowerCase()}%`); }
    return db.prepare(`SELECT payload FROM work_tasks WHERE ${clauses.join(" AND ")} ORDER BY date DESC,updated_at DESC`).all(...params).map(row => JSON.parse(row.payload));
  }
  function getWorkTask(id) {
    const row = db.prepare("SELECT payload FROM work_tasks WHERE id=?").get(id);
    return row ? JSON.parse(row.payload) : null;
  }
  function deleteWorkTask(id) { return Number(db.prepare("DELETE FROM work_tasks WHERE id=?").run(id).changes) > 0; }
  function getFolderState() {
    const folders = db.prepare("SELECT folder_id AS id,name,parent_id AS parentId,payload FROM folders ORDER BY name COLLATE NOCASE").all().map(row => ({ id: row.id, name: row.name, parentId: row.parentId, ...JSON.parse(row.payload) }));
    const assignments = Object.fromEntries(db.prepare("SELECT file_id,folder_id,hidden_from_home FROM file_folders").all().map(row => [row.file_id, { folderId: row.folder_id, hiddenFromHome: Boolean(row.hidden_from_home) }]));
    const extra = getSyncState("folder_extra") || {};
    return { revision: extra.revision || 0, folders, assignments, root_channel_ids: extra.root_channel_ids || {}, updated_at: extra.updated_at || null };
  }
  function setFolderState(state) {
    if (!state || !Array.isArray(state.folders) || !state.assignments || typeof state.assignments !== "object") throw new TypeError("Invalid folder state");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("DELETE FROM folders; DELETE FROM file_folders;");
      const saveFolder = db.prepare("INSERT INTO folders(folder_id,name,parent_id,payload) VALUES(?,?,?,?)");
      for (const folder of state.folders) {
        if (!folder || typeof folder.id !== "string" || !folder.id || !String(folder.name || "").trim()) throw new TypeError("Every folder requires an ID and name");
        const { id, name, parentId = null, ...payload } = folder;
        saveFolder.run(id, String(name).trim(), parentId || null, JSON.stringify(payload));
      }
      const known = new Set(state.folders.map(folder => folder.id));
      const saveAssignment = db.prepare("INSERT INTO file_folders(file_id,folder_id,hidden_from_home) VALUES(?,?,?)");
      for (const [fileId, value] of Object.entries(state.assignments)) {
        const folderId = typeof value === "string" ? value : value?.folderId;
        if (!known.has(folderId)) continue;
        saveAssignment.run(fileId, folderId, value?.hiddenFromHome || (Array.isArray(state.hidden_from_home) && state.hidden_from_home.includes(fileId)) ? 1 : 0);
      }
      setSyncState("folder_extra", { revision: Number(state.revision || 0), root_channel_ids: state.root_channel_ids || {}, updated_at: state.updated_at || null });
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  function assignFile(fileId, folderId, hiddenFromHome = false) {
    if (!getFile(fileId)) return false;
    if (folderId && !db.prepare("SELECT 1 AS found FROM folders WHERE folder_id=?").get(folderId)) throw new TypeError("Folder does not exist");
    if (!folderId) db.prepare("DELETE FROM file_folders WHERE file_id=?").run(fileId);
    else db.prepare(`INSERT INTO file_folders(file_id,folder_id,hidden_from_home) VALUES(?,?,?)
      ON CONFLICT(file_id) DO UPDATE SET folder_id=excluded.folder_id,hidden_from_home=excluded.hidden_from_home`).run(fileId, folderId, hiddenFromHome ? 1 : 0);
    return true;
  }
  function setSyncState(key, value) {
    db.prepare(`INSERT INTO sync_state(key,value,updated_at) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`).run(key, JSON.stringify(value), Date.now());
  }
  function getSyncState(key) {
    const row = db.prepare("SELECT value FROM sync_state WHERE key=?").get(key);
    return row ? JSON.parse(row.value) : null;
  }

  chmodSync(dbPath, 0o600);
  return { db, dbPath, dataDir, cacheDir, upsertFiles, listFiles, countFiles, getFile, deleteFile, setFileHidden, pathExists, setLike, getLike, listLikes, upsertWorkTasks, listWorkTasks, getWorkTask, deleteWorkTask, getFolderState, setFolderState, assignFile, setSyncState, getSyncState, close: () => db.close() };
}
