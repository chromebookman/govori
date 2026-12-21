// Невидимый документ: здесь живёт микрофон (service worker не умеет getUserMedia).
import { Recorder } from "./recorder.js";
import { getSettings, transcribe } from "./common.js";

const rec = new Recorder();
let recording = false;
let ticker = null;

function tick() {
  // Пинг будит/удерживает service worker и обновляет индикатор в поле ввода.
  chrome.runtime.sendMessage({ target: "bg", type: "tick", seconds: rec.seconds, level: rec.level }).catch(() => {});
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
    case "start": {
      if (recording) return { ok: true };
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
        const { clean } = await getSettings();
        const res = await transcribe(audio, clean);
        return { ok: true, ...res };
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
  handle(msg).then(sendResponse);
  return true; // ответ асинхронный
});
