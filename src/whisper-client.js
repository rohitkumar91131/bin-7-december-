import {
  getHighAccuracyMode,
  getWhisperLanguage,
  hasSpeechEnergy,
  resolveWhisperPlan,
} from "./whisper-config.js";

const WHISPER_SAMPLE_RATE = 16000;

let workerInstance = null;
let requestCounter = 0;
let queueTail = Promise.resolve();
let cachedWebGpuPromise = null;
const inflight = new Map();

export function detectWebGPU() {
  if (cachedWebGpuPromise) return cachedWebGpuPromise;
  cachedWebGpuPromise = (async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.gpu) return false;
      const adapter = await navigator.gpu.requestAdapter();
      return Boolean(adapter);
    } catch {
      return false;
    }
  })();
  return cachedWebGpuPromise;
}

function getWorker() {
  if (workerInstance) return workerInstance;
  workerInstance = new Worker(new URL("./whisper-worker.js", import.meta.url), { type: "module" });
  workerInstance.onmessage = (event) => {
    const data = event.data || {};
    const entry = inflight.get(data.id);
    if (!entry) return;
    if (data.type === "progress" || data.type === "status") {
      entry.onProgress?.(data);
      return;
    }
    inflight.delete(data.id);
    if (data.type === "error") {
      entry.reject(new Error(data.message || "Transcription failed."));
    } else {
      entry.resolve(data);
    }
  };
  workerInstance.onerror = (event) => {
    const err = new Error(event?.message || "Voice AI worker failed to start.");
    for (const entry of inflight.values()) entry.reject(err);
    inflight.clear();
    try { workerInstance?.terminate(); } catch {}
    workerInstance = null;
  };
  return workerInstance;
}

/**
 * Decodes any browser-recorded audio Blob (webm/mp4/ogg/wav/mp3) into a
 * 16 kHz mono Float32Array expected by Whisper.
 */
export async function decodeAudioTo16kMono(blob) {
  if (!blob || !blob.size) throw new Error("Audio clip is empty.");
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!AudioCtx || !OfflineCtx) {
    throw new Error("Audio decoding is not supported in this browser.");
  }
  const arrayBuffer = await blob.arrayBuffer();
  const audioCtx = new AudioCtx();
  let decoded;
  try {
    decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await audioCtx.close().catch(() => {});
  }
  const duration = decoded.duration || 0;
  const targetFrames = Math.max(1, Math.ceil(duration * WHISPER_SAMPLE_RATE));
  const offline = new OfflineCtx(1, targetFrames, WHISPER_SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  return new Float32Array(rendered.getChannelData(0));
}

function enqueueWorkerTask(executor) {
  const next = queueTail.then(executor, executor);
  queueTail = next.catch(() => {});
  return next;
}

/**
 * Transcribes an audio Blob locally in the browser using Transformers.js Whisper
 * (Tiny by default, Base in High Accuracy Mode; WebGPU with automatic WASM fallback).
 */
export function transcribeAudioBlob(blob, {
  highAccuracy = getHighAccuracyMode(),
  language = getWhisperLanguage(),
  onProgress,
} = {}) {
  return enqueueWorkerTask(async () => {
    onProgress?.({ type: "status", stage: "decoding" });
    const samples = await decodeAudioTo16kMono(blob);
    if (!hasSpeechEnergy(samples)) {
      throw new Error("No clear voice detected in this recording.");
    }
    const worker = getWorker();
    const id = ++requestCounter;
    return new Promise((resolve, reject) => {
      inflight.set(id, { resolve, reject, onProgress });
      worker.postMessage(
        {
          type: "transcribe",
          id,
          audio: samples,
          highAccuracy: Boolean(highAccuracy),
          language,
        },
        [samples.buffer],
      );
    });
  });
}

/**
 * Formats a concise human-readable status line from Whisper worker progress events.
 */
export function formatWhisperProgress(event) {
  if (!event) return { text: "Preparing Voice AI…", percent: null };
  const backend = event.device === "webgpu" ? "WebGPU" : "WASM";
  const model = event.modelLabel || (getHighAccuracyMode() ? "Whisper Base" : "Whisper Tiny");
  if (event.stage === "decoding") {
    return { text: "Preparing audio…", percent: null };
  }
  if (event.stage === "fallback") {
    return { text: `WebGPU unavailable · switching to ${model} (WASM)…`, percent: null };
  }
  if (event.stage === "loading") {
    return { text: `Loading ${model} (${backend})…`, percent: null };
  }
  if (event.type === "progress") {
    const pct = typeof event.progress === "number" ? event.progress : null;
    const pctLabel = pct !== null ? ` ${pct}%` : "";
    return {
      text: `Downloading ${model} (${backend})${pctLabel} · cached for offline use`,
      percent: pct,
    };
  }
  if (event.stage === "transcribing") {
    return { text: `Transcribing with ${model} (${backend})…`, percent: null };
  }
  return { text: `Working with ${model}…`, percent: null };
}

export async function getActiveWhisperSummary() {
  const highAccuracy = getHighAccuracyMode();
  const hasWebGPU = await detectWebGPU();
  return resolveWhisperPlan({ highAccuracy, hasWebGPU });
}
