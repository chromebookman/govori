import { DEFAULTS, getSettings, toOffscreen } from "./common.js";
import { MODELS } from "./engine/models.js";
import { label, fromKeyboardEvent } from "./shortcut.js";

const $ = (id) => document.getElementById(id);
const mb = (b) => (b / 1e6).toFixed(0) + " МБ";

// ---------- модель ----------

for (const [id, m] of Object.entries(MODELS)) {
  const size = m.sizeMB.webgpu >= 1000 ? (m.sizeMB.webgpu / 1000).toFixed(1) + " ГБ" : m.sizeMB.webgpu + " МБ";
  $("model").append(new Option(`${m.title}${id === "gigaam-v4" ? " ★" : ""} · ${size}`, id));
}

const LANGS = [
  ["auto", "Автоматически"], ["ru", "Русский"], ["en", "English"], ["uk", "Українська"], ["be", "Беларуская"],
  ["kk", "Қазақша"], ["uz", "Oʻzbek"], ["ka", "ქართული"], ["hy", "Հայերեն"], ["az", "Azərbaycan"],
  ["tr", "Türkçe"], ["de", "Deutsch"], ["fr", "Français"], ["es", "Español"], ["it", "Italiano"],
  ["pt", "Português"], ["pl", "Polski"], ["nl", "Nederlands"], ["he", "עברית"], ["ar", "العربية"],
  ["zh", "中文"], ["ja", "日本語"], ["ko", "한국어"], ["hi", "हिन्दी"],
];
for (const [code, name] of LANGS) $("language").append(new Option(name, code));
$("credits").innerHTML =
  "Модели: " +
  Object.values(MODELS)
    .map((m) => `<a href="${m.homepage}" target="_blank" rel="noreferrer">${m.title.split(" — ")[0]}</a> (${m.license})`)
    .join(", ") +
  ". Движок: onnxruntime-web (MIT).";

async function refresh() {
  const s = await getSettings();
  const m = MODELS[s.model];
  $("modelInfo").textContent = `${m.langs}. ${m.note}`;
  $("langRow").hidden = m.type !== "whisper";

  const st = await toOffscreen({ type: "status" }).catch((e) => ({ error: String(e) }));
  if (st.error) return setEng("bad", st.error);

  if (st.downloaded) {
    $("dlText").textContent = `Скачана · все модели занимают ${mb(st.usage)}`;
    $("dlBtn").textContent = "Удалить эту модель";
  } else {
    $("dlText").textContent = `Не скачана · ~${m.sizeMB.webgpu} МБ, один раз`;
    $("dlBtn").textContent = "Скачать";
  }
  $("dlBtn").disabled = false;

  const ss = st.status;
  if (ss.state === "ready" && ss.model === s.model) setEng("ok", `${m.title.split(" — ")[0]} готова к работе`);
  else if (ss.state === "loading") setEng("busy", "загружаю модель…");
  else if (ss.state === "error") setEng("bad", ss.error);
  else if (st.downloaded) setEng("ok", "скачана, загрузится при первой диктовке");
  else setEng("bad", "модель не скачана — нажмите «Скачать» ниже");
}

function setEng(cls, text) {
  $("engDot").className = "dot " + cls;
  $("engText").textContent = text;
}

$("dlBtn").onclick = async () => {
  if ($("dlBtn").textContent.startsWith("Удалить")) {
    if (!confirm("Удалить эту модель с диска? Чтобы снова ей пользоваться, её придётся скачать заново.")) return;
    await toOffscreen({ type: "deleteModel" });
    return refresh();
  }
  $("dlBtn").disabled = true;
  $("dlBar").hidden = false;
  setEng("busy", "скачиваю…");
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
      $("dlText").textContent = `Скачиваю: ${mb(msg.got)}${msg.total ? " из " + mb(msg.total) : ""}`;
    } else {
      setEng("busy", "загружаю модель…");
    }
  }
  if (msg.type === "status") refresh();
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

function showError(text) {
  $("meta").replaceChildren(Object.assign(document.createElement("span"), { className: "err", textContent: text }));
}

let on = false;
$("rec").onclick = async () => {
  const btn = $("rec");
  if (!on) {
    const r = await toOffscreen({ type: "start" });
    if (!r.ok) {
      showError(r.error);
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
  const r = await toOffscreen({ type: "stop" });
  btn.disabled = false;
  btn.textContent = "🎙 Записать";
  if (!r.ok) return showError(r.error);
  $("out").textContent = r.text || "(тишина)";
  $("meta").textContent = "";
  refresh();
};

// ---------- сочетание клавиш ----------

let listening = false;
let pendingSingle = null;

function showTrigger(t) {
  $("trigLabel").textContent = label(t);
  $("keyName").textContent = label(t);
}

$("trigSet").onclick = () => {
  listening = !listening;
  pendingSingle = null;
  $("trigSet").classList.toggle("listening", listening);
  $("trigSet").textContent = listening ? "Нажмите сочетание…" : "Изменить";
  if (listening) $("trigSet").focus();
};

window.addEventListener(
  "keydown",
  async (ev) => {
    if (!listening) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.code === "Escape" && !pendingSingle) return $("trigSet").click(); // отмена
    const r = fromKeyboardEvent(ev);
    if (r.error) {
      $("trigLabel").textContent = r.error;
      return;
    }
    if (r.pending) {
      pendingSingle = r.single || null; // одиночный модификатор — примем, если отпустят без другой клавиши
      $("trigLabel").textContent = label({ code: "…", ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey });
      return;
    }
    await saveTrigger(r.trigger);
  },
  true
);

window.addEventListener(
  "keyup",
  async (ev) => {
    if (!listening || !pendingSingle) return;
    if (ev.code === pendingSingle.code) await saveTrigger(pendingSingle);
  },
  true
);

async function saveTrigger(t) {
  listening = false;
  pendingSingle = null;
  await chrome.storage.sync.set({ trigger: t });
  $("trigSet").classList.remove("listening");
  $("trigSet").textContent = "Изменить";
  showTrigger(t);
}

// ---------- прочие настройки ----------

async function loadSettings() {
  const s = await getSettings();
  for (const k of ["model", "language", "clean", "smartSpacing"]) {
    const el = $(k);
    if (el.type === "checkbox") el.checked = !!s[k];
    else el.value = s[k];
    el.onchange = save;
  }
  showTrigger(s.trigger || DEFAULTS.trigger);
}

async function save() {
  await chrome.storage.sync.set({
    model: $("model").value,
    language: $("language").value,
    clean: $("clean").value,
    smartSpacing: $("smartSpacing").checked,
  });
  refresh();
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
