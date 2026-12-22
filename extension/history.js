// История диктовок: тексты и исходный звук. Лежит в IndexedDB расширения, только на этом устройстве.
// (Не в chrome.storage.sync: иначе тексты уехали бы в аккаунт Google.)

const DB = "govori-history";
let dbp = null;

function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("items", { keyPath: "id", autoIncrement: true });
      r.result.createObjectStore("audio");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}

const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
async function tx(mode, fn) {
  const t = (await db()).transaction(["items", "audio"], mode);
  const finished = new Promise((res, rej) => { t.oncomplete = res; t.onabort = t.onerror = () => rej(t.error); });
  finished.catch(() => {});
  const out = await fn(t.objectStore("items"), t.objectStore("audio"));
  await finished;
  return out;
}

const live = new BroadcastChannel("govori-history");
const changed = () => live.postMessage("changed");
export const onHistoryChange = (fn) => (live.onmessage = fn);

const sizeOf = (it) => (it.audioBytes || 0) + it.versions.reduce((n, v) => n + v.text.length * 2, 0) + 400;

// Все записи, новые сверху.
export const listItems = async () => (await tx("readonly", (items) => done(items.getAll()))).reverse();
export const getItem = (id) => tx("readonly", (items) => done(items.get(id)));
export const getAudio = (id) => tx("readonly", (_i, audio) => done(audio.get(id)));

export async function addItem({ audio, seconds, peaks, versions = [] }) {
  const blob = audio ? encodeWav(audio) : null;
  const it = { at: Date.now(), seconds, peaks, versions, audioBytes: blob?.size || 0 };
  it.bytes = sizeOf(it);
  const id = await tx("readwrite", async (items, store) => {
    const id = await done(items.add(it));
    if (blob) store.put(blob, id);
    return id;
  });
  changed();
  return id;
}

// Добавляет расшифровку; прежняя от той же модели заменяется.
export async function addVersion(id, v) {
  await tx("readwrite", async (items) => {
    const it = await done(items.get(id));
    if (!it) return;
    it.versions = [v, ...it.versions.filter((x) => x.model !== v.model)];
    it.bytes = sizeOf(it);
    items.put(it);
  });
  changed();
}

export async function removeItems(ids) {
  if (!ids.length) return;
  await tx("readwrite", async (items, audio) => {
    for (const id of ids) { items.delete(id); audio.delete(id); }
  });
  changed();
}

// Какие записи не помещаются в заданный объём хранения (самую новую не трогаем).
// "none" значит «больше не сохранять»: старое удаляет только сам пользователь.
export function overflow(items, s) {
  if (s.histKeep === "count") return items.slice(Math.max(1, s.histCount)).map((i) => i.id);
  if (s.histKeep === "size") {
    let sum = 0;
    return items.filter((i, n) => (sum += i.bytes) > s.histMB * 1e6 && n > 0).map((i) => i.id);
  }
  return [];
}

export async function prune(s) {
  await removeItems(overflow(await listItems(), s));
}

// ---------- звук ----------

export function encodeWav(f32, rate = 16000) {
  const v = new DataView(new ArrayBuffer(44 + f32.length * 2));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + f32.length * 2, true); str(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, f32.length * 2, true);
  for (let i = 0; i < f32.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, f32[i])) * 32767, true);
  return new Blob([v.buffer], { type: "audio/wav" });
}

export async function decodeWav(blob) {
  const i16 = new Int16Array(await blob.arrayBuffer(), 44);
  const out = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) out[i] = i16[i] / 32768;
  return out;
}

// Громкость → высота столбика 0…1 (тихая речь тоже должна быть видна, а тишина — плоской).
export const loudness = (rms) => Math.min(1, Math.max(0, Math.sqrt(rms) * 2.1 - 0.09));

export function makePeaks(f32, n = 96) {
  const step = Math.max(1, Math.floor(f32.length / n));
  const out = [];
  for (let i = 0; i < n && i * step < f32.length; i++) {
    let s = 0, c = 0;
    for (let j = i * step; j < Math.min(f32.length, (i + 1) * step); j++, c++) s += f32[j] * f32[j];
    out.push(Math.round(loudness(Math.sqrt(s / (c || 1))) * 100) / 100);
  }
  return out;
}
