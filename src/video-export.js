import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output,
  QUALITY_HIGH, WebMOutputFormat } from "mediabunny";

export async function exportVideo(blob, turns, crop, signal, progress) {
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const audio = await input.getPrimaryAudioTrack();
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error("No supported video track found.");
    const rotated = turns % 2;
    const fullWidth = rotated ? await video.getDisplayHeight() : await video.getDisplayWidth();
    const fullHeight = rotated ? await video.getDisplayWidth() : await video.getDisplayHeight();
    const cropped = crop.width !== fullWidth || crop.height !== fullHeight;
    for (const format of [new Mp4OutputFormat(), new WebMOutputFormat()]) {
      const output = new Output({ format, target: new BufferTarget() });
      const conversion = await Conversion.init({
        input, output, tracks: "primary", showWarnings: false,
        video: { rotate: turns * 90, crop: cropped ? crop : undefined, quality: cropped ? QUALITY_HIGH : undefined },
      });
      if (!conversion.isValid || !conversion.utilizedTracks.includes(video) ||
          (audio && !conversion.utilizedTracks.includes(audio))) continue;
      signal.throwIfAborted();
      signal.addEventListener("abort", () => conversion.cancel(), { once: true });
      conversion.onProgress = progress;
      await conversion.execute();
      return new Blob([output.target.buffer], { type: format.mimeType });
    }
    throw new Error("This browser can’t export this video format. Try another browser.");
  } finally { input.dispose(); }
}
