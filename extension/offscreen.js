// Невидимый документ расширения: микрофон + модель распознавания.
// Service worker не умеет ни getUserMedia, ни WebGPU, поэтому всё тяжёлое живёт здесь.
import { Recorder } from "./recorder.js";
import { getSettings, transcribeServer, findServer } from "./common.js";
import { getEngine, resolveBackend, dropAllExcept, dropEngine, webgpuInfo } from "./engine/runtime.js";
import { applyRules } from "./engine/cleanup.js";
import { MODELS } from "./engine/models.js";
import { downloadState, deleteAllModels, storageUsage } from "./engine/store.js";

const rec = new Recorder();
let recording = false;
let ticker = null;
let lastAudio = null;
let status = { state: "idle" }; // idle | loading | ready | error

const toUI = (msg) => chrome.runtime.sendMessage({ target: "ui", ...msg }).catch(() => {});

function tick() {
  // Пинг удерживает service worker живым и обновляет индикатор в поле ввода.
  chrome.runtime.sendMessage({ target: "bg", type: "tick", seconds: rec.seconds, level: rec.level }).catch(() => {});
}

function progress(p) {
  status = { ...status, state: "loading", ...p };
  toUI({ type: "progress", ...p });
}

// Загружает (и при необходимости скачивает) выбранную модель.
async function prepare(s) {
  s ??= await getSettings();
  if (s.engine === "server") return { ok: true, engine: "server" };
  const backend = await resolveBackend(s.backend);
  const key = s.model + "/" + backend;
  if (status.state === "ready" && status.key === key) return { ok: true, ...status };
  const t0 = performance.now();
  status = { state: "loading", key, model: s.model, backend };
  try {
    await dropAllExcept(key); // не держим в памяти две модели
    await getEngine(s.model, backend, progress);
    status = { state: "ready", key, model: s.model, backend, loadMs: Math.round(performance.now() - t0) };
  } catch (e) {
    status = { state: "error", key, model: s.model, backend, error: String(e.message || e) };
  }
  toUI({ type: "status", status });
  return { ok: status.state === "ready", ...status };
}

async function transcribe(audio, s) {
  if (s.engine === "server") {
    const r = await transcribeServer(audio, s.clean);
    return { ...r, engine: "server" };
  }
  const p = await prepare(s);
  if (!p.ok) throw new Error(p.error);
  const eng = await getEngine(s.model, p.backend);
  const r = await eng.recognize(audio);
  const text = s.clean === "off" ? r.text : applyRules(r.text);
  return {
    text,
    raw: r.text,
    duration: +(audio.length / 16000).toFixed(2),
    asr_ms: Math.round(r.totalMs),
    timing: r.timing,
    engine: "browser",
    backend: p.backend,
    model: s.model,
  };
}

// Сравнение скорости на последней записи: WebGPU, WASM и (если есть) Linux-сервер.
async function bench() {
  if (!lastAudio) return { ok: false, error: "Сначала сделайте пробную запись" };
  const s = await getSettings();
  const rows = [];
  const gpu = await webgpuInfo();
  for (const backend of gpu.ok && gpu.f16 ? ["webgpu", "wasm"] : ["wasm"]) {
    toUI({ type: "bench", note: `${backend}: загрузка модели…` });
    try {
      await dropAllExcept(s.model + "/" + backend);
      const t0 = performance.now();
      const eng = await getEngine(s.model, backend, (p) => toUI({ type: "progress", ...p }));
      const loadMs = performance.now() - t0;
      toUI({ type: "bench", note: `${backend}: распознаю…` });
      const runs = [];
      for (let i = 0; i < 3; i++) runs.push((await eng.recognize(lastAudio)).totalMs);
      const r = await eng.recognize(lastAudio);
      rows.push({ name: backend === "webgpu" ? "Браузер · WebGPU" : "Браузер · WASM (CPU)", ms: Math.min(...runs), loadMs, text: r.text });
    } catch (e) {
      rows.push({ name: backend, error: String(e.message || e) });
    }
  }
  status = { state: "idle" };
  if (await findServer()) {
    try {
      const t0 = performance.now();
      const r = await transcribeServer(lastAudio, "off");
      rows.push({ name: "Linux-сервер (нативный CPU)", ms: r.asr_ms, netMs: performance.now() - t0, text: r.text });
    } catch {}
  }
  prepare(s); // вернуть рабочую модель
  return { ok: true, seconds: lastAudio.length / 16000, rows };
}

async function handle(msg) {
  switch (msg.type) {
    case "copy": {
      const ta = document.createElement("textarea");
      ta.value = msg.text;
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      return { ok: true };
    }
    case "prepare":
      return prepare();
    case "status": {
      const s = await getSettings();
      const backend = await resolveBackend(s.backend).catch(() => "wasm");
      const models = {};
      for (const id of Object.keys(MODELS)) models[id] = await downloadState(MODELS[id], backend);
      return { status, gpu: await webgpuInfo(), backend, models, usage: await storageUsage(), isolated: self.crossOriginIsolated };
    }
    case "deleteModels": {
      for (const id of Object.keys(MODELS)) for (const b of ["webgpu", "wasm"]) await dropEngine(id, b);
      await deleteAllModels();
      status = { state: "idle" };
      return { ok: true };
    }
    case "bench":
      return bench();
    case "start": {
      if (recording) return { ok: true };
      const s = await getSettings();
      if (s.engine === "browser") {
        const backend = await resolveBackend(s.backend).catch(() => "wasm");
        if (!(await downloadState(MODELS[s.model], backend)).complete) {
          return { ok: false, error: "Модель ещё не скачана — откройте настройки диктовки и нажмите «Скачать»." };
        }
        prepare(s); // грузим модель в память параллельно с записью
      }
      try {
        await rec.start();
      } catch (e) {
        return { ok: false, error: micError(e) };
      }
      recording = true;
      ticker = setInterval(tick, 400);
      return { ok: true };
    }
    case "stop":
    case "cancel": {
      if (!recording) return { ok: true, text: "" };
      recording = false;
      clearInterval(ticker);
      const audio = await rec.stop();
      if (msg.type === "cancel") return { ok: true, text: "" };
      lastAudio = audio;
      try {
        return { ok: true, ...(await transcribe(audio, await getSettings())) };
      } catch (e) {
        return { ok: false, error: String(e.message || e) };
      }
    }
  }
}

function micError(e) {
  if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) {
    return "Нет доступа к микрофону. Откройте настройки расширения и нажмите «Разрешить микрофон».";
  }
  if (e && e.name === "NotFoundError") return "Микрофон не найден.";
  return "Ошибка микрофона: " + (e?.message || e);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return;
  handle(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true; // ответ асинхронный
});

// Предзагрузка модели, если она уже скачана (чтобы первая диктовка была быстрой).
(async () => {
  const s = await getSettings();
  if (s.engine !== "browser") return;
  const backend = await resolveBackend(s.backend).catch(() => "wasm");
  if ((await downloadState(MODELS[s.model], backend)).complete) prepare(s);
})();
