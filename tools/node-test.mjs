// Проверка JS-движка вне браузера: node tools/node-test.mjs <модель> <cpu|wasm> <файл.f32 16кГц>...
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { MODELS } from "../extension/engine/models.js";
import { AsrEngine } from "../extension/engine/engine.js";
import { applyRules } from "../extension/engine/cleanup.js";

const [modelId = "gigaam-v4", backend = "cpu", ...files] = process.argv.slice(2);
const spec = MODELS[modelId];
const ort = backend === "cpu" ? (await import("onnxruntime-node")).default : await import("onnxruntime-web");
if (backend === "wasm") ort.env.wasm.numThreads = Number(process.env.THREADS || 4);

const HF = path.resolve(import.meta.dirname, "../models/hf/hub");
async function loadFile(spec, name, { local } = {}) {
  if (local) return fs.readFileSync(path.resolve(import.meta.dirname, "../extension", name));
  const dir = path.join(HF, "models--" + spec.repo.replace("/", "--"), "snapshots");
  for (const snap of fs.readdirSync(dir)) {
    const p = path.join(dir, snap, name);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  }
  throw new Error("нет файла " + name + " (скачайте через huggingface_hub)");
}

let t = performance.now();
const eng = await AsrEngine.create(ort, spec, backend, loadFile, (s) => process.stderr.write(s + "… "));
console.log(`\nзагрузка ${modelId}/${backend}: ${((performance.now() - t) / 1000).toFixed(1)} с`);
for (const f of files) {
  const raw = execFileSync("ffmpeg", ["-loglevel", "error", "-i", f, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], { maxBuffer: 1 << 30 });
  const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const r = await eng.recognize(x, { language: process.env.WLANG || "auto" });
  const tm = Object.entries(r.timing).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", ");
  console.log(`--- ${path.basename(f)}: ${(x.length / 16000).toFixed(1)} с аудио → ${r.totalMs.toFixed(0)} мс (${tm}; кусков ${r.chunks}${r.language ? "; язык " + r.language : ""})`);
  console.log(applyRules(r.text));
}
