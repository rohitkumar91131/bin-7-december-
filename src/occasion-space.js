const icons = "25-december-mr-bean-icon-space";
const music = "25-december-mr.-bean-music-space";
const owner = "rohitkumar91131";
const image = /\.(png|jpe?g|webp|gif|svg|avif)$/i;
const encodePath = path => path.split("/").map(encodeURIComponent).join("/");

async function github(repo, path) {
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
    signal: AbortSignal.timeout(12000), cache: "no-cache",
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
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
  return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function collection(folders, pack) {
  const keys = [normalize(pack.occasion), normalize(pack.folder)];
  return folders.find(folder => keys.includes(normalize(folder))) ??
    folders.find(folder => keys.includes(normalize(folder).replace(/ (?:theme icons|icons|songs|music|pack)$/, "")));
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

export async function iconMap(pack, roles, refresh) {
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
  for (const [role, preferred] of Object.entries(roles)) {
    const path = files.find(p => p === folder + "/" + preferred) ??
      files.find(p => stem(p.split("/").pop()) === stem(preferred)) ??
      files.find(p => stem(p.split("/").pop()) === stem(role));
    if (path) result.set("/general/" + role, `https://raw.githubusercontent.com/${owner}/${icons}/${encodePath(branch)}/${encodePath(path)}`);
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
  return cached(music + "-" + pack.occasion, async () => {
    const folders = (await contents("")).filter(item => item.type === "dir").map(item => item.name);
    const folder = collection(folders, pack);
    return folder ? songs(folder) : [];
  }, refresh);
}
