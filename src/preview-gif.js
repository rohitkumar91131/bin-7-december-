import { GIFEncoder, quantize, applyPalette } from "gifenc";

function waitFor(video, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fail, 15000);
    function cleanup() {
      clearTimeout(timer);
      video.removeEventListener(event, finish);
      video.removeEventListener("error", fail);
    }
    function finish() {
      cleanup();
      resolve();
    }
    function fail() {
      cleanup();
      reject(new Error("This browser couldn't decode the video preview."));
    }
    video.addEventListener(event, finish);
    video.addEventListener("error", fail);
  });
}

export async function previewGif(blob, progress, edit) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const url = URL.createObjectURL(blob);
  try {
    const loaded = waitFor(video, "loadeddata");
    video.src = url;
    await loaded;
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || !video.duration) {
      throw new Error("Video dimensions or duration unavailable.");
    }
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 420 / Math.max(video.videoWidth, video.videoHeight));
    const width = canvas.width = edit?.width ?? Math.max(1, Math.round(video.videoWidth * scale));
    const height = canvas.height = edit?.height ?? Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const gif = GIFEncoder();
    const duration = Math.min(3, video.duration);
    const start = edit ? Math.min(edit.start, video.duration - duration) : (video.duration - duration) / 2;
    const frames = Math.max(1, Math.round(duration * 10));
    for (let i = 0; i < frames; i++) {
      if (!progress(i, frames)) return null;
      const time = start + i * duration / frames;
      if (time > 0) {
        const seeked = waitFor(video, "seeked");
        video.currentTime = time;
        await seeked;
      }
      if (edit) edit.drawFrame(canvas, video);
      else ctx.drawImage(video, 0, 0, width, height);
      const { data } = ctx.getImageData(0, 0, width, height);
      const palette = quantize(data, 256);
      gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: 100, repeat: 0 });
    }
    gif.finish();
    return new Blob([gif.bytesView()], { type: "image/gif" });
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
