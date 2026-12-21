// Метод ввода «Диктовка». Ловит клавишу-триггер, управляет записью и вставляет текст.
//
// Управление (по умолчанию Alt + V, меняется в настройках):
//   • удерживать — говорить, отпустить — текст вставится (как рация);
//   • коротко нажать — запись до следующего нажатия (руки свободны);
//   • Esc во время записи — отмена.

import { DEFAULTS, getSettings } from "./common.js";
import { matchesDown, isPartOf, DEFAULT_TRIGGER } from "./shortcut.js";

// chrome.input.ime есть только в ChromeOS; на других ОС работает только страница настроек.
const ime = chrome.input?.ime;
const TAP_MS = 350;

const st = {
  engineID: null,
  contextID: null,
  before: "",          // текст слева от курсора (для пробелов и регистра)
  recording: false,
  busy: false,         // идёт распознавание
  mode: "hold",        // hold | toggle
  pressAt: 0,
  triggerDown: false,  // сочетание сейчас зажато
  recContext: null,    // поле, где начали запись
  recBefore: "",
};

let settings = { ...DEFAULTS };
getSettings().then((s) => (settings = s));
chrome.storage.onChanged.addListener(() => getSettings().then((s) => (settings = s)));

// Восстановление после перезапуска service worker.
chrome.storage.session.get(["engineID", "contextID"]).then((s) => {
  st.engineID ??= s.engineID ?? null;
  st.contextID ??= s.contextID ?? null;
});
const persist = () => chrome.storage.session.set({ engineID: st.engineID, contextID: st.contextID });

// ---------- offscreen (микрофон) ----------

async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (ctx.length) return;
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["USER_MEDIA", "CLIPBOARD"],
    justification: "Запись голоса для диктовки и копирование текста, если поле ввода потеряло фокус.",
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


// ---------- индикатор в поле ввода ----------

function showComposition(text) {
  const contextID = st.recContext ?? st.contextID;
  if (contextID == null) return;
  ime?.setComposition({ contextID, text, cursor: text.length }).catch(() => {});
}

function clearComposition(contextID = st.recContext ?? st.contextID) {
  if (contextID == null) return;
  ime?.clearComposition({ contextID }).catch(() => {});
}

function bars(level) {
  const n = Math.min(5, Math.round(Math.sqrt(level) * 8));
  return "▮".repeat(n) + "▯".repeat(5 - n);
}

function fmt(sec) {
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function flashError(msg) {
  console.warn("[диктовка]", msg);
  chrome.storage.session.set({ lastError: msg, lastErrorAt: Date.now() });
  showComposition("⚠ " + msg.slice(0, 80));
  const ctx = st.recContext ?? st.contextID;
  setTimeout(() => clearComposition(ctx), 3500);
}

// ---------- запись ----------

async function startRecording(mode) {
  if (st.recording || st.busy) return;
  st.recording = true;
  st.mode = mode;
  st.recContext = st.contextID;
  st.recBefore = st.before;
  showComposition("🎙 говорите…");
  updateMenu();
  const r = await toOffscreen({ type: "start" }).catch((e) => ({ ok: false, error: String(e) }));
  if (!r?.ok) {
    st.recording = false;
    updateMenu();
    flashError(r?.error || "не удалось включить микрофон");
  }
}

async function stopRecording(cancel = false) {
  if (!st.recording) return;
  st.recording = false;
  st.busy = !cancel;
  updateMenu();
  if (cancel) {
    clearComposition();
    await toOffscreen({ type: "cancel" }).catch(() => {});
    st.recContext = null;
    return;
  }
  showComposition("⏳ распознаю…");
  const r = await toOffscreen({ type: "stop" }).catch((e) => ({ ok: false, error: String(e) }));
  st.busy = false;
  updateMenu();
  const contextID = st.recContext;
  st.recContext = null;
  if (!r?.ok) {
    st.recContext = contextID;
    flashError(r?.error || "ошибка распознавания");
    st.recContext = null;
    return;
  }
  const text = adapt(r.text || "", st.recBefore);
  chrome.storage.session.set({ last: { ...r, text } });
  if (!text) {
    clearComposition(contextID);
    return;
  }
  if (contextID != null && contextID === st.contextID) {
    ime.commitText({ contextID, text }).catch(() => copyFallback(text));
  } else {
    // Пока распознавали, фокус ушёл из поля — кладём текст в буфер обмена.
    clearComposition(contextID);
    copyFallback(text);
  }
}

function copyFallback(text) {
  toOffscreen({ type: "copy", text }).catch(() => {});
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

if (ime) ime.onActivate.addListener((engineID) => {
  st.engineID = engineID;
  persist();
  updateMenu();
  // offscreen-документ сам начнёт загружать модель в память
  ensureOffscreen().catch(() => {});
});

ime?.onDeactivated.addListener(() => {
  if (st.recording) stopRecording(true);
  st.engineID = null;
  persist();
});

ime?.onFocus.addListener((context) => {
  st.contextID = context.contextID;
  st.before = "";
  persist();
});

ime?.onBlur.addListener((contextID) => {
  if (st.contextID === contextID) st.contextID = null;
  persist();
});

ime?.onSurroundingTextChanged.addListener((_engineID, info) => {
  if (st.recording || st.busy) return; // там сейчас наш индикатор
  st.before = info.text.slice(0, Math.min(info.focus, info.anchor));
});

ime?.onReset.addListener(() => {
  if (st.recording) stopRecording(true);
});

ime?.onKeyEvent.addListener((engineID, e) => {
  st.engineID = engineID;
  const trig = settings.trigger?.code ? settings.trigger : DEFAULT_TRIGGER;

  if (e.type === "keydown") {
    if (e.code === trig.code && st.triggerDown) return true; // автоповтор
    if (matchesDown(e, trig)) {
      st.triggerDown = true;
      if (!st.recording) {
        st.pressAt = Date.now();
        startRecording("hold");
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

  if (e.type === "keyup" && st.triggerDown && isPartOf(e.code, trig)) {
    // отпустили любую клавишу сочетания (например, сначала Alt, потом V)
    st.triggerDown = false;
    if (st.recording && st.mode === "hold") {
      if (Date.now() - st.pressAt < TAP_MS) st.mode = "toggle";
      else stopRecording();
    }
    return e.code === trig.code; // отпускание модификатора пропускаем в систему
  }
  if (e.type === "keyup" && e.code === trig.code) return true;
  return false;
});

// Меню метода ввода (в системном трее, значок раскладки).
function updateMenu() {
  if (!st.engineID || !ime) return;
  ime
    .setMenuItems({
      engineID: st.engineID,
      items: [
        { id: "toggle", label: st.recording ? "■ Остановить диктовку" : st.busy ? "⏳ Распознаю…" : "🎙 Начать диктовку" },
        { id: "options", label: "Настройки диктовки…" },
      ],
    })
    .catch(() => {});
}

ime?.onMenuItemActivated.addListener((_engineID, name) => {
  if (name === "options") chrome.runtime.openOptionsPage();
  if (name === "toggle") st.recording ? stopRecording() : startRecording("toggle");
});

// ---------- прочее ----------

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === "install") chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "bg") return;
  if (msg.type === "tick" && st.recording) {
    showComposition(`🎙 ${fmt(msg.seconds)} ${bars(msg.level)}`);
  }
  if (msg.type === "getSettings") {
    getSettings().then(sendResponse);
    return true;
  }
  if (msg.type === "ensureOffscreen") {
    ensureOffscreen().then(
      () => sendResponse({ ok: true }),
      (e) => sendResponse({ ok: false, error: String(e) })
    );
    return true;
  }
});

// Если настройки движка поменялись — подготовить новую модель.
chrome.storage.onChanged.addListener((ch) => {
  if (ch.model) toOffscreen({ type: "warmup" }).catch(() => {}); // только если уже скачана
});
