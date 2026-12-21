import { DEFAULTS, getSettings, findServer, transcribe } from "./common.js";
import { Recorder } from "./recorder.js";

const $ = (id) => document.getElementById(id);

async function checkServer() {
  $("srvDot").className = "dot";
  $("srvText").textContent = "проверяю…";
  const srv = await findServer(true);
  if (srv) {
    const { info, url } = srv;
    $("srvDot").className = "dot ok";
    $("srvText").textContent = `${url} · ${info.model} (${info.quant}) · LLM: ${info.llm ? "есть" : "не запущена"}`;
  } else {
    $("srvDot").className = "dot bad";
    $("srvText").textContent =
      "не отвечает. Откройте приложение «Терминал» (чтобы запустился Linux) и подождите ~20 секунд, пока загрузится модель.";
  }
}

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
      ? "запрещён. Нажмите на значок замка/микрофона в адресной строке этой страницы и разрешите."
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
$("srvRetry").onclick = checkServer;

// --- проверка записи ---
const rec = new Recorder();
let on = false;
$("rec").onclick = async () => {
  const btn = $("rec");
  if (!on) {
    try {
      await rec.start();
    } catch (e) {
      $("meta").innerHTML = `<span class="err">Микрофон: ${e.message}</span>`;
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
  const audio = await rec.stop();
  const { clean } = await getSettings();
  const t0 = performance.now();
  try {
    const r = await transcribe(audio, clean);
    const total = performance.now() - t0;
    $("out").textContent = r.text || "(тишина)";
    $("meta").textContent =
      `${r.duration} с речи · распознавание ${r.asr_ms} мс · чистка (${r.clean}) ${r.clean_ms} мс · всего с сетью ${Math.round(total)} мс`;
    if (r.raw && r.raw !== r.text) $("meta").title = "До чистки: " + r.raw;
  } catch (e) {
    $("meta").innerHTML = `<span class="err">${e.message}</span>`;
  }
  btn.disabled = false;
  btn.textContent = "🎙 Записать";
};

// --- настройки ---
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
  if (this?.id === "serverUrl") checkServer();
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

loadSettings();
checkServer();
checkMic();
showLastError();
