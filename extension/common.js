// Общие настройки и поиск сервера (используется в offscreen и options).

export const DEFAULTS = {
  serverUrl: "",            // пусто = найти автоматически
  clean: "rules",           // rules | llm | off
  triggerCode: "AltRight",  // клавиша: удержание = рация, короткое нажатие = старт/стоп
  smartSpacing: true,       // пробел и регистр по контексту курсора
};

export const SERVER_CANDIDATES = [
  "http://localhost:8765",
  "http://127.0.0.1:8765",
  "http://penguin.linux.test:8765",
];

export async function getSettings() {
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

export async function transcribe(samples, clean) {
  let srv = await findServer();
  if (!srv) throw new Error("Сервер распознавания не отвечает. Запущен ли Linux и сервис dictation?");
  const r = await fetch(`${srv.url}/transcribe?clean=${encodeURIComponent(clean)}`, {
    method: "POST",
    headers: { "Content-Type": "audio/pcm-f32" },
    body: samples.buffer.slice(samples.byteOffset, samples.byteOffset + samples.byteLength),
  });
  if (!r.ok) throw new Error(`Сервер ответил ${r.status}: ${await r.text()}`);
  return r.json();
}
