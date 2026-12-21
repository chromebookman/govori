import { DEFAULTS, getSettings, toOffscreen } from "./common.js";
import { MODELS } from "./engine/models.js";
import { label, fromKeyboardEvent } from "./shortcut.js";
import { LANG, t, tr, size } from "./i18n.js";

const $ = (id) => document.getElementById(id);
const mb = (b) => size(b / 1e6);
const shortName = (m) => tr(m.title).split(" — ")[0];

document.documentElement.lang = LANG;
document.title = t("pageTitle");
for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
for (const el of document.querySelectorAll("[data-i18n-html]")) el.innerHTML = t(el.dataset.i18nHtml);

// ---------- модель ----------

for (const [id, m] of Object.entries(MODELS)) {
  $("model").append(new Option(`${tr(m.title)}${id === "gigaam-v4" ? " ★" : ""} · ${size(m.sizeMB.webgpu)}`, id));
}

const LANGS = [
  ["auto", t("langAuto")], ["ru", "Русский"], ["en", "English"], ["uk", "Українська"], ["be", "Беларуская"],
  ["kk", "Қазақша"], ["uz", "Oʻzbek"], ["ka", "ქართული"], ["hy", "Հայերեն"], ["az", "Azərbaycan"],
  ["tr", "Türkçe"], ["de", "Deutsch"], ["fr", "Français"], ["es", "Español"], ["it", "Italiano"],
  ["pt", "Português"], ["pl", "Polski"], ["nl", "Nederlands"], ["he", "עברית"], ["ar", "العربية"],
  ["zh", "中文"], ["ja", "日本語"], ["ko", "한국어"], ["hi", "हिन्दी"],
];
for (const [code, name] of LANGS) $("language").append(new Option(name, code));
$("credits").innerHTML =
  t("credits", {
    list: Object.values(MODELS)
      .map((m) => `<a href="${m.homepage}" target="_blank" rel="noreferrer">${shortName(m)}</a> (${m.license})`)
      .join(", "),
  }) +
  ` · <a href="https://github.com/chromebookman/govori#support" target="_blank" rel="noreferrer">${t("support")}</a>`;

async function refresh() {
  const s = await getSettings();
  const m = MODELS[s.model];
  $("modelInfo").textContent = `${tr(m.langs)}. ${tr(m.note)}`;
  $("langRow").hidden = m.type !== "whisper";

  const st = await toOffscreen({ type: "status" }).catch((e) => ({ error: String(e) }));
  if (st.error) return setEng("bad", st.error);

  if (st.downloaded) {
    $("dlText").textContent = t("dlDone", { size: mb(st.usage) });
    $("dlBtn").textContent = t("delBtn");
    $("dlBtn").dataset.mode = "delete";
  } else {
    $("dlText").textContent = t("dlNeeded", { size: size(m.sizeMB.webgpu) });
    $("dlBtn").textContent = t("dlBtn");
    $("dlBtn").dataset.mode = "download";
  }
  $("dlBtn").disabled = false;

  const ss = st.status;
  if (ss.state === "ready" && ss.model === s.model) setEng("ok", t("statusReady", { model: shortName(m) }));
  else if (ss.state === "loading") setEng("busy", t("statusLoading"));
  else if (ss.state === "error") setEng("bad", ss.error);
  else if (st.downloaded) setEng("ok", t("statusDownloaded"));
  else setEng("bad", t("statusNotDownloaded"));
}

function setEng(cls, text) {
  $("engDot").className = "dot " + cls;
  $("engText").textContent = text;
}

$("dlBtn").onclick = async () => {
  if ($("dlBtn").dataset.mode === "delete") {
    if (!confirm(t("delConfirm"))) return;
    await toOffscreen({ type: "deleteModel" });
    return refresh();
  }
  $("dlBtn").disabled = true;
  $("dlBar").hidden = false;
  setEng("busy", t("downloading"));
  const r = await toOffscreen({ type: "prepare" });
  $("dlBar").hidden = true;
  if (!r.ok) setEng("bad", r.error || "error");
  refresh();
};

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "ui") return;
  if (msg.type === "progress") {
    if (msg.stage === "download") {
      $("dlBar").hidden = false;
      $("dlBar").value = msg.total ? msg.got / msg.total : 0;
      $("dlText").textContent = t("dlProgress", { got: mb(msg.got), ofTotal: msg.total ? t("dlOf", { total: mb(msg.total) }) : "" });
    } else {
      setEng("busy", t("statusLoading"));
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
    ? t("micOk")
    : state === "denied"
      ? t("micDenied")
      : t("micPrompt");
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
    btn.textContent = t("recStop");
    $("out").textContent = "";
    $("meta").textContent = t("speakNow");
    return;
  }
  on = false;
  btn.classList.remove("on");
  btn.textContent = t("recBusy");
  btn.disabled = true;
  const r = await toOffscreen({ type: "stop" });
  btn.disabled = false;
  btn.textContent = t("rec");
  if (!r.ok) return showError(r.error);
  $("out").textContent = r.text || t("silence");
  $("meta").textContent = "";
  refresh();
};

// ---------- сочетание клавиш ----------

let listening = false;
let pendingSingle = null;

function showTrigger(trig) {
  $("trigLabel").textContent = label(trig);
  $("keyName").textContent = label(trig);
}

$("trigSet").onclick = () => {
  listening = !listening;
  pendingSingle = null;
  $("trigSet").classList.toggle("listening", listening);
  $("trigSet").textContent = listening ? t("pressCombo") : t("change");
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

async function saveTrigger(trig) {
  listening = false;
  pendingSingle = null;
  await chrome.storage.sync.set({ trigger: trig });
  $("trigSet").classList.remove("listening");
  $("trigSet").textContent = t("change");
  showTrigger(trig);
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
