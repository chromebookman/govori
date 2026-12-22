// Невидимый документ расширения: микрофон + модель распознавания + запись в историю.
// Service worker не умеет ни getUserMedia, ни WebGPU, поэтому всё тяжёлое живёт здесь.
import { Recorder } from "./recorder.js";
import { getSettings } from "./common.js";
import { getEngine, resolveBackend, dropAllExcept, dropEngine } from "./engine/runtime.js";
import { applyRules } from "./engine/cleanup.js";
import { MODELS, remoteFiles } from "./engine/models.js";
import { downloadState, deleteModel, loadFile, storageUsage } from "./engine/store.js";
import { addItem, addVersion, getAudio, decodeWav, loudness, makePeaks, prune } from "./history.js";
import { t } from "./i18n.js";

const rec = new Recorder();
const live = new BroadcastChannel("govori-live"); // волна и таймер для окошка записи и страницы
let source = null;       // кто пишет: "ime" (диктовка) | "page" (проба на странице) | null
let ticker = null;
let maxSec = 600;
let limitSent = false;
let levels = [];
let status = { state: "idle" }; // idle | loading | ready | error

const toUI = (msg) => chrome.runtime.sendMessage({ target: "ui", ...msg }).catch(() => {});
const toBg = (msg) => chrome.runtime.sendMessage({ target: "bg", ...msg }).catch(() => {});

// ---------- очереди ----------

// Операции по одной: модель в памяти одна, и её нельзя выгрузить посреди распознавания.
function queue() {
  let chain = Promise.resolve();
  return (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };
}
const withModel = queue();
const withMic = queue();

// ---------- модель ----------

// Загружает модель в память. Сначала пробуем видеоядро (WebGPU); если не вышло — процессор (WASM).
async function prepare(model) {
  if (status.state === "ready" && status.model === model) return status;
  status = { state: "loading", model };
  toUI({ type: "status" });
  let backend = await resolveBackend("auto");
  for (;;) {
    try {
      await dropAllExcept(model + "/" + backend); // не держим в памяти две модели
      await getEngine(model, backend);
      status = { state: "ready", model, backend };
      break;
    } catch (e) {
      if (backend === "webgpu") {
        console.info("WebGPU failed, falling back to CPU:", e);
        await dropEngine(model, "webgpu");
        backend = "wasm";
        continue;
      }
      status = { state: "error", model, error: String(e.message || e) };
      break;
    }
  }
  toUI({ type: "status" });
  return status;
}

async function isDownloaded(model) {
  return (await downloadState(MODELS[model], await resolveBackend("auto"))).complete;
}

async function warmup() {
  const { model } = await getSettings();
  if (await isDownloaded(model)) withModel(() => prepare(model));
}

function transcribe(audio, model, s) {
  return withModel(async () => {
    for (let attempt = 0; ; attempt++) {
      const p = await prepare(model);
      if (p.state !== "ready") throw new Error(p.error);
      try {
        const eng = await getEngine(model, p.backend);
        const r = await eng.recognize(audio, { language: s.language });
        return s.clean === "off" ? r.text : applyRules(r.text);
      } catch (e) {
        // например, видеоядро сбросилось после сна — загружаем модель заново и повторяем один раз
        await dropEngine(model, p.backend);
        status = { state: "idle" };
        if (attempt) throw e;
      }
    }
  });
}

const downloads = new Map(); // модель → { got, total, promise }

function download(model) {
  if (downloads.has(model)) return downloads.get(model).promise;
  const d = { got: 0, total: 0 };
  downloads.set(model, d);
  d.promise = (async () => {
    try {
      const spec = MODELS[model];
      const backend = await resolveBackend("auto");
      const { files, have } = await downloadState(spec, backend);
      d.total = spec.sizeMB[backend] * 1e6;
      let before = 0;
      for (const [i, f] of files.entries()) {
        if (have[i]) continue;
        let size = 0;
        await loadFile(spec, f, {}, (_n, got) => {
          size = got;
          d.got = before + got;
          d.total = Math.max(d.total, d.got);
          toUI({ type: "progress", model, got: d.got, total: d.total });
        });
        before += size;
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    } finally {
      downloads.delete(model);
      toUI({ type: "status" });
      warmup();
    }
  })();
  return d.promise;
}

// ---------- запись ----------

const left = () => Math.max(0, maxSec - rec.seconds);
const snapshot = () => ({ seconds: rec.seconds, left: left(), silent: rec.quiet > 2.5, paused: rec.paused, mic: rec.mic });

rec.onlevel = (rms) => {
  const v = loudness(rms);
  levels.push(v);
  if (levels.length > 14) levels.shift();
  live.postMessage({ v, ...snapshot() });
  if (left() <= 0 && !limitSent) {
    limitSent = true;
    if (source === "ime") toBg({ type: "finish" });
    else toUI({ type: "limit" });
  }
};
rec.onended = () => (source === "ime" ? toBg({ type: "finish" }) : toUI({ type: "limit" }));

function tick() {
  // Пинг удерживает service worker живым и обновляет подсказку у курсора.
  if (source === "ime") toBg({ type: "tick", levels, ...snapshot() });
}

async function start(from) {
  if (source) return { ok: false, error: t("errBusy") };
  const s = await getSettings();
  if (!(await isDownloaded(s.model))) return { ok: false, error: t("errNotDownloaded") };
  withModel(() => prepare(s.model)); // грузим модель в память параллельно с записью
  maxSec = s.maxMinutes * 60;
  limitSent = false;
  levels = [];
  try {
    await rec.start(s.mic);
  } catch (e) {
    return { ok: false, error: micError(e) };
  }
  source = from;
  ticker = setInterval(tick, 250);
  return { ok: true };
}

async function takeAudio() {
  clearInterval(ticker);
  source = null;
  return rec.stop();
}

async function finish() {
  // Пока идёт распознавание, не даём service worker уснуть: ему ещё вставлять текст.
  const awake = setInterval(() => toBg({ type: "awake" }), 5000);
  try {
    return await finishNow();
  } finally {
    clearInterval(awake);
  }
}

async function finishNow() {
  const audio = await withMic(() => (source ? takeAudio() : null));
  if (!audio || audio.length < 4800) return { ok: true, text: "" }; // меньше 0,3 с — случайное нажатие
  const s = await getSettings();
  const seconds = audio.length / 16000;
  const peaks = makePeaks(audio);
  const silent = Math.max(...peaks) === 0;
  if (silent) return { ok: false, error: t("errSilent") };
  const keep = s.histKeep !== "none";
  const hist = (fn) => fn().catch((e) => console.warn("[govori] history:", e)); // история не должна мешать диктовке

  // Звук сохраняем до распознавания: если оно сломается, запись не пропадёт.
  let id = null;
  if (keep && s.histAudio) id = await hist(() => addItem({ audio, seconds, peaks }));
  try {
    const text = await transcribe(audio, s.model, s);
    const v = { model: s.model, text, at: Date.now() };
    if (id != null) await hist(() => addVersion(id, v));
    else if (keep && text) await hist(() => addItem({ seconds, peaks, versions: [v] }));
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  } finally {
    if (keep) await hist(() => prune(s));
  }
}

async function retranscribe({ id, model }) {
  const blob = await getAudio(id);
  if (!blob) return { ok: false, error: t("errNoAudio") };
  if (!(await isDownloaded(model))) return { ok: false, error: t("errNotDownloaded") };
  try {
    const text = await transcribe(await decodeWav(blob), model, await getSettings());
    await addVersion(id, { model, text, at: Date.now() });
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  } finally {
    warmup(); // вернуть в память основную модель
  }
}

function copy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.append(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  return { ok };
}

async function handle(msg) {
  switch (msg.type) {
    case "copy": return copy(msg.text);
    case "download": return download(msg.model);
    case "warmup": await warmup(); return { ok: true };
    case "status": {
      const downloaded = {};
      for (const id of Object.keys(MODELS)) downloaded[id] = await isDownloaded(id);
      return {
        status, downloaded, backend: await resolveBackend("auto"), usage: await storageUsage(),
        downloads: Object.fromEntries([...downloads].map(([id, d]) => [id, { got: d.got, total: d.total }])),
      };
    }
    case "deleteModel":
      return withModel(async () => {
        for (const b of ["webgpu", "wasm"]) await dropEngine(msg.model, b);
        await deleteModel(MODELS[msg.model]);
        if (status.model === msg.model) status = { state: "idle" };
        return { ok: true };
      });
    case "start": return withMic(() => start(msg.source));
    case "stop": return finish();
    case "cancel": await withMic(() => source && takeAudio()); return { ok: true };
    case "pause":
      if (source) rec.paused = !rec.paused;
      live.postMessage(snapshot());
      return { ok: true, paused: rec.paused };
    case "retranscribe": return retranscribe(msg);
  }
}

function micError(e) {
  if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) return t("errMicDenied");
  if (e && e.name === "NotFoundError") return t("errMicMissing");
  return t("errMic", { msg: e?.message || e });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return;
  handle(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true; // ответ асинхронный
});

warmup(); // чтобы первая диктовка была быстрой
