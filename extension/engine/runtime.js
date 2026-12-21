// Связка движка с onnxruntime-web в расширении: выбор бэкенда, загрузка, кэш экземпляра.
import * as ort from "../vendor/ort/ort.webgpu.min.mjs";
import { AsrEngine } from "./engine.js";
import { MODELS } from "./models.js";
import { loadFile } from "./store.js";

ort.env.wasm.wasmPaths = chrome.runtime.getURL("vendor/ort/");
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 4) : 1;
ort.env.logLevel = "error";

export { ort };

let gpuInfo = null;
export async function webgpuInfo() {
  if (gpuInfo) return gpuInfo;
  try {
    const a = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    gpuInfo = a
      ? { ok: true, f16: a.features.has("shader-f16"), name: a.info?.description || a.info?.architecture || a.info?.vendor || "GPU" }
      : { ok: false };
  } catch {
    gpuInfo = { ok: false };
  }
  return gpuInfo;
}

export async function resolveBackend(pref) {
  if (pref === "wasm") return "wasm";
  const g = await webgpuInfo();
  if (g.ok && g.f16) return "webgpu";
  if (pref === "webgpu") throw new Error("WebGPU с поддержкой fp16 недоступен на этом устройстве");
  return "wasm";
}

const engines = new Map(); // key → Promise<AsrEngine>

export function getEngine(modelId, backend, onProgress = () => {}) {
  const key = modelId + "/" + backend;
  if (!engines.has(key)) {
    const spec = MODELS[modelId];
    if (!spec) throw new Error("Нет такой модели: " + modelId);
    const p = AsrEngine.create(
      ort,
      spec,
      backend,
      (s, name, o) => loadFile(s, name, o, (file, got, total) => onProgress({ stage: "download", file, got, total })),
      (stage) => onProgress({ stage })
    ).catch((e) => {
      engines.delete(key);
      throw e;
    });
    engines.set(key, p);
  }
  return engines.get(key);
}

export async function dropEngine(modelId, backend) {
  const key = modelId + "/" + backend;
  const p = engines.get(key);
  engines.delete(key);
  if (p) (await p.catch(() => null))?.dispose();
}

export async function dropAllExcept(keepKey) {
  for (const key of [...engines.keys()]) if (key !== keepKey) await dropEngine(...key.split("/"));
}
