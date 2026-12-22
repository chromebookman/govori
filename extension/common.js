// Общие настройки и связь с offscreen-документом.
import { DEFAULT_TRIGGER } from "./shortcut.js";
import { setLang } from "./i18n.js";

export const DEFAULTS = {
  model: "gigaam-v4",        // см. engine/models.js
  language: "auto",          // для многоязычных моделей (Whisper): auto или код языка
  clean: "rules",            // rules | off
  trigger: DEFAULT_TRIGGER,  // сочетание клавиш
  smartSpacing: true,        // пробел и регистр по контексту курсора
  keyMode: "auto",           // auto (удержание или короткое нажатие) | hold (только пока зажато) | toggle (нажал — нажал)
  uiLang: "auto",            // язык интерфейса: auto (как в Chrome) | ru | en
  bubble: "cursor",          // где показывать запись: cursor (подсказка у курсора, всегда поверх окон) | window (окошко)
  mic: "",                   // deviceId микрофона, пусто — системный
  maxMinutes: 10,            // предел одной записи
  histKeep: "count",         // count | size | all | none
  histCount: 30,
  histMB: 1000,
  histAudio: true,           // хранить и звук, а не только текст
};

// Заодно включает выбранный язык интерфейса.
export async function getSettings() {
  const s = await readSettings();
  setLang(s?.uiLang);
  return s;
}

async function readSettings() {
  // В offscreen-документе chrome.storage недоступен — спрашиваем service worker.
  if (!chrome.storage) return sendRetry({ target: "bg", type: "getSettings" });
  const s = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...s };
}

// Сообщение в offscreen-документ (его создаёт service worker).
export async function toOffscreen(msg) {
  await chrome.runtime.sendMessage({ target: "bg", type: "ensureOffscreen" });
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
