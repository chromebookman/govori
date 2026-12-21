// Общие настройки и работа с необязательным Linux-сервером.

export const DEFAULTS = {
  engine: "browser",        // browser — модель прямо в расширении; server — Linux-сервер (необязательно)
  model: "gigaam-v4",       // см. engine/models.js
  backend: "auto",          // auto | webgpu | wasm
  clean: "rules",           // rules | off (llm — только с сервером)
  triggerCode: "AltRight",  // удержание = рация, короткое нажатие = старт/стоп
  smartSpacing: true,       // пробел и регистр по контексту курсора
  serverUrl: "",            // пусто = найти автоматически
};

export const SERVER_CANDIDATES = [
  "http://localhost:8765",
  "http://127.0.0.1:8765",
  "http://penguin.linux.test:8765",
];

export async function getSettings() {
  // В offscreen-документе chrome.storage недоступен — спрашиваем service worker.
  if (!chrome.storage) return sendRetry({ target: "bg", type: "getSettings" });
  const s = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...s };
}

async function ping(url, ms = 1500) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url + "/health", { signal: ctl.signal });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

let cachedUrl = null;

// Возвращает {url, info} рабочего сервера или null.
export async function findServer(force = false) {
  const { serverUrl } = await getSettings();
  const list = serverUrl ? [serverUrl.replace(/\/$/, "")] : [...SERVER_CANDIDATES];
  if (!force && cachedUrl && list.includes(cachedUrl)) list.unshift(cachedUrl);
  for (const url of list) {
    const info = await ping(url);
    if (info) {
      cachedUrl = url;
      return { url, info };
    }
  }
  cachedUrl = null;
  return null;
}

export async function transcribeServer(samples, clean) {
  const srv = await findServer();
  if (!srv) throw new Error("Linux-сервер не отвечает. Включите режим «в браузере» или запустите сервер.");
  const r = await fetch(`${srv.url}/transcribe?clean=${encodeURIComponent(clean)}`, {
    method: "POST",
    headers: { "Content-Type": "audio/pcm-f32" },
    body: samples.buffer.slice(samples.byteOffset, samples.byteOffset + samples.byteLength),
  });
  if (!r.ok) throw new Error(`Сервер ответил ${r.status}: ${await r.text()}`);
  return r.json();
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

