// Скачивание файлов моделей с HuggingFace и хранение в Cache Storage расширения.
import { fileUrl, remoteFiles } from "./models.js";
import { t } from "../i18n.js";

const CACHE = "asr-models-v1";

export async function loadFile(spec, name, { local } = {}, onProgress) {
  if (local) return new Uint8Array(await (await fetch(chrome.runtime.getURL(name))).arrayBuffer());
  const url = fileUrl(spec, name);
  const cache = await caches.open(CACHE);
  let resp = await cache.match(url);
  if (!resp) {
    await download(url, cache, (got, total) => onProgress?.(name, got, total));
    resp = await cache.match(url);
  }
  return new Uint8Array(await resp.arrayBuffer());
}

async function download(url, cache, onProgress) {
  const parts = [];
  let got = 0, total = 0, lastReport = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      // при обрыве продолжаем с того же места (HTTP Range)
      const r = await fetch(url, { mode: "cors", credentials: "omit", headers: got ? { Range: `bytes=${got}-` } : {} });
      if (got && r.status !== 206) throw new Error(t("errNoResume"));
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { fatal: r.status === 404 || r.status === 403 });
      if (!total) total = Number(r.headers.get("content-length")) || 0;
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        if (got - lastReport > 2e6) {
          lastReport = got;
          onProgress(got, total);
        }
      }
      if (total && got < total) throw new Error(t("errConnLost"));
      break;
    } catch (e) {
      if (e.fatal || attempt >= 6) throw new Error(t("errDownload", { file: url.split("/").pop(), msg: e.message }));
      await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
    }
  }
  onProgress(got, total);
  await cache.put(url, new Response(new Blob(parts), { headers: { "content-length": String(got) } }));
}

// Какие файлы модели уже скачаны для бэкенда.
export async function downloadState(spec, backend) {
  const cache = await caches.open(CACHE);
  const files = remoteFiles(spec, backend);
  const have = await Promise.all(files.map((f) => cache.match(fileUrl(spec, f)).then(Boolean)));
  return { files, have, complete: have.every(Boolean) };
}

// Удаляет файлы одной модели (для обоих бэкендов).
export async function deleteModel(spec) {
  const cache = await caches.open(CACHE);
  const prefix = `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/`;
  for (const req of await cache.keys()) if (req.url.startsWith(prefix)) await cache.delete(req);
}

export async function storageUsage() {
  const e = await navigator.storage.estimate();
  return e.usage || 0;
}
