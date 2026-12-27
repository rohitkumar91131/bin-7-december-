export const WHISPER_HIGH_ACCURACY_KEY = "bean-whisper-high-accuracy";
export const WHISPER_LANGUAGE_KEY = "bean-whisper-language";
export const WHISPER_FORCE_WASM_KEY = "bean-whisper-force-wasm";

export const WHISPER_MODELS = {
  tiny: {
    key: "tiny",
    id: "onnx-community/whisper-tiny",
    label: "Whisper Tiny",
    shortLabel: "Tiny",
    description: "Fastest · Best for mobile",
    sizeWasm: "~45 MB",
    sizeWebgpu: "~115 MB",
  },
  base: {
    key: "base",
    id: "onnx-community/whisper-base",
    label: "Whisper Base",
    shortLabel: "Base",
    description: "High Accuracy · Better Hindi/Hinglish",
    sizeWasm: "~77 MB",
    sizeWebgpu: "~195 MB",
  },
};

export const WHISPER_LANGUAGES = [
  { code: "hi", label: "HI", title: "Hindi / Hinglish" },
  { code: "en", label: "EN", title: "English / Roman" },
];

export function isMobileDevice(nav = typeof navigator !== "undefined" ? navigator : null) {
  const ua = String(nav?.userAgent || "");
  if (/Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) return true;
  if (nav?.userAgentData && typeof nav.userAgentData.mobile === "boolean") {
    return nav.userAgentData.mobile;
  }
  return false;
}

export function getHighAccuracyMode(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  try {
    return storage?.getItem(WHISPER_HIGH_ACCURACY_KEY) === "1";
  } catch {
    return false;
  }
}

export function setHighAccuracyMode(enabled, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  const next = Boolean(enabled);
  try {
    storage?.setItem(WHISPER_HIGH_ACCURACY_KEY, next ? "1" : "0");
  } catch {}
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent("bean-whisper-settings-changed", { detail: { highAccuracy: next } }));
  }
  return next;
}

export function getWhisperLanguage(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  try {
    const raw = storage?.getItem(WHISPER_LANGUAGE_KEY);
    if (raw === "hi" || raw === "en") return raw;
  } catch {}
  return "hi";
}

export function setWhisperLanguage(code, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  const next = code === "en" ? "en" : "hi";
  try {
    storage?.setItem(WHISPER_LANGUAGE_KEY, next);
  } catch {}
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent("bean-whisper-settings-changed", { detail: { language: next } }));
  }
  return next;
}

export function isWebGpuDisabled(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  try {
    return storage?.getItem(WHISPER_FORCE_WASM_KEY) === "1";
  } catch {
    return false;
  }
}

export function setWebGpuDisabled(disabled, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  const next = Boolean(disabled);
  try {
    if (next) storage?.setItem(WHISPER_FORCE_WASM_KEY, "1");
    else storage?.removeItem?.(WHISPER_FORCE_WASM_KEY);
  } catch {}
  return next;
}

/**
 * Returns true if an ONNX Runtime / WebGPU error indicates GPU buffer/device loss
 * or shader compiler crash that should trigger a clean fresh-worker WASM fallback.
 */
export function isWebGpuRuntimeError(error) {
  const text = String(error?.message || error || "");
  return /webgpu|GPUBuffer|GPUDevice|mapAsync|MapAsyncStatus|OrtRun|external Instance reference|shader|vkCreateComputePipelines|DeviceLost/i.test(text);
}

/**
 * Computes the optimal Transformers.js Whisper execution plan for the current device.
 * - Default (highAccuracy = false): Whisper Tiny multilingual (mobile-friendly).
 * - High Accuracy Mode (highAccuracy = true): Whisper Base multilingual.
 * - Mobile browsers (Android/iOS) default to stable WASM q8 (~45-77 MB) to avoid
 *   mobile WebGPU GPU-process crashes (`GPUBuffer.mapAsync` / Adreno shader crashes).
 * - Desktop uses WebGPU (fp32 encoder + q4 merged decoder) unless `forceWasm` is set.
 */
export function resolveWhisperPlan({
  highAccuracy = false,
  hasWebGPU = false,
  isMobile = false,
  forceWasm = false,
} = {}) {
  const model = highAccuracy ? WHISPER_MODELS.base : WHISPER_MODELS.tiny;
  const device = hasWebGPU && !isMobile && !forceWasm ? "webgpu" : "wasm";
  const dtype = device === "webgpu"
    ? { encoder_model: "fp32", decoder_model_merged: "q4" }
    : "q8";
  return {
    modelKey: model.key,
    modelId: model.id,
    modelLabel: model.label,
    device,
    dtype,
    approxSize: device === "webgpu" ? model.sizeWebgpu : model.sizeWasm,
  };
}

/**
 * Classifies hardware tier to give the user a helpful recommendation in Settings.
 */
export function detectHardwareHint(nav = typeof navigator !== "undefined" ? navigator : null) {
  const mobile = isMobileDevice(nav);
  const mem = Number(nav?.deviceMemory || 0);
  const cores = Number(nav?.hardwareConcurrency || 0);
  if (!mobile) {
    return { tier: "desktop", label: "Desktop", recommendedHighAccuracy: true };
  }
  if ((mem && mem <= 4) || (cores && cores <= 4)) {
    return { tier: "low-end-mobile", label: "Mobile (Lite)", recommendedHighAccuracy: false };
  }
  return { tier: "high-end-mobile", label: "Mobile", recommendedHighAccuracy: false };
}

/**
 * Checks whether decoded 16 kHz PCM samples contain meaningful audio energy
 * so Whisper does not hallucinate on pure silence.
 */
export function hasSpeechEnergy(samples, threshold = 0.0025) {
  if (!samples || !samples.length) return false;
  let sumSq = 0;
  const step = Math.max(1, Math.floor(samples.length / 4000));
  let count = 0;
  for (let i = 0; i < samples.length; i += step) {
    const v = samples[i];
    sumSq += v * v;
    count += 1;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, count));
  return rms >= threshold;
}
