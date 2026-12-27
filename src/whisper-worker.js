import { env, pipeline } from "@huggingface/transformers";
import { resolveWhisperPlan } from "./whisper-config.js";

// Fetch pre-converted ONNX weights from Hugging Face Hub and cache locally in Browser Cache API.
env.allowLocalModels = false;
env.useBrowserCache = true;

let loadedPipeline = null;
let loadedModelId = "";
let loadedDevice = "";
let webGpuSupported = null;
let webGpuFailedAtRuntime = false;

async function detectWebGPUInWorker() {
  if (webGpuFailedAtRuntime) return false;
  if (webGpuSupported !== null) return webGpuSupported;
  try {
    if (typeof navigator === "undefined" || !navigator.gpu) {
      webGpuSupported = false;
      return false;
    }
    const adapter = await navigator.gpu.requestAdapter();
    webGpuSupported = Boolean(adapter);
    return webGpuSupported;
  } catch {
    webGpuSupported = false;
    return false;
  }
}

async function disposeLoadedPipeline() {
  if (!loadedPipeline) return;
  const prev = loadedPipeline;
  loadedPipeline = null;
  loadedModelId = "";
  loadedDevice = "";
  try {
    if (typeof prev.dispose === "function") await prev.dispose();
  } catch {}
}

function makeProgressHandler(requestId, plan) {
  const fileProgress = new Map();
  return (info) => {
    if (!info) return;
    const file = info.file || "";
    if (info.status === "progress" && file) {
      const pct = typeof info.progress === "number"
        ? info.progress
        : (info.total ? (info.loaded / info.total) * 100 : 0);
      fileProgress.set(file, Math.max(0, Math.min(100, pct)));
    } else if (info.status === "done" && file) {
      fileProgress.set(file, 100);
    }
    let aggregate = null;
    if (fileProgress.size > 0) {
      let sum = 0;
      for (const value of fileProgress.values()) sum += value;
      aggregate = Math.round(sum / fileProgress.size);
    }
    self.postMessage({
      type: "progress",
      id: requestId,
      status: info.status || "progress",
      file,
      progress: aggregate,
      modelLabel: plan.modelLabel,
      device: plan.device,
      approxSize: plan.approxSize,
    });
  };
}

async function ensurePipeline(requestId, highAccuracy) {
  const canUseWebGPU = await detectWebGPUInWorker();
  let plan = resolveWhisperPlan({ highAccuracy, hasWebGPU: canUseWebGPU });

  if (loadedPipeline && loadedModelId === plan.modelId && loadedDevice === plan.device) {
    return { transcriber: loadedPipeline, plan };
  }

  // Free previous model weights before loading another size/backend to keep mobile RAM low.
  await disposeLoadedPipeline();

  try {
    self.postMessage({
      type: "status",
      id: requestId,
      stage: "loading",
      modelLabel: plan.modelLabel,
      device: plan.device,
      approxSize: plan.approxSize,
    });
    loadedPipeline = await pipeline("automatic-speech-recognition", plan.modelId, {
      device: plan.device,
      dtype: plan.dtype,
      progress_callback: makeProgressHandler(requestId, plan),
    });
    loadedModelId = plan.modelId;
    loadedDevice = plan.device;
    return { transcriber: loadedPipeline, plan };
  } catch (err) {
    // Seamless CPU WASM fallback if WebGPU fails to initialize or compile shaders on device.
    if (plan.device === "webgpu") {
      webGpuFailedAtRuntime = true;
      webGpuSupported = false;
      await disposeLoadedPipeline();
      plan = resolveWhisperPlan({ highAccuracy, hasWebGPU: false });
      self.postMessage({
        type: "status",
        id: requestId,
        stage: "fallback",
        modelLabel: plan.modelLabel,
        device: plan.device,
        approxSize: plan.approxSize,
      });
      loadedPipeline = await pipeline("automatic-speech-recognition", plan.modelId, {
        device: plan.device,
        dtype: plan.dtype,
        progress_callback: makeProgressHandler(requestId, plan),
      });
      loadedModelId = plan.modelId;
      loadedDevice = plan.device;
      return { transcriber: loadedPipeline, plan };
    }
    throw err;
  }
}

async function runTranscription(requestId, audio, { highAccuracy, language }) {
  const { transcriber, plan } = await ensurePipeline(requestId, highAccuracy);
  self.postMessage({
    type: "status",
    id: requestId,
    stage: "transcribing",
    modelLabel: plan.modelLabel,
    device: plan.device,
  });

  const started = performance.now();
  const options = {
    task: "transcribe",
    language: language === "en" ? "english" : "hindi",
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: false,
  };

  try {
    const output = await transcriber(audio, options);
    const text = String(output?.text || "").trim();
    return {
      text,
      device: plan.device,
      modelId: plan.modelId,
      modelLabel: plan.modelLabel,
      ms: Math.round(performance.now() - started),
    };
  } catch (err) {
    // If WebGPU crashes mid-inference (e.g. mobile GPU device lost), retry cleanly on WASM CPU.
    if (plan.device === "webgpu") {
      webGpuFailedAtRuntime = true;
      webGpuSupported = false;
      await disposeLoadedPipeline();
      return runTranscription(requestId, audio, { highAccuracy, language });
    }
    throw err;
  }
}

self.onmessage = async (event) => {
  const data = event.data || {};
  const id = data.id;
  try {
    if (data.type === "warmup") {
      const { plan } = await ensurePipeline(id, Boolean(data.highAccuracy));
      self.postMessage({ type: "ready", id, device: plan.device, modelId: plan.modelId, modelLabel: plan.modelLabel });
      return;
    }
    if (data.type === "transcribe") {
      const audio = data.audio instanceof Float32Array ? data.audio : new Float32Array(data.audio || []);
      const result = await runTranscription(id, audio, {
        highAccuracy: Boolean(data.highAccuracy),
        language: data.language || "hi",
      });
      self.postMessage({ type: "result", id, ...result });
    }
  } catch (error) {
    self.postMessage({
      type: "error",
      id,
      message: error?.message || String(error || "Whisper transcription failed."),
    });
  }
};
