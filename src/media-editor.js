import { pushBackOverlay, removeBackOverlay } from "./back-stack.js";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function draw(canvas, source, turns, crop, scale = 1) {
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-crop.left, -crop.top);
  const width = source.videoWidth || source.naturalWidth || source.displayWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.displayHeight || source.height;
  ctx.translate([0, height, width, 0][turns], [0, 0, height, width][turns]);
  ctx.rotate(turns * Math.PI / 2);
  ctx.drawImage(source, 0, 0, width, height);
  ctx.restore();
}

async function exportImage(source, blob, turns, crop, signal, progress, scale = 1, still = false) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(crop.width * scale));
  canvas.height = Math.max(1, Math.round(crop.height * scale));
  if (!still && blob.type === "image/gif" && window.ImageDecoder) {
    const { GIFEncoder, applyPalette, quantize } = await import("gifenc");
    const decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type });
    try {
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      const gif = GIFEncoder();
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      for (let i = 0; i < track.frameCount; i++) {
        signal.throwIfAborted();
        const { image } = await decoder.decode({ frameIndex: i });
        try {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          draw(canvas, image, turns, crop, scale);
          const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const palette = quantize(data, 256, { format: "rgba4444", oneBitAlpha: true });
          const transparentIndex = palette.findIndex(color => color[3] === 0);
          gif.writeFrame(applyPalette(data, palette, "rgba4444"), canvas.width, canvas.height, {
            palette, delay: image.duration / 1000 || 100, transparent: transparentIndex >= 0,
            transparentIndex: Math.max(0, transparentIndex), dispose: 2,
          });
          progress((i + 1) / track.frameCount);
        } finally { image.close(); }
      }
      gif.finish();
      return new Blob([gif.bytesView()], { type: "image/gif" });
    } finally { decoder.close(); }
  }
  draw(canvas, source, turns, crop, scale);
  const type = blob.type === "image/jpeg" ? "image/jpeg" : "image/png";
  return new Promise(resolve => canvas.toBlob(resolve, type, 0.96));
}

export function openMediaEditor(source, file, blob, action, download, setPreview) {
  const gif = action === "GIF";
  const thumbnail = action === "thumbnail";
  const video = source instanceof HTMLVideoElement;
  const originalWidth = video ? source.videoWidth : source.naturalWidth || source.width;
  const originalHeight = video ? source.videoHeight : source.naturalHeight || source.height;
  const startTime = video ? source.currentTime : 0;
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = document.createElement("dialog");
  dialog.className = "media-editor";
  dialog.setAttribute("aria-label", "Rotate and crop");
  dialog.innerHTML = `
    <header><strong>Rotate &amp; crop</strong><button class="secondary" data-close>Cancel</button></header>
    <fieldset>
      <div class="edit-tools">
        <button class="secondary" data-rotate>↻ Rotate 90°</button>
        <select aria-label="Crop ratio">
          <option value="">Free crop</option><option value="1">1:1</option>
          <option value="4/3">4:3</option><option value="3/4">3:4</option>
          <option value="16/9">16:9</option><option value="9/16">9:16</option>
        </select>
        <button class="secondary" data-reset>Reset</button>
      </div>
      <div class="edit-stage">
        <canvas></canvas>
        <div class="crop-frame" tabindex="0" aria-label="Crop area. Move with arrow keys.">
          <i data-corner="nw"></i><i data-corner="ne"></i><i data-corner="sw"></i><i data-corner="se"></i>
        </div>
      </div>
      <p>Drag corners to crop. Drag inside to move.</p>
    </fieldset>
    <footer><output></output><button data-save>Download copy</button></footer>
    <p role="status"></p>`;
  const find = selector => dialog.querySelector(selector);
  const canvas = find("canvas");
  const stage = find(".edit-stage");
  const frame = find(".crop-frame");
  const ratio = find("select");
  const save = find("[data-save]");
  const status = find('[role="status"]');
  const tools = find("fieldset");
  const apply = document.createElement("button");
  if (setPreview) {
    find("strong").textContent = "Edit " + action;
    save.textContent = "Download " + action;
    save.className = "secondary";
    apply.textContent = "Set " + action;
    save.after(apply);
    find("fieldset p").append(" Set saves this preview to Telegram Saved Messages and syncs your gallery across devices.");
  }
  let turns = 0, width = originalWidth, height = originalHeight;
  let crop, drag;
  const full = () => ({ left: 0, top: 0, width, height });
  const aspect = () => {
    const [w, h = 1] = ratio.value.split("/").map(Number);
    return w / h;
  };

  function outputSize() {
    const limit = gif ? 420 : thumbnail ? 640 : Infinity;
    const scale = Math.min(1, limit / Math.max(crop.width, crop.height));
    return { scale, width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)) };
  }

  function update() {
    const percent = value => value * 100 + "%";
    if (video && !setPreview) {
      // Most hardware encoders require even output dimensions.
      crop.width = Math.max(2, crop.width - crop.width % 2);
      crop.height = Math.max(2, crop.height - crop.height % 2);
    }
    stage.style.setProperty("--crop-x", percent(crop.left / width));
    stage.style.setProperty("--crop-y", percent(crop.top / height));
    stage.style.setProperty("--crop-w", percent(crop.width / width));
    stage.style.setProperty("--crop-h", percent(crop.height / height));
    Object.assign(frame.style, {
      left: percent(crop.left / width), top: percent(crop.top / height),
      width: percent(crop.width / width), height: percent(crop.height / height),
    });
    const size = outputSize();
    find("output").textContent = `${size.width} × ${size.height} px`;
  }

  function redraw() {
    const scale = Math.min(1, 1400 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    stage.style.width = `min(100%, ${52 * width / height}dvh)`;
    if (!video || source.readyState >= 2) draw(canvas, source, turns, full(), scale);
    update();
  }

  function center(fraction = 1) {
    const r = aspect() || width / height;
    const w = Math.max(1, Math.round(fraction * Math.min(width, height * r)));
    const h = Math.max(1, Math.round(fraction * Math.min(height, width / r)));
    crop = { left: Math.floor((width - w) / 2), top: Math.floor((height - h) / 2), width: w, height: h };
    update();
  }

  function rotate() {
    turns = (turns + 1) % 4;
    crop = { left: height - crop.top - crop.height, top: crop.left, width: crop.height, height: crop.width };
    [width, height] = [height, width];
    if (ratio.value.includes("/")) ratio.value = ratio.value.split("/").reverse().join("/");
    redraw();
  }

  function move(start, dx, dy) {
    crop.left = clamp(start.left + dx, 0, width - crop.width);
    crop.top = clamp(start.top + dy, 0, height - crop.height);
    update();
  }

  frame.onkeydown = event => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!delta) return;
    event.preventDefault();
    move(crop, ...delta.map(v => v * (event.shiftKey ? 10 : 1)));
  };
  frame.onpointerdown = event => {
    if (tools.disabled || !event.isPrimary || event.button !== 0) return;
    frame.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, corner: event.target.dataset.corner, start: { ...crop } };
  };
  frame.onlostpointercapture = () => { drag = null; };
  frame.onpointermove = event => {
    if (!drag || !frame.hasPointerCapture(event.pointerId)) return;
    const { x, y, start, corner } = drag;
    const bounds = stage.getBoundingClientRect();
    const dx = Math.round((event.clientX - x) * width / bounds.width);
    const dy = Math.round((event.clientY - y) * height / bounds.height);
    if (!corner) return move(start, dx, dy);
    const west = corner.includes("w"), north = corner.includes("n");
    const anchorX = start.left + (west ? start.width : 0);
    const anchorY = start.top + (north ? start.height : 0);
    const maxW = west ? anchorX : width - anchorX;
    const maxH = north ? anchorY : height - anchorY;
    const minW = Math.ceil(36 * width / bounds.width), minH = Math.ceil(36 * height / bounds.height);
    let w = clamp(start.width + (west ? -dx : dx), minW, maxW);
    let h = clamp(start.height + (north ? -dy : dy), minH, maxH);
    const r = aspect();
    if (r) {
      w = Math.round(clamp(Math.abs(dx) >= Math.abs(dy) ? w : h * r,
        Math.max(minW, minH * r), Math.min(maxW, maxH * r)));
      h = Math.round(w / r);
    }
    crop = { left: west ? anchorX - w : anchorX, top: north ? anchorY - h : anchorY, width: w, height: h };
    update();
  };
  ratio.onchange = () => { if (ratio.value) center(); };
  find("[data-rotate]").onclick = rotate;
  find("[data-reset]").onclick = () => {
    turns = 0;
    width = originalWidth;
    height = originalHeight;
    ratio.value = "";
    crop = full();
    redraw();
  };
  find("[data-close]").onclick = () => dialog.close();
  dialog.onclose = () => {
    removeBackOverlay(dialog);
    controller.abort();
    if (video && source.readyState && source.currentTime !== startTime) source.currentTime = startTime;
    dialog.remove();
  };
  if (video) {
    source.pause();
    source.addEventListener("loadeddata", redraw, { signal });
    source.addEventListener("seeked", redraw, { signal });
    if (source.readyState < 2) source.preload = "auto";
    if (Number.isFinite(source.duration) && source.duration > (gif ? 3 : 0)) {
      const seek = document.createElement("input");
      seek.setAttribute("aria-label", "Preview video frame");
      seek.type = "range";
      seek.max = gif ? source.duration - 3 : source.duration;
      if (gif) {
        seek.setAttribute("aria-label", "GIF start time");
        source.currentTime = Number(seek.max) / 2;
        find("fieldset p").prepend("Slide to choose where the 3-second GIF starts. ");
      }
      seek.step = "0.05";
      seek.value = source.currentTime;
      seek.oninput = () => { source.currentTime = Number(seek.value); };
      stage.after(seek);
    }
  }
  if (!thumbnail && blob.type === "image/gif" && !window.ImageDecoder) status.textContent = "This browser saves one frame as PNG.";
  apply.onclick = save.onclick = async event => {
    const setting = event.currentTarget === apply;
    tools.disabled = apply.disabled = save.disabled = true;
    const progress = value => { status.textContent = `Exporting… ${Math.round(value * 100)}%`; };
    progress(0);
    try {
      const size = outputSize();
      let edited;
      if (gif && video) {
        const { previewGif } = await import("./preview-gif.js");
        edited = await previewGif(blob, (frame, total) => {
          progress(frame / total);
          return !signal.aborted;
        }, {
          ...size, start: source.currentTime,
          drawFrame: (canvas, frame) => draw(canvas, frame, turns, crop, size.scale),
        });
      } else if (video && !thumbnail) {
        edited = await (await import("./video-export.js")).exportVideo(blob, turns, crop, signal, progress);
      } else {
        if (gif && !window.ImageDecoder) throw new Error("GIF editing requires a browser with ImageDecoder.");
        if (video && source.seeking) throw new Error("Wait for the frame to load and try again.");
        edited = await exportImage(source, blob, turns, crop, signal, progress, size.scale, thumbnail);
      }
      if (!dialog.open) return;
      if (!edited?.size) throw new Error("Couldn’t export this file.");
      const ext = edited.type.split("/")[1].replace("jpeg", "jpg");
      if (setting) await setPreview(edited);
      else download({ display_name: file.display_name.replace(/\.[^.]+$/, "") + (setPreview ? "-" + action.toLowerCase() : "-edited") + "." + ext }, edited);
      dialog.close();
    } catch (error) {
      status.textContent = error.message || "Export failed. Try another crop or browser.";
    } finally { tools.disabled = apply.disabled = save.disabled = false; }
  };
  document.body.append(dialog);
  dialog.showModal();
  pushBackOverlay(dialog, () => dialog.close());
  crop = full();
  if (action === "rotate") rotate();
  else {
    if (action === "crop" || thumbnail || gif) {
      ratio.value = "1";
      center();
    }
    redraw();
  }
  return dialog;
}
