import { DEFAULTS, getSettings, findServer, toOffscreen } from "./common.js";
import { MODELS } from "./engine/models.js";

const $ = (id) => document.getElementById(id);
const mb = (b) => (b / 1e6).toFixed(0) + " МБ";

// ---------- модель ----------

for (const [id, m] of Object.entries(MODELS)) $("model").append(new Option(m.title, id));
$("credits").innerHTML =
  "Модели: " +
  Object.values(MODELS)
    .map((m) => `<a href="${m.homepage}" target="_blank" rel="noreferrer">${m.title.split(" — ")[0]}</a> (${m.license})`)
    .join(", ") +
  ". Движок: onnxruntime-web (MIT).";

let st = null;
async function refresh() {
  const s = await getSettings();
  const m = MODELS[s.model];
  $("modelInfo").textContent = `${m.langs}. ${m.note}`;

  if (s.engine === "server") {
    const srv = await findServer(true);
    setEng(srv ? "ok" : "bad", srv ? `Linux-сервер ${srv.url} · ${srv.info.model}` : "Linux-сервер не отвечает");
    $("dlBtn").hidden = true;
    return;
  }
  $("dlBtn").hidden = false;
  st = await toOffscreen({ type: "status" }).catch((e) => ({ error: String(e) }));
  if (st.error) return setEng("bad", st.error);

  const be = st.backend;
  const gpu = st.gpu.ok ? `${st.gpu.name}${st.gpu.f16 ? "" : " (нет fp16 — будет WASM)"}` : "недоступен";
  $("backendInfo").textContent = `WebGPU: ${gpu}. Сейчас выбран: ${be === "webgpu" ? "WebGPU" : "WASM"}${
    be === "wasm" && !st.isolated ? " (1 поток!)" : ""
  }.`;

  const d = st.models[s.model];
  const size = m.sizeMB[be === "webgpu" ? "webgpu" : "wasm"];
  if (!d.complete) {
    $("dlText").textContent = `Не скачана · ~${size} МБ (один раз). Всего занято: ${mb(st.usage)}`;
    $("dlBtn").textContent = "Скачать";
    $("dlBtn").disabled = false;
  } else {
    $("dlText").textContent = `Скачана · занято на диске ${mb(st.usage)}`;
    $("dlBtn").textContent = "Удалить все модели";
    $("dlBtn").disabled = false;
  }

  const ss = st.status;
  if (ss.state === "ready" && ss.model === s.model) setEng("ok", `${m.title} · ${ss.backend === "webgpu" ? "WebGPU" : "WASM"} · загружена за ${(ss.loadMs / 1000).toFixed(1)} с`);
  else if (ss.state === "loading") setEng("busy", "загружаю…");
  else if (ss.state === "error") setEng("bad", ss.error);
  else setEng(d.complete ? "" : "bad", d.complete ? "скачана, загрузится при первой диктовке" : "модель не скачана — нажмите «Скачать» ниже");
}

function setEng(cls, text) {
  $("engDot").className = "dot " + cls;
  $("engText").textContent = text;
}

$("dlBtn").onclick = async () => {
  if ($("dlBtn").textContent.startsWith("Удалить")) {
    if (!confirm("Удалить скачанные модели? Их придётся скачать заново.")) return;
    await toOffscreen({ type: "deleteModels" });
    return refresh();
  }
  $("dlBtn").disabled = true;
  $("dlBar").hidden = false;
  setEng("busy", "скачиваю и загружаю…");
  const r = await toOffscreen({ type: "prepare" });
  $("dlBar").hidden = true;
  if (!r.ok) setEng("bad", r.error || "ошибка");
  refresh();
};

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "ui") return;
  if (msg.type === "progress") {
    if (msg.stage === "download") {
      $("dlBar").hidden = false;
      $("dlBar").value = msg.total ? msg.got / msg.total : 0;
      $("dlText").textContent = `Скачиваю ${msg.file}: ${mb(msg.got)}${msg.total ? " из " + mb(msg.total) : ""}`;
    } else {
      setEng("busy", `загружаю: ${msg.stage}…`);
    }
  }
  if (msg.type === "status") refresh();
  if (msg.type === "bench") $("bench").textContent = msg.note;
});

// ---------- микрофон ----------

async function checkMic() {
  let state = "prompt";
  try {
    state = (await navigator.permissions.query({ name: "microphone" })).state;
  } catch {}
  const ok = state === "granted";
  $("micDot").className = "dot " + (ok ? "ok" : state === "denied" ? "bad" : "");
  $("micText").textContent = ok
    ? "разрешён"
    : state === "denied"
      ? "запрещён. Нажмите на значок микрофона в адресной строке этой страницы и разрешите."
      : "ещё не разрешён — нажмите кнопку справа";
  $("micGrant").hidden = ok;
}

$("micGrant").onclick = async () => {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch (e) {
    console.warn(e);
  }
  checkMic();
};

// ---------- пробная запись (через тот же offscreen-документ, что и диктовка) ----------

let on = false;
$("rec").onclick = async () => {
  const btn = $("rec");
  if (!on) {
    const r = await toOffscreen({ type: "start" });
    if (!r.ok) {
      $("meta").innerHTML = "";
      $("meta").append(Object.assign(document.createElement("span"), { className: "err", textContent: r.error }));
      checkMic();
      return;
    }
    on = true;
    btn.classList.add("on");
    btn.textContent = "■ Стоп";
    $("out").textContent = "";
    $("meta").textContent = "говорите…";
    return;
  }
  on = false;
  btn.classList.remove("on");
  btn.textContent = "⏳ распознаю…";
  btn.disabled = true;
  const t0 = performance.now();
  const r = await toOffscreen({ type: "stop" });
  const total = Math.round(performance.now() - t0);
  btn.disabled = false;
  btn.textContent = "🎙 Записать";
  if (!r.ok) {
    $("meta").innerHTML = "";
    $("meta").append(Object.assign(document.createElement("span"), { className: "err", textContent: r.error }));
    return;
  }
  $("out").textContent = r.text || "(тишина)";
  const where = r.engine === "server" ? "Linux-сервер" : r.backend === "webgpu" ? "WebGPU" : "WASM";
  $("meta").textContent = `${r.duration} с речи → распознано за ${r.asr_ms} мс (${where}) · всего ${total} мс`;
  $("benchBtn").disabled = false;
  refresh();
};

$("benchBtn").onclick = async () => {
  $("benchBtn").disabled = true;
  $("bench").textContent = "сравниваю… (каждый вариант прогоняется 3 раза, берётся лучший)";
  const r = await toOffscreen({ type: "bench" });
  $("benchBtn").disabled = false;
  if (!r.ok) return ($("bench").textContent = r.error);
  const ok = r.rows.filter((x) => x.ms != null);
  const best = Math.min(...ok.map((x) => x.ms));
  const tbl = document.createElement("table");
  tbl.innerHTML = "<tr><th>Где</th><th>Время</th><th>Быстрее речи</th><th>Загрузка модели</th></tr>";
  for (const x of r.rows) {
    const tr = tbl.insertRow();
    tr.insertCell().textContent = x.name;
    if (x.error) {
      const td = tr.insertCell();
      td.colSpan = 3;
      td.className = "err";
      td.textContent = x.error;
      continue;
    }
    const t = tr.insertCell();
    t.className = "num" + (x.ms === best ? " best" : "");
    t.textContent = `${Math.round(x.ms)} мс`;
    tr.insertCell().textContent = `×${(r.seconds / (x.ms / 1000)).toFixed(0)}`;
    tr.insertCell().textContent = x.loadMs ? `${(x.loadMs / 1000).toFixed(1)} с` : "—";
  }
  $("bench").innerHTML = `<div class="meta">Запись ${r.seconds.toFixed(1)} с</div>`;
  $("bench").append(tbl);
  refresh();
};

// ---------- настройки ----------

const KEYS = Object.keys(DEFAULTS);
async function loadSettings() {
  const s = await getSettings();
  for (const k of KEYS) {
    const el = $(k);
    if (!el) continue;
    if (el.type === "checkbox") el.checked = !!s[k];
    else el.value = s[k];
    el.onchange = save;
  }
  updateKeyName();
}
async function save() {
  const s = {};
  for (const k of KEYS) {
    const el = $(k);
    if (el) s[k] = el.type === "checkbox" ? el.checked : el.value.trim();
  }
  await chrome.storage.sync.set(s);
  updateKeyName();
  refresh();
}
function updateKeyName() {
  const sel = $("triggerCode");
  $("keyName").textContent = sel.options[sel.selectedIndex].text.toLowerCase();
}

async function showLastError() {
  const { lastError, lastErrorAt } = await chrome.storage.session.get(["lastError", "lastErrorAt"]);
  if (lastError && Date.now() - lastErrorAt < 30 * 60 * 1000) {
    $("errRow").hidden = false;
    $("errText").textContent = lastError;
  }
}

loadSettings().then(refresh);
checkMic();
showLastError();
