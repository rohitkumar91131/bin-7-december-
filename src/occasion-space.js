const icons = "25-december-mr-bean-icon-space";
const music = "25-december-mr.-bean-music-space";
const owner = "rohitkumar91131";
const image = /\.(png|jpe?g|webp|gif|svg|avif)$/i;
const encodePath = path => path.split("/").map(encodeURIComponent).join("/");
const rawUrl = (repo, branch, path) =>
  `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${encodePath(path)}`;

async function github(repo, path) {
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
    signal: AbortSignal.timeout(12000), cache: "no-cache",
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  return response.json();
}

async function rawJson(repo, path, branch = "main") {
  const response = await fetch(rawUrl(repo, branch, path), {
    signal: AbortSignal.timeout(12000), cache: "no-cache",
  });
  if (!response.ok) return null;
  return response.json();
}

async function cached(key, load, refresh) {
  const storageKey = "bean-space-v1-" + key;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  if (!refresh && saved && Date.now() - saved.time < 900000) return saved.value;
  try {
    const value = await load();
    try { localStorage.setItem(storageKey, JSON.stringify({ time: Date.now(), value })); } catch {}
    return value;
  } catch (error) {
    if (saved) return saved.value;
    throw error;
  }
}

function normalize(name) {
  return String(name || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function collection(folders, pack) {
  const keys = [normalize(pack.occasion), normalize(pack.folder), normalize(pack.musicFolder)].filter(Boolean);
  return folders.find(folder => keys.includes(normalize(folder))) ??
    folders.find(folder => keys.includes(normalize(folder).replace(/ (?:theme icons|icons|songs|music|pack)$/, "")));
}

export function mergeOccasionManifests(iconManifest, musicManifest) {
  const byId = new Map();
  const keyOf = item => String(item?.id || "").trim().toLowerCase() || normalize(item?.name || item?.folder).replace(/\s+/g, "-");
  for (const item of iconManifest?.occasions || []) {
    const id = keyOf(item);
    if (!id) continue;
    byId.set(id, {
      occasion: id,
      name: item.name || id,
      folder: item.folder || id,
      musicFolder: "",
      startDate: item.startDate || "",
      endDate: item.endDate || item.startDate || "",
      repeatYearly: Boolean(item.repeatYearly),
      color: item.theme?.themeColor || item.theme?.bg || "#0B1023",
      theme: item.theme || null,
      icons: item.icons && typeof item.icons === "object" ? item.icons : null,
      tracks: null,
    });
  }
  for (const item of musicManifest?.occasions || []) {
    const id = keyOf(item);
    if (!id) continue;
    const existing = byId.get(id);
    const tracks = Array.isArray(item.tracks) ? item.tracks : null;
    if (existing) {
      existing.musicFolder = item.folder || existing.musicFolder;
      if (tracks) existing.tracks = tracks;
      if (!existing.startDate && item.startDate) {
        existing.startDate = item.startDate;
        existing.endDate = item.endDate || item.startDate;
        existing.repeatYearly = Boolean(item.repeatYearly);
      }
    } else if (item.startDate) {
      byId.set(id, {
        occasion: id,
        name: item.name || id,
        folder: "",
        musicFolder: item.folder || id,
        startDate: item.startDate,
        endDate: item.endDate || item.startDate,
        repeatYearly: Boolean(item.repeatYearly),
        color: "#0B1023",
        theme: null,
        icons: null,
        tracks,
      });
    }
  }
  return [...byId.values()];
}

export async function fetchOccasionCatalog(refresh = false) {
  const catalog = await cached("occasion-catalog", async () => {
    const [iconManifest, musicManifest] = await Promise.all([
      rawJson(icons, "occasions.json").catch(() => null),
      rawJson(music, "occasions.json").catch(() => null),
    ]);
    return mergeOccasionManifests(iconManifest, musicManifest);
  }, refresh);
  try {
    localStorage.setItem("bean-remote-occasions-v1", JSON.stringify(catalog));
  } catch {}
  return catalog;
}

async function imagePaths(ref, recursive = true, prefix = "") {
  const result = await github(icons, "/git/trees/" + encodeURIComponent(ref) + (recursive ? "?recursive=1" : ""));
  if (result.truncated) {
    if (recursive) return imagePaths(result.sha, false);
    throw new Error("Incomplete GitHub directory");
  }
  const paths = [];
  for (const entry of result.tree) {
    if (entry.type === "blob" && image.test(entry.path)) paths.push(prefix + entry.path);
    if (!recursive && entry.type === "tree") {
      paths.push(...await imagePaths(entry.sha, false, prefix + entry.path + "/"));
    }
  }
  return paths;
}

function roleSpec(role, entry) {
  if (entry && typeof entry === "object") {
    return {
      preferred: String(entry.preferred || role),
      src: String(entry.src || `/general/${role}`),
    };
  }
  return {
    preferred: String(entry || role),
    src: `/general/${role}`,
  };
}

export async function iconMap(pack, roles, refresh) {
  if (pack?.icons && pack?.folder && typeof pack.icons === "object" && Object.keys(pack.icons).length) {
    const result = new Map();
    for (const [role, filename] of Object.entries(pack.icons)) {
      if (!roles[role] || !filename) continue;
      const { src } = roleSpec(role, roles[role]);
      result.set(src, rawUrl(icons, "main", `${pack.folder}/${filename}`));
    }
    if (pack.theme?.backgroundImage) {
      result.set("__background__", rawUrl(icons, "main", `${pack.folder}/${pack.theme.backgroundImage}`));
    }
    return result;
  }
  if (!pack?.folder && pack?.icons === null && pack?.musicFolder) return new Map();
  const { branch, paths } = await cached(icons, async () => {
    const branch = (await github(icons, "")).default_branch;
    if (!branch) throw new Error("Missing icon branch");
    return { branch, paths: await imagePaths(branch) };
  }, refresh);
  const folder = collection([...new Set(paths.filter(p => p.includes("/")).map(p => p.split("/")[0]))], pack);
  const result = new Map();
  if (!folder) return result;
  const files = paths.filter(p => p.startsWith(folder + "/"));
  const stem = name => name.replace(image, "").toLowerCase();
  for (const [role, entry] of Object.entries(roles)) {
    const { preferred, src } = roleSpec(role, entry);
    const path = files.find(p => p === folder + "/" + preferred) ??
      files.find(p => stem(p.split("/").pop()) === stem(preferred)) ??
      files.find(p => stem(p.split("/").pop()) === stem(role));
    if (path) result.set(src, rawUrl(icons, branch, path));
  }
  if (pack?.theme?.backgroundImage) {
    result.set("__background__", rawUrl(icons, branch, `${folder}/${pack.theme.backgroundImage}`));
  }
  return result;
}

async function contents(path) {
  const entries = await github(music, "/contents" + (path ? "/" + encodePath(path) : "") + "?ref=main");
  if (!Array.isArray(entries)) throw new Error("Invalid music directory");
  return entries;
}

async function songs(path) {
  const tracks = [];
  for (const file of await contents(path)) {
    if (file.type === "dir") tracks.push(...await songs(file.path));
    if (file.type === "file" && /\.mp3$/i.test(file.name) && file.download_url?.startsWith("https://raw.githubusercontent.com/")) {
      tracks.push({ name: file.name, url: file.download_url });
    }
  }
  return tracks;
}

export function playlist(pack, refresh) {
  if (Array.isArray(pack?.tracks) && (pack.musicFolder || pack.folder)) {
    const folder = pack.musicFolder || pack.folder;
    return Promise.resolve(
      pack.tracks
        .filter(name => /\.mp3$/i.test(name))
        .map(name => ({ name, url: rawUrl(music, "main", `${folder}/${name}`) })),
    );
  }
  return cached(music + "-" + pack.occasion, async () => {
    const folders = (await contents("")).filter(item => item.type === "dir").map(item => item.name);
    const folder = collection(folders, pack);
    return folder ? songs(folder) : [];
  }, refresh);
}
