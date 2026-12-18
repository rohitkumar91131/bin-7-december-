import { getDocument } from "pdfjs-dist";
import { csvThumbnail } from "./csv.js";

const archives = new Set("zip jar apk epub docx pptx xlsx odt ods odp".split(" "));
export const audioTypes = { mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac" };
const languages = { ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript", mjs: "javascript", cjs: "javascript", jsx: "javascript", svg: "xml", vue: "xml", scss: "css", sh: "bash", yml: "yaml" };
const textExtensions = new Set("ts tsx mts cts js mjs cjs jsx vue svelte py rb rs go java kt swift scala c h cpp cc hpp cs php dart lua r pl sh bash zsh ps1 bat sql css scss less yaml yml toml ini cfg conf properties json jsonl xml svg md txt log rst tex diff gradle lock srt vtt html htm xhtml".split(" "));
const limit = 32768;
export function canRebuild(file) {
  return file.original_size <= 512 * 1024 && (textExtensions.has(file.extension) ||
    archives.has(file.extension) || /^(jpg|jpeg|png|webp|gif|bmp|avif|ico)$/.test(file.extension));
}

export async function isTransport(blob) {
  const data = new Uint8Array(await blob.slice(0, 381).arrayBuffer());
  return [0, 4].some(offset => [0, 188, 376].every(i => data[i + offset] === 71));
}

// No files are extracted. Only read small XML members and bound actual inflated bytes.
async function archiveText(blob, ext) {
  const { ZipReader, BlobReader } = await import("@zip.js/zip.js");
  const reader = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    const entries = new Map();
    let budget = 4_000_000;
    for await (const entry of reader.getEntriesGenerator()) {
      if (entries.size >= 10000) break;
      entries.set(entry.filename, entry);
    }
    async function xml(name) {
      const entry = entries.get(name);
      if (!entry || entry.encrypted || entry.uncompressedSize > budget) return null;
      const chunks = [];
      await entry.getData(new WritableStream({ write(bytes) {
        budget -= bytes.length;
        if (budget < 0) throw new Error("Document exceeds preview limit");
        chunks.push(bytes);
      }}));
      const text = await new Blob(chunks).text();
      if (/<!DOCTYPE/i.test(text)) return null;
      return new DOMParser().parseFromString(text, "application/xml");
    }
    const tags = (doc, tag) => Array.from(doc?.getElementsByTagNameNS("*", tag) || []);
    let sections = [];
    if (ext === "xlsx") {
      const strings = tags(await xml("xl/sharedStrings.xml"), "si").map(node => node.textContent);
      for (const name of [...entries.keys()].filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).slice(0, 20)) {
        const rows = tags(await xml(name), "row").map(row => tags(row, "c").map(cell => {
          const value = tags(cell, "v")[0]?.textContent ?? cell.textContent;
          return cell.getAttribute("t") === "s" ? strings[Number(value)]?.slice(0, 512) : value;
        }).join("\t"));
        if (rows.length) sections.push(name.split("/").pop() + "\n" + rows.join("\n"));
      }
    } else {
      const pages = ext === "pptx" ? [...entries.keys()].filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a,b) => a.localeCompare(b, "en", { numeric: true })).slice(0, 100)
        : ext === "docx" ? ["word/document.xml"] : ["ods","odt","odp"].includes(ext) ? ["content.xml"] : [];
      for (const [index, page] of pages.entries()) {
        const paragraphs = tags(await xml(page), "p").map(p => p.textContent).join("\n");
        if (paragraphs) sections.push((ext === "pptx" ? "Slide " + (index + 1) + "\n" : "") + paragraphs);
      }
    }
    if (!sections.length) sections = [...entries.keys()];
    return sections.join("\n\n").slice(0, 4_000_000);
  } finally { await reader.close(); }
}

async function readable(blob, ext) {
  if (archives.has(ext)) {
    try { return new Blob([await archiveText(blob, ext)]); } catch { return null; }
  }
  const sample = await blob.slice(0, limit).text();
  if (sample.includes("\0") || (sample.match(/\uFFFD/g) || []).length > sample.length / 100) return null;
  if (ext === "json" && blob.size <= limit) {
    try { return new Blob([JSON.stringify(JSON.parse(sample), null, 2)]); } catch {}
  }
  return blob;
}

function canvasBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.86));
}

function drawFrame(frame, w, h) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 640 / Math.max(w, h));
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext("2d").drawImage(frame, 0, 0, canvas.width, canvas.height);
  return canvasBlob(canvas);
}

async function videoFrame(blob) {
  const video = document.createElement("video");
  const url = URL.createObjectURL(blob);
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(reject, 10000);
      video.onloadedmetadata = () => { video.currentTime = video.duration / 2; };
      video.onseeked = resolve;
      video.onerror = reject;
      video.muted = true;
      video.src = url;
    });
    return await drawFrame(video, video.videoWidth, video.videoHeight);
  } finally {
    clearTimeout(timer);
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function thumbnail(blob, name, ext, onSvgDimensions) {
  if (ext === "csv") return csvThumbnail(blob);
  if (ext === "svg") {
    const url = URL.createObjectURL(blob.slice(0, blob.size, "image/svg+xml"));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      onSvgDimensions?.(image.naturalWidth, image.naturalHeight);
      return await drawFrame(image, image.naturalWidth, image.naturalHeight);
    } finally { URL.revokeObjectURL(url); }
  }
  if (/^(png|jpe?g|gif|webp|bmp|avif|ico)$/.test(ext)) {
    const bitmap = await createImageBitmap(blob);
    try { return await drawFrame(bitmap, bitmap.width, bitmap.height); }
    finally { bitmap.close(); }
  }
  if (/^(mp4|webm|m4v|mov|mkv|ogv|avi)$/.test(ext) || (ext === "ts" && await isTransport(blob))) return videoFrame(blob);
  if (ext === "pdf" && blob.size < 50 * 1024 * 1024) {
    const task = getDocument({ data: await blob.arrayBuffer() });
    try {
      const page = await (await task.promise).getPage(1);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 640 / Math.max(width, height) });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      return await canvasBlob(canvas);
    } finally { await task.destroy(); }
  }
  if (Object.hasOwn(audioTypes, ext) && blob.size <= 12 * 1024 * 1024) {
    try {
      const context = new OfflineAudioContext(1, 1, 12000);
      const audio = await context.decodeAudioData(await blob.arrayBuffer());
      const samples = audio.getChannelData(0);
      const wave = document.createElement("canvas");
      wave.width = wave.height = 640;
      const ctx = wave.getContext("2d");
      ctx.fillStyle = "#101827";
      ctx.fillRect(0, 0, 640, 640);
      ctx.fillStyle = "#72e4c2";
      ctx.font = "bold 24px monospace";
      ctx.fillText(name.slice(0, 38), 36, 123);
      for (let i = 0; i < 142; i++) {
        let peak = 0;
        const step = Math.ceil(samples.length / 142);
        for (let n = step * i; n < Math.min(step * (i+1), samples.length); n++) peak = Math.max(peak, Math.abs(samples[n]));
        const height = Math.max(2, peak * 175);
        ctx.fillRect(36 + i*4, 330 - height, 3, height * 2);
      }
      return canvasBlob(wave);
    } catch { /* Unsupported codec. Use the file card. */ }
  }
  const source = await readable(blob, ext);
  const text = source ? await source.slice(0, 4096).text() : "";
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 640;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#101827";
  ctx.fillRect(0, 0, 640, 640);
  ctx.font = "bold 25px monospace";
  ctx.fillStyle = "#72e4c2";
  ctx.fillText((ext || "File").toUpperCase().slice(0, 16), 36, 102);
  ctx.fillStyle = "#f0f3ff";
  ctx.fillText(name.slice(0, 36), 36, 146);
  ctx.font = "21px monospace";
  const lines = text.trim() ? text.replace(/\t/g, "  ").split(/\r?\n/) : ["File details", blob.size.toLocaleString() + " bytes"];
  lines.slice(0, 13).forEach((line, index) => {
    let x = 36;
    for (const token of line.slice(0, 44).split(/(\/\/.*|".*?"|'.*?'|\b(?:import|from|const|let|function|class|export|type|return|def|if|else|for|async|await|interface|number|string|true|false)\b)/g)) {
      ctx.fillStyle = /^['"]/.test(token) ? "#a7e6a2" : /^\/\//.test(token) ? "#95a6bb" : /^[a-z]+$/.test(token) ? "#c79bff" : "#d5def2";
      ctx.fillText(token, x, 202 + index * 31);
      x += ctx.measureText(token).width;
    }
  });
  return canvasBlob(canvas);
}

// Render untrusted file content as text. Only the highlighter produces markup.
export async function showDocument(container, file, blob) {
  const ext = file.extension;
  const source = await readable(blob, ext);
  if (!source) return false;
  const controls = document.createElement("div"), pre = document.createElement("pre");
  const previous = document.createElement("button"), next = document.createElement("button"), label = document.createElement("span");
  previous.textContent = "Previous";
  next.textContent = "Next";
  controls.append(previous, label, next);
  controls.className = "document-controls";
  const offsets = [0];
  const hljs = (await import("highlight.js/lib/common")).default;
  const lang = languages[ext] || ext;
  async function render(page) {
    previous.disabled = next.disabled = true;
    const start = offsets[page];
    const data = new Uint8Array(await source.slice(start, start + limit + 1).arrayBuffer());
    let n = Math.min(limit, data.length);
    if (data.length > limit) {
      const newline = data.lastIndexOf(10, limit - 1);
      if (newline > limit / 2) n = newline + 1;
      else while (n > limit - 4 && (data[n] & 192) === 128) n--;
    }
    offsets[page + 1] = start + n;
    const text = new TextDecoder().decode(data.subarray(0, n));
    if (hljs.getLanguage(lang)) pre.innerHTML = hljs.highlight(text, {language:lang}).value;
    else pre.textContent = text;
    pre.scrollTop = pre.scrollLeft = 0;
    label.textContent = (archives.has(ext) ? "Document preview" : ext.toUpperCase()) + " · Page " + (page + 1);
    previous.disabled = page === 0;
    next.disabled = start + n >= source.size;
    previous.onclick = () => render(page - 1);
    next.onclick = () => render(page + 1);
  }
  await render(0);
  container.replaceChildren(controls, pre);
  container.classList.remove("hidden");
  return true;
}
