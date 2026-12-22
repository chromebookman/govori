import { DEFAULTS, getSettings, toOffscreen } from "./common.js";
import { MODELS } from "./engine/models.js";
import { label, fromKeyboardEvent } from "./shortcut.js";
import { LANG, t, tr, size } from "./i18n.js";
import { clock, drawWave, icon, translate } from "./ui.js";
import { getAudio, listItems, onHistoryChange, overflow, removeItems } from "./history.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k != null));
  return e;
};
const button = (name, text, onclick, cls = "quiet") => {
  const b = el("button", { className: cls, onclick, innerHTML: name ? icon(name) : "" });
  if (text) b.append(text);
  return b;
};
const mb = (b) => size(b / 1e6);
const shortName = (id) => (MODELS[id] ? tr(MODELS[id].title).split(" — ")[0] : id);
const save = (o) => chrome.storage.sync.set(o);

let s = await getSettings(); // заодно включает язык интерфейса
document.documentElement.lang = LANG;
translate();
$("search").placeholder = $("search").ariaLabel = t("search");

let st = { status: {}, downloaded: {}, downloads: {}, usage: 0, backend: "webgpu" };
let items = [];

// ---------- разделы ----------

const TABS = ["home", "history", "models", "settings"];
function route() {
  const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "home";
  for (const id of TABS) $(id).hidden = id !== tab;
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash === "#" + tab) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.title = tab === "home" ? "Govori" : `${document.querySelector(`#${tab} h1`).textContent} — Govori`;
  player.stop();
  if (tab === "home") drawLive();
  renderHistory();
  scrollTo(0, 0);
}
addEventListener("hashchange", route);

// ---------- главная ----------

function renderHome() {
  const [a, b] = t(s.keyMode === "toggle" ? "heroToggle" : "heroHold").split("{key}");
  $("hero").replaceChildren(a, el("kbd", { textContent: label(s.trigger || DEFAULTS.trigger) }), b);
  $("heroHint").innerHTML = t({ auto: "heroAutoHint", hold: "heroHoldHint", toggle: "heroToggleHint" }[s.keyMode]);
}

async function renderSetup() {
  const { imeSeen } = await chrome.storage.local.get("imeSeen");
  const mic = await micState();
  const steps = { stepModel: !!st.downloaded[s.model], stepMic: mic === "granted", stepIme: !!imeSeen || !chrome.input?.ime };
  for (const [id, ok] of Object.entries(steps)) {
    $(id).classList.toggle("done", ok);
    $(id).querySelector("i").innerHTML = ok ? icon("check") : "";
  }
  $("micHint").textContent = t(mic === "denied" ? "micBlocked" : "stepMicHint");
  $("setup").hidden = Object.values(steps).every(Boolean);
  $("try").hidden = !steps.stepModel || !steps.stepMic;
}

const micState = () => navigator.permissions.query({ name: "microphone" }).then((p) => p.state, () => "prompt");

$("micGrant").onclick = async () => {
  try {
    (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((x) => x.stop());
  } catch (e) {
    console.info(e);
  }
  renderSetup();
  renderMics();
};

// проба записи идёт через тот же offscreen-документ, что и диктовка
let values = [], testing = false;
const drawLive = () => drawWave($("live"), values, { bar: 4, gap: 4 });
addEventListener("resize", () => { drawLive(); renderHistory(); });

function recIdle() {
  testing = false;
  $("rec").disabled = false;
  $("rec").classList.remove("on");
  $("rec").innerHTML = icon("mic") + t("rec");
}
recIdle();
$("tryMeta").textContent = t("tryIdle");

function tryMeta(text, bad = false) {
  $("tryMeta").textContent = text;
  $("tryMeta").classList.toggle("bad", bad);
}

new BroadcastChannel("govori-live").onmessage = ({ data }) => {
  if (!testing) return;
  if (data.v !== undefined) values.push(data.v);
  if (values.length > 400) values.shift();
  tryMeta(data.silent ? t("micSilent", { mic: data.mic }) : `${clock(data.seconds)} · ${data.mic}`, data.silent);
  drawLive();
};

async function testStop() {
  if (!testing) return;
  $("rec").disabled = true;
  $("rec").classList.remove("on");
  $("rec").textContent = t("recBusy");
  const r = await toOffscreen({ type: "stop" });
  recIdle();
  tryMeta(r.ok ? "" : r.error, !r.ok);
  $("out").hidden = !r.ok;
  $("out").textContent = r.text || t("silence");
}

$("rec").onclick = async () => {
  if (testing) return testStop();
  values = [];
  $("out").hidden = true;
  testing = true;
  const r = await toOffscreen({ type: "start", source: "page" });
  if (!r.ok) {
    recIdle();
    return tryMeta(r.error, true);
  }
  $("rec").classList.add("on");
  $("rec").innerHTML = icon("check") + t("recStop");
};
addEventListener("pagehide", () => testing && chrome.runtime.sendMessage({ target: "offscreen", type: "cancel" }));

async function showLastError() {
  const { lastError, lastErrorAt } = await chrome.storage.session.get(["lastError", "lastErrorAt"]);
  $("lastErr").hidden = !(lastError && Date.now() - lastErrorAt < 10 * 60e3);
  $("lastErr").textContent = t("lastError", { msg: lastError });
}

// ---------- история ----------

const player = {
  audio: null, id: null, draw: null,
  stop() {
    if (!this.audio) return;
    this.audio.pause();
    URL.revokeObjectURL(this.audio.src);
    this.audio = null;
    this.draw?.();
  },
  async play(id, draw, from) {
    if (this.audio && this.id === id) {
      if (from !== undefined) this.audio.currentTime = from * this.audio.duration;
      else if (this.audio.paused) this.audio.play();
      else this.audio.pause();
      return;
    }
    this.stop();
    const blob = await getAudio(id);
    if (!blob) return;
    const a = new Audio(URL.createObjectURL(blob));
    Object.assign(this, { audio: a, id, draw });
    a.onloadedmetadata = () => { if (from) a.currentTime = from * a.duration; };
    a.onplay = a.onpause = a.onended = () => this.draw?.();
    const frame = () => {
      if (this.audio !== a) return;
      if (!a.paused) this.draw?.();
      requestAnimationFrame(frame);
    };
    await a.play();
    frame();
  },
};

const open = new Map(); // id → { error, busy }: раскрытые «Расшифровать ещё раз»
let shown = 50;

function dayName(ts) {
  const d = new Date(ts), n = new Date();
  const days = Math.round((new Date(n).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return t("today");
  if (days === 1) return t("yesterday");
  return d.toLocaleDateString(LANG, { day: "numeric", month: "long", ...(d.getFullYear() !== n.getFullYear() && { year: "numeric" }) });
}

async function copyText(btn, text) {
  await navigator.clipboard.writeText(text);
  btn.innerHTML = icon("check") + t("copied");
  setTimeout(() => (btn.innerHTML = icon("copy") + t("copy")), 1500);
}

function itemView(it, full) {
  const root = el("div", { className: "item" });
  root.dataset.id = it.id;
  const has = it.audioBytes > 0;
  const canvas = el("canvas", { className: "wave" });
  canvas.setAttribute("aria-hidden", "true");
  const playBtn = has ? button("play", "", () => player.play(it.id, draw), "quiet icon") : null;
  let wasPlaying = null;
  function draw() {
    const mine = player.audio && player.id === it.id ? player.audio : null;
    const playing = !!mine && !mine.paused;
    if (playBtn && playing !== wasPlaying) {
      wasPlaying = playing;
      playBtn.innerHTML = icon(playing ? "pause" : "play");
      playBtn.ariaLabel = playBtn.title = t(playing ? "pause" : "play");
    }
    drawWave(canvas, it.peaks, { align: "fit", played: mine?.duration ? mine.currentTime / mine.duration : 0 });
  }
  if (player.id === it.id && player.audio) player.draw = draw;
  if (has) canvas.onclick = (e) => player.play(it.id, draw, e.offsetX / canvas.clientWidth);
  else canvas.style.cursor = "default";

  const time = new Date(it.at).toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });
  root.append(el("div", { className: "head" }, playBtn, el("span", { textContent: time }), canvas, el("span", { textContent: clock(it.seconds) })));

  const many = it.versions.length > 1;
  for (const v of it.versions.length ? it.versions : [null]) {
    const box = el("div", { className: "ver" });
    if (v && (many || full)) {
      box.append(el("div", { className: "who" }, shortName(v.model), many && v.text ? button("copy", t("copy"), (e) => copyText(e.currentTarget, v.text)) : null));
    }
    box.append(el("p", { className: "text" + (v?.text ? "" : " muted"), textContent: v?.text || t("noText") }));
    root.append(box);
  }

  const text = it.versions[0]?.text;
  const acts = el("div", { className: "acts" });
  if (text && !many) acts.append(button("copy", t("copy"), (e) => copyText(e.currentTarget, text)));
  if (full) {
    if (has) {
      const b = button("redo", t("again"), () => {
        open.has(it.id) ? open.delete(it.id) : open.set(it.id, {});
        renderHistory();
      });
      b.setAttribute("aria-expanded", open.has(it.id));
      acts.append(b, button("save", t("saveAudio"), () => saveAudio(it)));
    }
    acts.append(button("trash", t("del"), async () => {
      if (!confirm(t("delOne"))) return;
      if (player.id === it.id) player.stop();
      await removeItems([it.id]);
      loadHistory();
    }));
  }
  if (acts.childElementCount) root.append(acts);
  if (full && open.has(it.id)) root.append(againView(it));
  queueMicrotask(draw);
  return root;
}

function againView(it) {
  const o = open.get(it.id);
  const have = Object.keys(MODELS).filter((id) => st.downloaded[id]);
  const used = new Set(it.versions.map((v) => v.model));
  const sel = el("select", { ariaLabel: t("withModel"), disabled: !!o.busy });
  for (const id of have) sel.append(new Option(shortName(id), id));
  sel.value = o.model || have.find((id) => !used.has(id)) || s.model;
  sel.onchange = () => (o.model = sel.value);
  const go = button("", t(o.busy ? "running" : "run"), async () => {
    Object.assign(o, { busy: true, error: null, model: sel.value });
    renderHistory();
    const r = await toOffscreen({ type: "retranscribe", id: it.id, model: sel.value }).catch((e) => ({ ok: false, error: String(e) }));
    if (r.ok) open.delete(it.id);
    else Object.assign(o, { busy: false, error: r.error });
    loadHistory();
  }, "primary");
  go.disabled = !!o.busy || !have.length;
  return el("div", { className: "again" }, sel, go,
    have.length < 2 ? el("a", { href: "#models", className: "small", textContent: t("needModel") }) : null,
    o.error ? el("span", { className: "bad small", textContent: o.error }) : null);
}

async function saveAudio(it) {
  const url = URL.createObjectURL(await getAudio(it.id));
  const d = new Date(it.at - new Date(it.at).getTimezoneOffset() * 60e3).toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
  el("a", { href: url, download: `govori_${d}.wav` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10e3);
}

function renderHistory() {
  if (!$("home").hidden) {
    $("recentBox").hidden = !items.length;
    $("recent").replaceChildren(...items.slice(0, 3).map((it) => itemView(it, false)));
  }
  if ($("history").hidden) return;
  const q = $("search").value.trim().toLowerCase();
  const found = q ? items.filter((it) => it.versions.some((v) => v.text.toLowerCase().includes(q))) : items;
  const out = [];
  let day = null, list = null;
  for (const it of found.slice(0, shown)) {
    const d = dayName(it.at);
    if (d !== day) {
      day = d;
      out.push(el("h2", { textContent: d }), (list = el("div", { className: "list" })));
    }
    list.append(itemView(it, true));
  }
  $("histList").replaceChildren(...out);
  $("more").hidden = found.length <= shown;
  $("histBar").hidden = !items.length;
  $("histEmpty").hidden = found.length > 0;
  $("histEmpty").children[0].textContent = t(items.length ? "histNothing" : "histEmpty");
  $("histEmpty").children[1].textContent = items.length ? "" : t("histEmptyHint");
  $("histUsage").textContent = t("histUsage", { n: items.length, size: mb(items.reduce((n, i) => n + i.bytes, 0)) });
}

async function loadHistory() {
  items = await listItems();
  renderHistory();
}
onHistoryChange(loadHistory);
$("search").oninput = () => { shown = 50; renderHistory(); };
$("more").onclick = () => { shown += 50; renderHistory(); };
$("delAll").onclick = async () => {
  if (!confirm(t("delAllConfirm", { n: items.length }))) return;
  player.stop();
  await removeItems(items.map((i) => i.id));
  loadHistory();
};

function renderKeep() {
  for (const k of ["histKeep", "histCount", "histMB"]) $(k).value = s[k];
  $("histAudio").checked = s.histAudio;
  $("countBox").hidden = s.histKeep !== "count";
  $("sizeBox").hidden = s.histKeep !== "size";
  $("audioBox").hidden = s.histKeep === "none";
  $("audioHint").hidden = s.histKeep === "none" || s.histAudio;
}
for (const k of ["histKeep", "histCount", "histMB", "histAudio"]) {
  $(k).onchange = async () => {
    const num = (id) => Math.min(100000, Math.max(1, Math.round(Number($(id).value)) || s[id]));
    const next = { histKeep: $("histKeep").value, histCount: num("histCount"), histMB: num("histMB"), histAudio: $("histAudio").checked };
    const extra = overflow(await listItems(), next);
    if (extra.length && !confirm(t("trimConfirm", { n: extra.length }))) return renderKeep();
    Object.assign(s, next);
    await save(next);
    await removeItems(extra);
    renderKeep();
    loadHistory();
  };
}

// ---------- модели ----------

const dlErrors = {};

function renderModels() {
  const rows = Object.entries(MODELS).map(([id, m]) => {
    const has = st.downloaded[id], dl = st.downloads[id], cur = s.model === id;
    const name = el("div", { className: "name", textContent: tr(m.title).replace(" — ", " · ") });
    const acts = el("div", { className: "acts" });
    if (dl) {
      // идёт скачивание — вместо кнопок полоса ниже
    } else if (!has) {
      acts.append(button("save", dlErrors[id] ? t("redo") : t("download", { size: size(m.sizeMB[st.backend]) }), () => download(id), cur ? "primary" : ""));
    } else {
      const state = st.status.model === id ? st.status.state : "";
      acts.append(cur ? state === "loading"
        ? el("span", { className: "muted", textContent: t("loadingModel") })
        : el("span", { className: "now", innerHTML: icon("check") }, t("inUse")) : button("", t("use"), () => useModel(id), ""));
      const del = button("trash", "", async () => {
        if (!confirm(t("delConfirm", { model: shortName(id) }))) return;
        await toOffscreen({ type: "deleteModel", model: id });
        refresh();
      }, "quiet icon");
      del.title = del.ariaLabel = `${t("del")}: ${shortName(id)}`;
      acts.append(del);
    }
    const row = el("div", { className: "model" }, name, el("p", { textContent: `${tr(m.langs)}. ${tr(m.note)}` }), acts);
    row.dataset.model = id;
    if (dl) {
      row.append(el("div", { className: "dl" },
        el("progress", { max: dl.total || 1, value: dl.got, ariaLabel: t("download", { size: "" }) }),
        el("span", { textContent: t("dlProgress", { got: mb(dl.got), total: mb(dl.total) }) })));
    }
    const err = dlErrors[id] || (cur && st.status.model === id && st.status.error);
    if (err) row.append(el("div", { className: "dl bad", textContent: err }));
    return row;
  });
  $("modelList").replaceChildren(...rows);
  $("langRow").hidden = MODELS[s.model].type !== "whisper";
  const used = Math.max(0, st.usage - items.reduce((n, i) => n + i.bytes, 0));
  $("modelsUsage").textContent = Object.values(st.downloaded).some(Boolean) ? t("modelsUsage", { size: mb(used) }) : "";
}

async function useModel(id) {
  s.model = id;
  await save({ model: id }); // service worker сам загрузит её в память
  renderModels();
}

async function download(id) {
  delete dlErrors[id];
  st.downloads[id] = { got: 0, total: MODELS[id].sizeMB[st.backend] * 1e6 };
  renderModels();
  const r = await toOffscreen({ type: "download", model: id }).catch((e) => ({ ok: false, error: String(e) }));
  if (!r.ok) dlErrors[id] = r.error;
  else if (!st.downloaded[s.model]) await useModel(id); // первая модель сразу становится рабочей
  refresh();
}

async function refresh() {
  const r = await toOffscreen({ type: "status" }).catch(() => null);
  if (r?.downloaded) st = r;
  renderModels();
  renderSetup();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "ui") return;
  if (msg.type === "status") refresh();
  if (msg.type === "limit") testStop();
  if (msg.type === "progress") {
    const row = document.querySelector(`.model[data-model="${msg.model}"] .dl`);
    st.downloads[msg.model] = { got: msg.got, total: msg.total };
    if (!row?.querySelector("progress")) return renderModels();
    Object.assign(row.querySelector("progress"), { max: msg.total, value: msg.got });
    row.querySelector("span").textContent = t("dlProgress", { got: mb(msg.got), total: mb(msg.total) });
  }
});

const LANGS = [
  ["auto", t("langAuto")], ["ru", "Русский"], ["en", "English"], ["uk", "Українська"], ["be", "Беларуская"],
  ["kk", "Қазақша"], ["uz", "Oʻzbek"], ["ka", "ქართული"], ["hy", "Հայերեն"], ["az", "Azərbaycan"],
  ["tr", "Türkçe"], ["de", "Deutsch"], ["fr", "Français"], ["es", "Español"], ["it", "Italiano"],
  ["pt", "Português"], ["pl", "Polski"], ["nl", "Nederlands"], ["he", "עברית"], ["ar", "العربية"],
  ["zh", "中文"], ["ja", "日本語"], ["ko", "한국어"], ["hi", "हिन्दी"],
];
for (const [code, name] of LANGS) $("language").append(new Option(name, code));
$("credits").innerHTML = t("credits", {
  list: Object.entries(MODELS)
    .map(([id, m]) => `<a href="${m.homepage}" target="_blank" rel="noreferrer">${shortName(id)}</a> (${m.license})`)
    .join(", "),
});
$("support").innerHTML = `<a href="https://github.com/chromebookman/govori" target="_blank" rel="noreferrer">GitHub</a> · v${chrome.runtime.getManifest().version}`;

// ---------- настройки ----------

$("diag").onclick = async () => {
  await navigator.clipboard.writeText(await chrome.runtime.sendMessage({ target: "bg", type: "diag" }));
  $("diag").textContent = t("copied");
  setTimeout(() => ($("diag").textContent = t("diag")), 1500);
};

let listening = false, pendingSingle = null;

function showTrigger(error) {
  $("trigLabel").textContent = label(s.trigger || DEFAULTS.trigger);
  $("trigErr").hidden = !error;
  $("trigErr").textContent = error || "";
  renderHome();
}
function listen(on) {
  listening = on;
  pendingSingle = null;
  $("trigSet").classList.toggle("listening", on);
  $("trigSet").textContent = t(on ? "pressCombo" : "change");
  if (on) $("trigSet").focus();
  showTrigger();
}
$("trigSet").onclick = () => listen(!listening);
$("trigSet").onblur = () => listening && listen(false);

addEventListener("keydown", async (ev) => {
  if (!listening) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (ev.code === "Escape" && !pendingSingle) return listen(false);
  const r = fromKeyboardEvent(ev);
  if (r.error) return showTrigger(r.error);
  if (r.pending) {
    pendingSingle = r.single || null; // одиночный модификатор — примем, если отпустят без другой клавиши
    $("trigLabel").textContent = label({ code: "…", ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey });
    return;
  }
  await saveTrigger(r.trigger);
}, true);
addEventListener("keyup", async (ev) => {
  if (listening && pendingSingle && ev.code === pendingSingle.code) await saveTrigger(pendingSingle);
}, true);

async function saveTrigger(trigger) {
  s.trigger = trigger;
  listen(false);
  await save({ trigger });
}

async function renderMics() {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.label && !["default", "communications"].includes(d.deviceId));
  $("mic").replaceChildren(new Option(t("micDefault"), ""), ...all.map((d) => new Option(d.label, d.deviceId)));
  $("mic").value = all.some((d) => d.deviceId === s.mic) ? s.mic : "";
}
navigator.mediaDevices.ondevicechange = renderMics;

for (const n of [1, 5, 10, 20, 30]) $("maxMinutes").append(new Option(t("minutes", { n }), n));
for (const k of ["language", "bubble", "maxMinutes", "mic"]) {
  if (k !== "mic") $(k).value = s[k];
  $(k).onchange = () => save({ [k]: (s[k] = k === "maxMinutes" ? Number($(k).value) : $(k).value) });
}
$("uiLang").value = s.uiLang;
$("uiLang").onchange = async () => { await save({ uiLang: $("uiLang").value }); location.reload(); };
$("clean").checked = s.clean !== "off";
$("clean").onchange = () => save({ clean: (s.clean = $("clean").checked ? "rules" : "off") });
$("smartSpacing").checked = s.smartSpacing;
$("smartSpacing").onchange = () => save({ smartSpacing: (s.smartSpacing = $("smartSpacing").checked) });
for (const r of document.getElementsByName("keyMode")) {
  r.checked = r.value === s.keyMode;
  r.onchange = () => { save({ keyMode: (s.keyMode = r.value) }); renderHome(); };
}

chrome.storage.local.onChanged.addListener(renderSetup);

showTrigger();
renderKeep();
renderMics();
route();
loadHistory();
refresh();
showLastError();
