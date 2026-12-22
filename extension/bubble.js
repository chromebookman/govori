// Окошко записи: живая волна, таймер и кнопки. Решения принимает background.js, здесь только показ.
import { getSettings } from "./common.js";
import { LANG, t } from "./i18n.js";
import { clock, drawWave, icon, translate } from "./ui.js";

const $ = (id) => document.getElementById(id);
const send = (type) => chrome.runtime.sendMessage({ target: "bg", type }).catch(() => {});
const values = [];
let phase = "recording", last = null, paused = null;

// Фокус у окошка, поэтому сочетание клавиш видит оно, а не метод ввода. Подписываемся до любых ожиданий:
// клавишу могут отпустить сразу после открытия.
for (const type of ["keydown", "keyup"]) {
  addEventListener(type, ({ code, ctrlKey, altKey, shiftKey, repeat }) => {
    if (!repeat) chrome.runtime.sendMessage({ target: "bg", type, code, ctrlKey, altKey, shiftKey }).catch(() => {});
  });
}

await getSettings().catch(() => {}); // включает язык интерфейса
document.documentElement.lang = LANG;
translate();

function setPaused(p) {
  if (p === paused) return;
  paused = p;
  $("pause").innerHTML = icon(p ? "mic" : "pause") + t(p ? "bubbleResume" : "bubblePause");
}
setPaused(false);

function show(view) {
  if (!view) return window.close(); // запись уже закончилась (или это окошко от прошлого запуска)
  phase = document.body.dataset.phase = view.phase;
  const note = phase === "copied" || phase === "error";
  $("note").hidden = !note;
  $("wave").hidden = $("time").hidden = note;
  $("warn").hidden = true;
  $("row").hidden = phase !== "recording";
  if (note) {
    $("note").innerHTML = icon(phase === "copied" ? "check" : "alert") + "<span></span>";
    $("note").lastChild.textContent = view.text;
  }
  if (phase === "recognizing") $("left").textContent = t("recognizing"), ($("left").className = "");
  draw();
}

function draw() {
  drawWave($("wave"), values, { played: paused ? 0 : 1, bar: 4, gap: 3 });
}

new BroadcastChannel("govori-live").onmessage = ({ data }) => {
  if (phase !== "recording") return;
  last = Date.now();
  if (data.v !== undefined) values.push(data.v);
  if (values.length > 200) values.shift();
  setPaused(data.paused);
  $("clock").textContent = clock(data.seconds);
  $("left").textContent = t("timeLeft", { t: clock(data.left) });
  $("left").className = data.left < 30 ? "soon" : "";
  $("warn").hidden = !data.silent;
  $("wave").hidden = data.silent;
  if (data.silent) $("warn").textContent = t("micSilent", { mic: data.mic });
  draw();
};

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target === "bubble") show(msg.view);
});
chrome.runtime.sendMessage({ target: "bg", type: "bubbleView" }).then(show, () => {});

// Если звук давно не идёт и это не пауза, проверяем, что запись ещё жива.
setInterval(async () => {
  if (phase === "recording" && !paused && last && Date.now() - last > 4000) {
    show(await chrome.runtime.sendMessage({ target: "bg", type: "bubbleView" }).catch(() => null));
  }
}, 2000);

$("cancel").onclick = () => send("cancel");
$("done").onclick = () => send("finish");
$("pause").onclick = () => send("pause");
addEventListener("keydown", (e) => {
  if (phase !== "recording") return;
  if (e.key === "Escape") send("cancel");
  if (e.key === "Enter" && e.target.tagName !== "BUTTON") send("finish");
});
addEventListener("resize", draw);
