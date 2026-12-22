// Метод ввода Govori. Ловит клавишу-триггер, управляет записью и вставляет текст.
//
// Запись НЕ привязана к полю, где её начали: клик по меню у часов или по окошку записи
// отбирает у поля фокус, и это нормально. Текст вставляется в то поле, которое
// в фокусе, когда он готов; если такого нет — попадает в буфер обмена.

import { DEFAULTS, getSettings } from "./common.js";
import { matchesDown, isPartOf, DEFAULT_TRIGGER } from "./shortcut.js";
import { t } from "./i18n.js";

// chrome.input.ime есть только в ChromeOS; на других ОС работает только страница Govori.
const ime = chrome.input?.ime;
const TAP_MS = 350;

const st = {
  engineID: null,
  contextID: null,
  contextType: "",
  focusedAt: 0,
  blurredAt: 0,
  before: "",          // текст слева от курсора (для пробелов и регистра)
  recording: false,
  paused: false,
  busy: false,         // идёт распознавание
  mode: "hold",        // hold — остановить при отпускании | toggle — при следующем нажатии
  started: null,       // Promise<bool>: удалось ли включить микрофон
  pressAt: 0,
  lastDown: 0,
  triggerDown: false,  // сочетание сейчас зажато
  lostFocus: false,    // фокус уходил, пока клавиша была зажата (отпускание могли не увидеть)
};

// Журнал событий для «Скопировать диагностику»: только служебные отметки, без текста диктовок.
const diag = [];
function note(...a) {
  diag.push(`${new Date().toISOString().slice(11, 23)} ${a.join(" ")}`);
  if (diag.length > 120) diag.shift();
}

let settings = { ...DEFAULTS };
const loadSettings = () => getSettings().then((s) => { settings = s; updateMenu(); });

// Восстановление после перезапуска service worker.
const ready = Promise.all([
  loadSettings(),
  chrome.storage.session.get(["engineID", "contextID", "contextType", "recording", "bubbleId"]).then((s) => {
    st.engineID ??= s.engineID ?? null;
    st.contextID ??= s.contextID ?? null;
    st.contextType ||= s.contextType || "";
    bubble.id ??= s.bubbleId ?? null;
    if (s.recording && !st.started) {
      st.recording = true;
      st.mode = "toggle";
      st.started = Promise.resolve(true);
      bubble.view = { phase: "recording" };
    }
  }),
]);
const persist = () =>
  chrome.storage.session.set({
    engineID: st.engineID, contextID: st.contextID, contextType: st.contextType, recording: st.recording, bubbleId: bubble.id,
  });

// ---------- offscreen (микрофон) ----------

let creatingOffscreen = null;
function ensureOffscreen() {
  creatingOffscreen ??= createOffscreen().finally(() => (creatingOffscreen = null));
  return creatingOffscreen;
}

async function createOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (ctx.length) return;
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["USER_MEDIA", "CLIPBOARD"],
    justification: t("offscreenWhy"),
  });
}

async function toOffscreen(msg) {
  await ensureOffscreen();
  return sendRetry({ target: "offscreen", ...msg });
}

// Только что созданный документ может ещё не успеть подписаться на сообщения — повторяем.
async function sendRetry(msg) {
  for (let i = 0; ; i++) {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (e) {
      if (i >= 30 || !/Receiving end does not exist/i.test(String(e?.message || e))) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

// ---------- что видит пользователь во время записи ----------
//
// Два вида: «подсказка у курсора» (родное окно кандидатов ChromeOS, система рисует его поверх всех
// приложений) и «окошко» (bubble.html — живая волна и кнопки). Подсказке нужно поле в фокусе; если его
// нет, показываем окошко. Держать обычное окно поверх других расширениям нельзя, а открытое без фокуса
// прячется за развёрнутым приложением, поэтому на время записи окошко берёт фокус и отдаёт его при остановке.
// Текст в само поле до готового результата не пишем: при потере фокуса система вставила бы его насовсем.

const bubble = { id: null, creating: null, view: null, timer: null, cursorOn: false };
const BUBBLE = { width: 400, height: 190 };

async function show(view, hideAfter = 0) {
  clearTimeout(bubble.timer);
  bubble.view = view;
  if (hideAfter) bubble.timer = setTimeout(hide, hideAfter);
  const atCursor = settings.bubble === "cursor" || view.phase !== "recording"; // фокус ради сообщений не отбираем
  if (atCursor && st.contextID != null && bubble.id == null && !bubble.creating) {
    drawCursor(view);
    return;
  }
  clearCursor();
  await openWindow(view.phase !== "recognizing");
  chrome.runtime.sendMessage({ target: "bubble", view }).catch(() => {});
}

async function hide() {
  clearTimeout(bubble.timer);
  bubble.view = null;
  clearCursor();
  await bubble.creating;
  const id = bubble.id;
  bubble.id = null;
  persist();
  if (id != null) await chrome.windows.remove(id).catch(() => {});
}

async function openWindow(focused) {
  if (bubble.creating) return bubble.creating;
  if (bubble.id != null) {
    if (await chrome.windows.get(bubble.id).catch(() => null)) return;
    bubble.id = null;
  }
  bubble.creating = (async () => {
    const opts = { url: "bubble.html", type: "popup", focused, ...BUBBLE };
    let pos = {};
    try {
      // внизу по центру окна, с которым работает пользователь
      const w = await chrome.windows.getLastFocused();
      pos = { left: Math.round(w.left + (w.width - BUBBLE.width) / 2), top: Math.round(w.top + w.height - BUBBLE.height - 24) };
    } catch {}
    const w = await chrome.windows.create({ ...opts, ...pos }).catch(() => chrome.windows.create(opts)).catch(() => null);
    bubble.id = w?.id ?? null;
    note("окошко открыто", bubble.id, "фокус:", w?.focused, `${w?.width}x${w?.height}`);
    persist();
  })();
  await bubble.creating;
  bubble.creating = null;
}

// Если фокус у окошка, закрываем его, чтобы фокус вернулся в поле ввода.
async function releaseFocus() {
  await bubble.creating;
  if (bubble.id == null) return;
  const w = await chrome.windows.get(bubble.id).catch(() => null);
  note("фокус у окошка при остановке:", !!w?.focused);
  if (w?.focused) await hide();
}

chrome.windows.onRemoved.addListener((id) => {
  if (id !== bubble.id) return;
  bubble.id = null;
  persist();
  if (st.recording) stopRecording(true); // закрыли крестиком
});

const BLOCKS = "▁▂▃▄▅▆▇█";
const wave = (levels = []) => levels.map((v) => BLOCKS[Math.min(7, Math.floor(v * 8))]).join("").padStart(14, "▁");

function fmt(sec) {
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function drawCursor(view, tick) {
  if (!ime || !st.engineID || st.contextID == null) return;
  bubble.cursorOn = true;
  let head = "", rows = [];
  if (view.phase === "recording") {
    head = tick ? `${fmt(tick.seconds)}  ${wave(tick.levels)}${tick.silent ? "  " + t("micSilentShort") : ""}` : t("speak");
    rows = [t("bubbleDone"), st.paused ? t("bubbleResume") : t("bubblePause"), t("bubbleCancel")];
  } else {
    rows = [view.phase === "recognizing" ? t("recognizing") : view.text];
  }
  ime.setCandidateWindowProperties({
    engineID: st.engineID,
    properties: {
      visible: true, vertical: true, cursorVisible: false, pageSize: rows.length, windowPosition: "cursor",
      auxiliaryText: head, auxiliaryTextVisible: !!head,
    },
  }).catch(() => {});
  ime.setCandidates({ contextID: st.contextID, candidates: rows.map((candidate, i) => ({ candidate, id: i + 1 })) }).catch(() => {});
}

function clearCursor() {
  if (!bubble.cursorOn) return;
  bubble.cursorOn = false;
  if (st.engineID) ime?.setCandidateWindowProperties({ engineID: st.engineID, properties: { visible: false } }).catch(() => {});
}

ime?.onCandidateClicked.addListener((_engineID, id) => {
  if (!st.recording) return;
  if (id === 1) stopRecording();
  if (id === 2) togglePause();
  if (id === 3) stopRecording(true);
});

function fail(msg) {
  console.info("[govori]", msg); // не warn: иначе Chrome покажет это как «ошибку расширения»
  chrome.storage.session.set({ lastError: msg, lastErrorAt: Date.now() });
  return show({ phase: "error", text: msg }, 5000);
}

// ---------- запись ----------

async function startRecording(mode) {
  if (st.recording || st.busy) return;
  st.recording = true;
  st.paused = false;
  st.mode = mode;
  st.lostFocus = false;
  note("запись:", mode, "поле:", st.contextID, "режим:", settings.keyMode, settings.bubble);
  st.started = (async () => {
    await ready;
    persist();
    updateMenu();
    const mic = toOffscreen({ type: "start", source: "ime" }).catch((e) => ({ ok: false, error: String(e) }));
    // Из меню у часов поле получает фокус обратно не сразу — подождём, чтобы подсказка встала к курсору.
    if (settings.bubble === "cursor") await focusReturns(600);
    if (st.recording) await show({ phase: "recording" });
    const r = await mic;
    if (r?.ok) return true;
    st.recording = false;
    persist();
    updateMenu();
    await fail(r?.error || t("micFailed"));
    return false;
  })();
  return st.started;
}

async function stopRecording(cancel = false) {
  if (!st.recording) return;
  note(cancel ? "отмена" : "стоп", "поле:", st.contextID);
  st.recording = false;
  st.busy = true;
  persist();
  updateMenu();
  try {
    if (!(await st.started)) return;
    if (cancel) {
      await hide();
      await toOffscreen({ type: "cancel" }).catch(() => {});
      return;
    }
    await releaseFocus();
    if (bubble.id != null || bubble.cursorOn) await show({ phase: "recognizing" });
    // окошко пришлось закрыть, а распознавание долгое — покажем, что оно идёт
    const slow = setTimeout(() => bubble.view || show({ phase: "recognizing" }), 1200);
    const r = await toOffscreen({ type: "stop" }).catch((e) => ({ ok: false, error: String(e) }));
    clearTimeout(slow);
    note("распознано:", r?.ok, "символов:", r?.text?.length ?? 0, r?.error || "");
    if (!r?.ok) await fail(r?.error || t("asrFailed"));
    else if (r.text) await insert(r.text);
    else await hide();
  } finally {
    st.busy = false;
    updateMenu();
  }
}

async function togglePause() {
  if (!st.recording) return;
  const r = await toOffscreen({ type: "pause" }).catch(() => null);
  if (r?.ok) st.paused = r.paused;
  st.mode = "toggle"; // после паузы отпускание клавиши уже ничего не значит
}

// ---------- вставка ----------

let waiters = [];
function focusReturns(ms) {
  if (st.contextID != null) return Promise.resolve(true);
  return new Promise((res) => {
    waiters.push(res);
    setTimeout(() => res(false), ms);
  });
}

async function insert(raw) {
  clearCursor();
  await releaseFocus();
  if (st.engineID && (await focusReturns(2500)) && st.contextType !== "password") {
    // сразу после фокуса ChromeOS ещё не прислала текст вокруг курсора
    const fresh = 150 - (Date.now() - st.focusedAt);
    if (fresh > 0) await new Promise((r) => setTimeout(r, fresh));
    const contextID = st.contextID;
    if (contextID != null) {
      const ok = await ime.commitText({ contextID, text: adapt(raw, st.before) }).then((r) => r !== false, () => false);
      note("вставка в поле", contextID, ok);
      if (ok) return hide();
    }
  }
  const r = await toOffscreen({ type: "copy", text: raw }).catch(() => null);
  note("в буфер обмена:", r?.ok, "поле:", st.contextID, st.contextType);
  if (r?.ok) await show({ phase: "copied", text: t("copiedPaste") }, 4000);
  else await fail(t("errInsert"));
}

// Пробел перед вставкой и строчная буква, если продолжаем начатое предложение.
function adapt(text, before) {
  if (!text || !settings.smartSpacing) return text;
  const b = before || "";
  const prev = b.trimEnd();
  if (prev && /[\p{L}\p{N},;:—–-]$/u.test(prev) && /^\p{Lu}\p{Ll}/u.test(text) && !/^Я(\s|$|[,.!?])/.test(text)) {
    const first = text.split(/\s/, 1)[0];
    // имена не трогаем, если модель поставила их не в начале фразы — не отличить; поэтому
    // понижаем регистр только у частых слов
    if (COMMON.has(first.toLowerCase().replace(/[^\p{L}]/gu, ""))) text = text[0].toLowerCase() + text.slice(1);
  }
  if (b && !/\s$/.test(b) && !/^[,.!?;:…)]/.test(text)) text = " " + text;
  return text;
}

const COMMON = new Set(
  ("а и но да нет что как так это там тут он она они мы вы ты мне меня его её их " +
    "у в на с к по за из от до для про при о об потому поэтому если когда где куда " +
    "который которая которые просто вот ну потом ещё еще уже очень тоже также чтобы " +
    "или либо даже только все всё всех можно нужно надо").split(" ")
);

// ---------- события метода ввода ----------

ime?.onActivate.addListener((engineID) => {
  st.engineID = engineID;
  persist();
  updateMenu();
  chrome.storage.local.set({ imeSeen: true }); // для списка первых шагов на странице
  // offscreen-документ сам начнёт загружать модель в память
  ensureOffscreen().catch(() => {});
});

ime?.onDeactivated.addListener(() => {
  clearCursor();
  st.engineID = null;
  st.contextID = null;
  persist();
  if (st.recording) stopRecording(); // переключили раскладку: сказанное не выбрасываем, оно уйдёт в буфер обмена
});

ime?.onFocus.addListener((context) => {
  st.contextID = context.contextID;
  note("фокус", context.contextID, context.type);
  st.contextType = context.type || "";
  st.focusedAt = Date.now();
  st.before = "";
  persist();
  for (const w of waiters.splice(0)) w(true);
});

ime?.onBlur.addListener((contextID) => {
  if (st.contextID === contextID) st.contextID = null;
  st.blurredAt = Date.now();
  note("потеря фокуса", contextID);
  if (st.triggerDown) st.lostFocus = true;
  persist();
});

ime?.onSurroundingTextChanged.addListener((_engineID, info) => {
  st.before = info.text.slice(0, Math.min(info.focus, info.anchor));
});

ime?.onKeyEvent.addListener((engineID, e) => {
  st.engineID = engineID;
  const trig = settings.trigger?.code ? settings.trigger : DEFAULT_TRIGGER;

  if (e.type === "keydown") {
    const gap = Date.now() - st.lastDown;
    if (e.code === trig.code) st.lastDown = Date.now();
    if (e.code === trig.code && st.triggerDown) {
      if (!st.lostFocus || gap < 700) return true; // автоповтор
      st.mode = "toggle"; // отпускание пропустили, пока фокуса не было: это новое нажатие
    }
    if (matchesDown(e, trig)) {
      st.triggerDown = true;
      st.lostFocus = false;
      if (!st.recording) {
        st.pressAt = Date.now();
        startRecording(settings.keyMode === "toggle" ? "toggle" : "hold");
      } else if (st.mode === "toggle") {
        stopRecording();
      }
      return true;
    }
    if (st.recording && e.key === "Escape") {
      stopRecording(true);
      return true;
    }
    return false; // все остальные клавиши — как обычно
  }

  if (e.type === "keyup") {
    release(e.code, trig);
    return e.code === trig.code; // отпускание модификатора пропускаем в систему
  }
  return false;
});

// Отпустили любую клавишу сочетания (например, сначала Alt, потом V).
function release(code, trig = settings.trigger?.code ? settings.trigger : DEFAULT_TRIGGER) {
  if (!st.triggerDown || !isPartOf(code, trig)) return;
  st.triggerDown = false;
  note("клавиша отпущена через", Date.now() - st.pressAt, "мс");
  if (!st.recording || st.mode !== "hold") return;
  if (Date.now() - st.pressAt >= TAP_MS) stopRecording();
  else if (settings.keyMode === "hold") stopRecording(true); // случайное касание
  else st.mode = "toggle";
}

// Меню метода ввода (у часов, значок раскладки).
function updateMenu() {
  if (!st.engineID || !ime) return;
  ime
    .setMenuItems({
      engineID: st.engineID,
      items: [
        { id: "toggle", label: st.recording ? t("menuStop") : st.busy ? t("menuBusy") : t("menuStart") },
        ...(st.recording ? [{ id: "cancel", label: t("menuCancel") }] : []),
        { id: "history", label: t("menuHistory") },
        { id: "options", label: t("menuSettings") },
      ],
    })
    .catch(() => {});
}

ime?.onMenuItemActivated.addListener((_engineID, name) => {
  if (name === "options") openPage("settings");
  if (name === "history") openPage("history");
  if (name === "cancel") stopRecording(true);
  if (name === "toggle") st.recording ? stopRecording() : startRecording("toggle");
});

// ---------- прочее ----------

const openPage = (tab = "") => chrome.tabs.create({ url: "options.html" + (tab && "#" + tab) });

chrome.action.onClicked.addListener(() => openPage());

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === "install") openPage();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "bg") return;
  switch (msg.type) {
    case "tick":
      if (st.recording && bubble.cursorOn) {
        if (st.contextID != null) drawCursor({ phase: "recording" }, msg);
        else if (Date.now() - st.blurredAt > 1500) show({ phase: "recording" }); // поле закрыли — нужны кнопки
      }
      return;
    case "keyup": release(msg.code); return;
    case "keydown": // сочетание нажали ещё раз, пока фокус у окошка
      if (st.recording && matchesDown(msg, settings.trigger?.code ? settings.trigger : DEFAULT_TRIGGER)) {
        st.triggerDown = false;
        stopRecording();
      }
      return;
    case "diag":
      sendResponse([`Govori ${chrome.runtime.getManifest().version}`, navigator.userAgent,
        `языки: ${chrome.i18n.getUILanguage()} ${navigator.language} [${navigator.languages}], выбран: ${settings.uiLang}, показ: ${settings.bubble}`, ...diag].join("\n"));
      return;
    case "finish": stopRecording(); return;
    case "cancel": stopRecording(true); return;
    case "pause": togglePause(); return;
    case "bubbleView":
      ready.then(() => sendResponse(bubble.view));
      return true;
    case "getSettings":
      getSettings().then(sendResponse);
      return true;
    case "ensureOffscreen":
      ensureOffscreen().then(
        () => sendResponse({ ok: true }),
        (e) => sendResponse({ ok: false, error: String(e) })
      );
      return true;
  }
});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== "sync") return;
  loadSettings();
  if (ch.model) toOffscreen({ type: "warmup" }).catch(() => {}); // только если уже скачана
});
