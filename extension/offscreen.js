// Невидимый документ расширения: микрофон + модель распознавания.
// Service worker не умеет ни getUserMedia, ни WebGPU, поэтому всё тяжёлое живёт здесь.
import { Recorder } from "./recorder.js";
import { getSettings } from "./common.js";
import { getEngine, resolveBackend, dropAllExcept, dropEngine } from "./engine/runtime.js";
import { applyRules } from "./engine/cleanup.js";
import { MODELS } from "./engine/models.js";
import { downloadState, deleteModel, storageUsage } from "./engine/store.js";

const rec = new Recorder();
let recording = false;
let ticker = null;
let status = { state: "idle" }; // idle | loading | ready | error

const toUI = (msg) => chrome.runtime.sendMessage({ target: "ui", ...msg }).catch(() => {});

function tick() {
  // Пинг удерживает service worker живым и обновляет индикатор в поле ввода.
  chrome.runtime.sendMessage({ target: "bg", type: "tick", seconds: rec.seconds, level: rec.level }).catch(() => {});
}

// Загружает (и при необходимости скачивает) выбранную модель.
// Сначала пробуем видеоядро (WebGPU); если не вышло — процессор (WASM).
async function prepare(s) {
  s ??= await getSettings();
  if (status.state === "ready" && status.model === s.model) return { ok: true, ...status };
  if (status.state === "loading" && status.model === s.model && status.promise) return status.promise;

  const run = async () => {
    let backend = await resolveBackend("auto");
    for (;;) {
      try {
        await dropAllExcept(s.model + "/" + backend); // не держим в памяти две модели
        await getEngine(s.model, backend, (p) => toUI({ type: "progress", ...p }));
        status = { state: "ready", model: s.model, backend };
        break;
      } catch (e) {
        if (backend === "webgpu") {
          console.warn("WebGPU не сработал, переключаюсь на процессор:", e);
          await dropEngine(s.model, "webgpu");
          backend = "wasm";
          continue;
        }
        status = { state: "error", model: s.model, error: String(e.message || e) };
        break;
      }
    }
    toUI({ type: "status" });
    return { ok: status.state === "ready", ...status };
  };
  status = { state: "loading", model: s.model };
  status.promise = run();
  return status.promise;
}

async function isDownloaded(modelId) {
  const backend = await resolveBackend("auto");
  return (await downloadState(MODELS[modelId], backend)).complete;
}

async function transcribe(audio, s) {
  const p = await prepare(s);
  if (!p.ok) throw new Error(p.error);
  const eng = await getEngine(s.model, p.backend);
  const r = await eng.recognize(audio, { language: s.language });
  return { text: s.clean === "off" ? r.text : applyRules(r.text) };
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
    case "warmup": {
      const s = await getSettings();
      if (await isDownloaded(s.model)) prepare(s);
      return { ok: true };
    }
    case "status": {
      const s = await getSettings();
      const { promise, ...st } = status;
      void promise;
      return { status: st, downloaded: await isDownloaded(s.model), usage: await storageUsage() };
    }
    case "deleteModel": {
      const id = (await getSettings()).model;
      for (const b of ["webgpu", "wasm"]) await dropEngine(id, b);
      await deleteModel(MODELS[id]);
      if (status.model === id) status = { state: "idle" };
      return { ok: true };
    }
    case "start": {
      if (recording) return { ok: true };
      const s = await getSettings();
      if (!(await isDownloaded(s.model))) {
        return { ok: false, error: "Модель ещё не скачана — откройте настройки диктовки и нажмите «Скачать»." };
      }
      prepare(s); // грузим модель в память параллельно с записью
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
  if (await isDownloaded(s.model)) prepare(s);
})();
