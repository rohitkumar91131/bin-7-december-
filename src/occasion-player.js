import gsap from "gsap";
import { playlist } from "./occasion-space.js";
import { cacheAssetInBackground, pruneExpired, readCachedBlob } from "./occasion-cache.js";

const control = name => document.getElementById("music" + name);
const player = control("Player");
const status = control("Status");
const audio = control("Audio");
const modes = ["Loop all", "No loop", "Loop this"];
let tracks = [];
let trackBlobUrls = new Map();
let index = 0;
let generation = 0;
let mode = 0;
let shuffle = false;
let paused = false;
let dismissed = false;
try {
  dismissed = localStorage.getItem("bean-christmas-player-removed") === "1";
  paused = localStorage.getItem("bean-music-paused") === "1";
  shuffle = localStorage.getItem("bean-music-shuffle") === "1";
  mode = Math.max(0, modes.indexOf(localStorage.getItem("bean-music-loop")));
  audio.volume = Number(localStorage.getItem("bean-music-volume") ?? 1);
} catch {}

function save(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

function releaseTrackBlobs() {
  for (const url of trackBlobUrls.values()) URL.revokeObjectURL(url);
  trackBlobUrls.clear();
}

function updateControls() {
  for (const name of ["Play", "Pause", "Next", "Previous", "Shuffle", "Loop", "Volume"]) {
    control(name).disabled = !tracks.length;
  }
  control("Shuffle").setAttribute("aria-pressed", String(shuffle));
  control("Loop").textContent = modes[mode];
  control("Volume").value = audio.volume;
}

function show(message) {
  status.textContent = status.title = message;
}

function stop() {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

async function resolvePlayableUrl(track) {
  const existing = trackBlobUrls.get(track.url);
  if (existing) return existing;
  const pack = window.beanSeasonalPack;
  if (pack) {
    const key = `${pack.occasion}:${track.url}`;
    const blob = await readCachedBlob("music", key, track.url);
    if (blob) {
      const objectUrl = URL.createObjectURL(blob);
      trackBlobUrls.set(track.url, objectUrl);
      return objectUrl;
    }
  }
  return track.url;
}

async function play() {
  const track = tracks[index];
  if (!track) return;
  paused = false;
  save("bean-music-paused", "0");
  const playable = await resolvePlayableUrl(track);
  if (tracks[index] !== track) return;
  if (audio.src !== playable || audio.error) audio.src = playable;
  show(track.name);
  try {
    await audio.play();
  } catch (error) {
    if (tracks[index] !== track || paused || error.name === "AbortError") return;
    show(error.name === "NotAllowedError" ? "Tap Play · " + track.name : "Track unavailable · " + track.name);
  }
}

function move(step, automatic = false) {
  if (!tracks.length) return;
  if (automatic && mode === 2) audio.currentTime = 0;
  else if (automatic && mode === 1 && index === tracks.length - 1) {
    show("Playlist finished");
    return;
  } else index = (index + step + tracks.length) % tracks.length;
  play();
}

function order(current) {
  tracks.sort((a, b) => a.name.localeCompare(b.name));
  if (shuffle) {
    for (let i = tracks.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    }
  }
  index = Math.max(0, tracks.findIndex(track => track.url === current));
}

control("Shuffle").onclick = () => {
  shuffle = !shuffle;
  save("bean-music-shuffle", Number(shuffle));
  order(tracks[index]?.url);
  updateControls();
};
control("Loop").onclick = () => {
  mode = (mode + 1) % modes.length;
  save("bean-music-loop", modes[mode]);
  updateControls();
};
control("Volume").oninput = event => {
  audio.volume = Number(event.target.value);
  save("bean-music-volume", audio.volume);
};
control("Play").onclick = play;
control("Pause").onclick = () => {
  paused = true;
  save("bean-music-paused", "1");
  audio.pause();
  show("Paused · " + tracks[index].name);
};
control("Next").onclick = () => move(1);
control("Previous").onclick = () => move(-1);
audio.onended = () => move(1, true);
audio.onerror = () => {
  if (audio.error && tracks[index]) show("Track unavailable · " + tracks[index].name);
};

const size = new ResizeObserver(() => {
  document.documentElement.style.setProperty("--music-player-height", player.offsetHeight + "px");
});
size.observe(player);

async function prefetchMusicToIndexedDB(pack, list, request) {
  const validUntil = Number(pack.validUntil) || Date.now() + 24 * 60 * 60 * 1000;
  for (const track of list) {
    if (request !== generation) return;
    const key = `${pack.occasion}:${track.url}`;
    const blob = await cacheAssetInBackground("music", key, track.url, {
      occasion: pack.occasion,
      validUntil,
      name: track.name,
    });
    if (blob && request === generation && !trackBlobUrls.has(track.url)) {
      trackBlobUrls.set(track.url, URL.createObjectURL(blob));
    }
  }
}

async function syncMusic(refresh = false) {
  const request = ++generation;
  const pack = window.beanSeasonalPack;
  stop();
  releaseTrackBlobs();
  tracks = [];
  updateControls();
  const wasHidden = player.hidden;
  player.hidden = !pack || dismissed;
  if (wasHidden && !player.hidden && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    gsap.fromTo(player, { y: -14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.28, ease: "power3.out", clearProps: "transform,opacity" });
  }
  await pruneExpired(Date.now(), pack?.occasion || null);
  if (player.hidden || request !== generation) return;
  control("Title").textContent = (pack.name || pack.occasion).replaceAll("-", " ").replace(/\b\w/g, c => c.toUpperCase()) + " music";
  show("Finding songs…");
  control("Refresh").disabled = true;
  try {
    const list = await playlist(pack, refresh);
    if (request !== generation) return;
    tracks = list;
    order();
    updateControls();
    if (!tracks.length) show("Music unavailable for this occasion");
    else if (paused) show("Paused · " + tracks[index].name);
    else play();
    // Cache all tracks locally in IndexedDB for offline/instant playback during this occasion
    if (tracks.length) void prefetchMusicToIndexedDB(pack, tracks, request);
  } catch {
    show("Music unavailable · Try refreshing later");
  } finally {
    if (request === generation) control("Refresh").disabled = false;
  }
}

control("Refresh").onclick = () => syncMusic(true);
control("Remove").onclick = () => {
  dismissed = true;
  save("bean-christmas-player-removed", "1");
  syncMusic();
};
window.addEventListener("bean-occasion", () => syncMusic());
syncMusic(performance.getEntriesByType("navigation")[0]?.type === "reload");
