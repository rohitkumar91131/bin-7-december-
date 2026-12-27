import {
  getHighAccuracyMode,
  getWhisperLanguage,
  hasSpeechEnergy,
  isMobileDevice,
  isWebGpuDisabled,
  isWebGpuRuntimeError,
  resolveWhisperPlan,
  setWebGpuDisabled,
} from "./whisper-config.js";

const WHISPER_SAMPLE_RATE = 16000;
const TRANSFORMERS_CACHE_NAME = "transformers-cache";

let workerInstance = null;
let requestCounter = 0;
let queueTail = Promise.resolve();
let cachedWebGpuPromise = null;
const inflight = new Map();
const stateListeners = new Set();

let runtimeState = {
  busy: false,
  stage: "idle", // "idle" | "loading" | "downloading" | "transcribing"
  modelId: "",
  modelLabel: "",
  device: "",
  percent: null,
};

function notifyWhisperState(patch) {
  runtimeState = { ...runtimeState, ...patch };
  for (const listener of stateListeners) {
    try { listener(runtimeState); } catch {}
  }
}

export function getWhisperRuntimeState() {
  return { ...runtimeState };
}

export function subscribeWhisperState(listener) {
  if (typeof listener !== "function") return () => {};
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

export function shouldForceWasm() {
  return isMobileDevice() || isWebGpuDisabled();
}

export function detectWebGPU() {
  if (shouldForceWasm()) return Promise.resolve(false);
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

function resetWorker() {
  if (!workerInstance) return;
  try { workerInstance.terminate(); } catch {}
  workerInstance = null;
}

function getWorker() {
  if (workerInstance) return workerInstance;
  workerInstance = new Worker(new URL("./whisper-worker.js", import.meta.url), { type: "module" });
  workerInstance.onmessage = (event) => {
    const data = event.data || {};
    const entry = inflight.get(data.id);
    if (!entry) return;
    if (data.type === "progress" || data.type === "status") {
      if (data.type === "progress") {
        notifyWhisperState({
          busy: true,
          stage: "downloading",
          modelLabel: data.modelLabel || runtimeState.modelLabel,
          device: data.device || runtimeState.device,
          percent: typeof data.progress === "number" ? data.progress : runtimeState.percent,
        });
      } else if (data.stage === "loading" || data.stage === "fallback") {
        notifyWhisperState({
          busy: true,
          stage: "loading",
          modelLabel: data.modelLabel || runtimeState.modelLabel,
          device: data.device || runtimeState.device,
          percent: null,
        });
      } else if (data.stage === "transcribing") {
        notifyWhisperState({
          busy: true,
          stage: "transcribing",
          modelLabel: data.modelLabel || runtimeState.modelLabel,
          device: data.device || runtimeState.device,
          percent: null,
        });
      }
      entry.onProgress?.(data);
      return;
    }
    inflight.delete(data.id);
    notifyWhisperState({
      busy: false,
      stage: "idle",
      modelId: data.modelId || runtimeState.modelId,
      modelLabel: data.modelLabel || runtimeState.modelLabel,
      device: data.device || runtimeState.device,
      percent: null,
    });
    if (data.type === "error") {
      const err = new Error(data.message || "Transcription failed.");
      err.webgpuFailed = Boolean(data.webgpuFailed) || isWebGpuRuntimeError(err);
      entry.reject(err);
    } else {
      entry.resolve(data);
    }
  };
  workerInstance.onerror = (event) => {
    const err = new Error(event?.message || "Voice AI worker failed to start.");
    err.webgpuFailed = !shouldForceWasm();
    for (const entry of inflight.values()) entry.reject(err);
    inflight.clear();
    notifyWhisperState({ busy: false, stage: "idle", percent: null });
    resetWorker();
  };
  return workerInstance;
}

function runWorkerRequest(payload, { onProgress, transfer } = {}) {
  const worker = getWorker();
  const id = ++requestCounter;
  return new Promise((resolve, reject) => {
    inflight.set(id, { resolve, reject, onProgress });
    if (transfer?.length) worker.postMessage({ ...payload, id }, transfer);
    else worker.postMessage({ ...payload, id });
  });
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
 * Inspects Transformers.js browser Cache Storage (`transformers-cache`) to report
 * whether the requested Whisper model weights (encoder + decoder ONNX) are cached locally.
 */
export async function inspectWhisperModelCache(modelId, cacheStorage = typeof caches !== "undefined" ? caches : null) {
  if (!modelId || !cacheStorage || typeof cacheStorage.open !== "function") {
    return { downloaded: false, partial: false, fileCount: 0, totalBytes: 0 };
  }
  try {
    const cache = await cacheStorage.open(TRANSFORMERS_CACHE_NAME);
    const keys = await cache.keys();
    const matched = keys.filter((req) => String(req?.url || "").includes(modelId));
    if (!matched.length) {
      return { downloaded: false, partial: false, fileCount: 0, totalBytes: 0 };
    }
    let hasEncoder = false;
    let hasDecoder = false;
    let totalBytes = 0;
    for (const req of matched) {
      const url = String(req.url || "");
      if (/encoder_model.*\.onnx/i.test(url)) hasEncoder = true;
      if (/decoder_model.*\.onnx/i.test(url)) hasDecoder = true;
      try {
        const res = await cache.match(req);
        const len = Number(res?.headers?.get?.("content-length") || 0);
        if (len > 0) totalBytes += len;
      } catch {}
    }
    const downloaded = hasEncoder && hasDecoder;
    return {
      downloaded,
      partial: !downloaded && matched.length > 0,
      fileCount: matched.length,
      totalBytes,
    };
  } catch {
    return { downloaded: false, partial: false, fileCount: 0, totalBytes: 0 };
  }
}

/**
 * Pre-downloads and caches the active Whisper model (Tiny or Base) into browser Cache Storage.
 * If WebGPU fails, terminates the tainted worker, persists WASM fallback, and retries cleanly.
 */
export function warmupWhisperModel({
  highAccuracy = getHighAccuracyMode(),
  onProgress,
} = {}) {
  return enqueueWorkerTask(async () => {
    const forceWasm = shouldForceWasm();
    try {
      return await runWorkerRequest(
        { type: "warmup", highAccuracy: Boolean(highAccuracy), forceWasm },
        { onProgress },
      );
    } catch (error) {
      if (!forceWasm && (error?.webgpuFailed || isWebGpuRuntimeError(error))) {
        setWebGpuDisabled(true);
        cachedWebGpuPromise = Promise.resolve(false);
        resetWorker();
        const fallbackPlan = resolveWhisperPlan({ highAccuracy, hasWebGPU: false, forceWasm: true });
        onProgress?.({
          type: "status",
          stage: "fallback",
          modelLabel: fallbackPlan.modelLabel,
          device: "wasm",
        });
        return runWorkerRequest(
          { type: "warmup", highAccuracy: Boolean(highAccuracy), forceWasm: true },
          { onProgress },
        );
      }
      throw error;
    }
  });
}

/**
 * Transcribes an audio Blob locally in the browser using Transformers.js Whisper
 * (Tiny by default, Base in High Accuracy Mode; mobile safely uses WASM q8, desktop uses
 * WebGPU with automatic fresh-worker WASM retry on any GPU/OrtRun error).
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
    const forceWasm = shouldForceWasm();
    try {
      // When trying WebGPU on desktop, keep a copy in case WebGPU crashes and we need a clean-worker WASM retry.
      const sendBuffer = forceWasm ? samples : new Float32Array(samples);
      return await runWorkerRequest(
        {
          type: "transcribe",
          audio: sendBuffer,
          highAccuracy: Boolean(highAccuracy),
          language,
          forceWasm,
        },
        { onProgress, transfer: [sendBuffer.buffer] },
      );
    } catch (error) {
      if (!forceWasm && (error?.webgpuFailed || isWebGpuRuntimeError(error))) {
        setWebGpuDisabled(true);
        cachedWebGpuPromise = Promise.resolve(false);
        resetWorker();
        const fallbackPlan = resolveWhisperPlan({ highAccuracy, hasWebGPU: false, forceWasm: true });
        onProgress?.({
          type: "status",
          stage: "fallback",
          modelLabel: fallbackPlan.modelLabel,
          device: "wasm",
        });
        return runWorkerRequest(
          {
            type: "transcribe",
            audio: samples,
            highAccuracy: Boolean(highAccuracy),
            language,
            forceWasm: true,
          },
          { onProgress, transfer: [samples.buffer] },
        );
      }
      throw error;
    }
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
  const isMobile = isMobileDevice();
  const forceWasm = shouldForceWasm();
  const hasWebGPU = forceWasm ? false : await detectWebGPU();
  const plan = resolveWhisperPlan({ highAccuracy, hasWebGPU, isMobile, forceWasm });
  const cache = await inspectWhisperModelCache(plan.modelId);
  return { ...plan, cache };
}
