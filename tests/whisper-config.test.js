import test from "node:test";
import assert from "node:assert/strict";
import {
  WHISPER_MODELS,
  detectHardwareHint,
  getHighAccuracyMode,
  getWhisperLanguage,
  hasSpeechEnergy,
  resolveWhisperPlan,
  setHighAccuracyMode,
  setWhisperLanguage,
} from "../src/whisper-config.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test("defaults to Whisper Tiny multilingual and switches to Whisper Base in High Accuracy Mode", () => {
  const storage = memoryStorage();
  assert.equal(getHighAccuracyMode(storage), false);

  const defaultWasm = resolveWhisperPlan({ highAccuracy: getHighAccuracyMode(storage), hasWebGPU: false });
  assert.equal(defaultWasm.modelId, WHISPER_MODELS.tiny.id);
  assert.equal(defaultWasm.device, "wasm");
  assert.equal(defaultWasm.dtype, "q8");

  const defaultGpu = resolveWhisperPlan({ highAccuracy: false, hasWebGPU: true });
  assert.equal(defaultGpu.modelId, "onnx-community/whisper-tiny");
  assert.equal(defaultGpu.device, "webgpu");
  assert.deepEqual(defaultGpu.dtype, { encoder_model: "fp32", decoder_model_merged: "q4" });

  setHighAccuracyMode(true, storage);
  assert.equal(getHighAccuracyMode(storage), true);

  const highAccGpu = resolveWhisperPlan({ highAccuracy: getHighAccuracyMode(storage), hasWebGPU: true });
  assert.equal(highAccGpu.modelId, "onnx-community/whisper-base");
  assert.equal(highAccGpu.device, "webgpu");
  assert.deepEqual(highAccGpu.dtype, { encoder_model: "fp32", decoder_model_merged: "q4" });

  const highAccWasm = resolveWhisperPlan({ highAccuracy: true, hasWebGPU: false });
  assert.equal(highAccWasm.modelId, "onnx-community/whisper-base");
  assert.equal(highAccWasm.device, "wasm");
  assert.equal(highAccWasm.dtype, "q8");
});

test("language preference defaults to Hindi/Hinglish (hi) and toggles cleanly with English (en)", () => {
  const storage = memoryStorage();
  assert.equal(getWhisperLanguage(storage), "hi");
  setWhisperLanguage("en", storage);
  assert.equal(getWhisperLanguage(storage), "en");
  setWhisperLanguage("invalid", storage);
  assert.equal(getWhisperLanguage(storage), "hi");
});

test("silence energy gate rejects silent clips and accepts speech signals", () => {
  assert.equal(hasSpeechEnergy(new Float32Array(16000)), false);
  const loud = new Float32Array(16000);
  for (let i = 0; i < loud.length; i++) loud[i] = Math.sin(i * 0.1) * 0.2;
  assert.equal(hasSpeechEnergy(loud), true);
});

test("hardware tier detection differentiates low-end mobile, high-end mobile, and desktop", () => {
  assert.equal(
    detectHardwareHint({ userAgent: "Mozilla/5.0 (Linux; Android 13; Mobile)", deviceMemory: 4, hardwareConcurrency: 4 }).tier,
    "low-end-mobile",
  );
  assert.equal(
    detectHardwareHint({ userAgent: "Mozilla/5.0 (Linux; Android 15; Mobile)", deviceMemory: 8, hardwareConcurrency: 8 }).tier,
    "high-end-mobile",
  );
  assert.equal(
    detectHardwareHint({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)", deviceMemory: 16, hardwareConcurrency: 12 }).tier,
    "desktop",
  );
});

test("inspectWhisperModelCache accurately distinguishes not downloaded, partial, and downloaded models", async () => {
  const { inspectWhisperModelCache } = await import("../src/whisper-client.js");
  const stored = new Map();
  const mockCaches = {
    async open() {
      return {
        async keys() {
          return [...stored.keys()].map((url) => ({ url }));
        },
        async match(req) {
          const size = stored.get(req.url) || 0;
          return { headers: { get: (h) => (h.toLowerCase() === "content-length" ? String(size) : null) } };
        },
      };
    },
  };

  // Empty cache -> not downloaded
  const empty = await inspectWhisperModelCache("onnx-community/whisper-tiny", mockCaches);
  assert.equal(empty.downloaded, false);
  assert.equal(empty.partial, false);

  // Only tokenizer / config cached -> partial, not downloaded
  stored.set("https://huggingface.co/onnx-community/whisper-tiny/resolve/main/tokenizer.json", 1024);
  const partial = await inspectWhisperModelCache("onnx-community/whisper-tiny", mockCaches);
  assert.equal(partial.downloaded, false);
  assert.equal(partial.partial, true);

  // Both encoder and decoder ONNX cached -> downloaded with accurate byte count
  stored.set("https://huggingface.co/onnx-community/whisper-tiny/resolve/main/onnx/encoder_model_quantized.onnx", 15_000_000);
  stored.set("https://huggingface.co/onnx-community/whisper-tiny/resolve/main/onnx/decoder_model_merged_quantized.onnx", 30_000_000);
  const ready = await inspectWhisperModelCache("onnx-community/whisper-tiny", mockCaches);
  assert.equal(ready.downloaded, true);
  assert.equal(ready.partial, false);
  assert.equal(ready.totalBytes, 45_001_024);

  // Different model (whisper-base) is still reported as not downloaded
  const base = await inspectWhisperModelCache("onnx-community/whisper-base", mockCaches);
  assert.equal(base.downloaded, false);
});

test("mobile browsers and forceWasm safely select WASM q8 even when WebGPU is present", async () => {
  const { isWebGpuDisabled, isWebGpuRuntimeError, setWebGpuDisabled } = await import("../src/whisper-config.js");
  const mobilePlan = resolveWhisperPlan({ highAccuracy: false, hasWebGPU: true, isMobile: true });
  assert.equal(mobilePlan.device, "wasm");
  assert.equal(mobilePlan.dtype, "q8");

  const storage = memoryStorage();
  assert.equal(isWebGpuDisabled(storage), false);
  setWebGpuDisabled(true, storage);
  assert.equal(isWebGpuDisabled(storage), true);

  const forcedPlan = resolveWhisperPlan({ highAccuracy: true, hasWebGPU: true, isMobile: false, forceWasm: isWebGpuDisabled(storage) });
  assert.equal(forcedPlan.device, "wasm");
  assert.equal(forcedPlan.dtype, "q8");
  assert.equal(forcedPlan.modelId, "onnx-community/whisper-base");

  const ortErr = new Error(
    "failed to call OrtRun(). ERROR_CODE: 1, ERROR_MESSAGE: onnxruntime/core/providers/webgpu/buffer_manager.cc:643 "
    + "wgpu::MapAsyncStatus value: 4, message: Failed to execute 'mapAsync' on 'GPUBuffer': A valid external Instance reference no longer exists.",
  );
  assert.equal(isWebGpuRuntimeError(ortErr), true);
  assert.equal(isWebGpuRuntimeError(new Error("Network offline")), false);
});
