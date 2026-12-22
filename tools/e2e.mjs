// Сквозная проверка в Chromium (без IME): скачивание, запись «микрофона» из файла, окошко, история, настройки.
// node tools/e2e.mjs <файл.wav> [папка для скриншотов]
// UILANG=ru, SCHEME=light|dark, PROFILE=папка профиля (тогда модели не качаются заново)
import puppeteer from "puppeteer-core";
import path from "node:path";

const [wav, shots] = process.argv.slice(2);
const lang = process.env.UILANG || "en-US";
const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium", headless: "new", pipe: true, protocolTimeout: 40000, userDataDir: process.env.PROFILE,
  enableExtensions: [path.resolve(import.meta.dirname, "../extension")],
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${path.resolve(wav)}`, `--lang=${lang}`],
});
let bad = 0;
const t0 = Date.now();
const giveUp = async (why) => { console.log("✗ прервано:", why?.message || why); setTimeout(() => process.exit(1), 3000); await browser.close(); };
process.on("uncaughtException", giveUp);
process.on("unhandledRejection", giveUp);
const check = (c, m) => { if (!c) bad++; console.log(c ? "✓" : "✗", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sw = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().startsWith("chrome-extension://"));
const base = `chrome-extension://${new URL(sw.url()).host}`;

async function newPage(file, w = 1180, h = 860, before) {
  const p = await browser.newPage();
  await p.setViewport({ width: w, height: h });
  await p.emulateMediaFeatures([{ name: "prefers-color-scheme", value: process.env.SCHEME || "light" }]);
  await p.evaluateOnNewDocument((l) => Object.defineProperty(navigator, "language", { get: () => l }), lang);
  if (before) await p.evaluateOnNewDocument(before);
  p.on("pageerror", (e) => check(false, `${file}: ${e.message}`));
  p.on("console", (m) => ["error", "warn"].includes(m.type()) && console.log(`[${file}]`, m.text()));
  p.on("dialog", (d) => d.accept());
  await p.goto(`${base}/${file}`);
  await sleep(1200);
  return p;
}
await sleep(1500); // при установке расширение само открывает вкладку
const page = await newPage("options.html");
await page.bringToFront();
const shot = async (n, p = page) => shots && p.screenshot({ path: `${shots}/${n}.png` });
const text = (sel, p = page) => p.$eval(sel, (e) => e.textContent.trim());
const tab = async (n) => { await page.click(`nav a[href="#${n}"]`); await sleep(400); };
const send = (m) => page.evaluate((m) => chrome.runtime.sendMessage(m), m);
const download = async (id) => {
  if ((await send({ target: "offscreen", type: "status" })).downloaded[id]) return;
  await page.click(`.model[data-model="${id}"] .acts button`);
  await sleep(3000);
  await shot("models-download");
  await page.waitForFunction((id) => {
    const m = document.querySelector(`.model[data-model="${id}"]`);
    return m.querySelector(".acts button") && !m.querySelector(".dl");
  }, { timeout: 90000, polling: 300 }, id);
};

await shot("home-first");
await tab("models");
await download("gigaam-v4");
await shot("models");

await tab("home");
await page.click("#rec");
await sleep(6500);
await shot("home-recording");
await page.click("#rec");
await page.waitForFunction(() => !document.getElementById("out").hidden, { timeout: 60000, polling: 300 });
const said = await text("#out");
check(said.length > 20, "распознано: " + said);

// Окошко записи: запись настоящая, ответ service worker подменён (IME в Chromium нет).
const bub = await newPage("bubble.html", 400, 158, () => {
  const orig = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = (m) => (m.type === "bubbleView" ? Promise.resolve({ phase: "recording" }) : orig(m));
});
check((await send({ target: "offscreen", type: "start", source: "ime" })).ok, "запись для окошка пошла");
await sleep(4000);
await shot("bubble-recording", bub);
check((await text("#clock", bub)) !== "0:00", "таймер идёт: " + (await text("#time", bub)));
await send({ target: "offscreen", type: "pause" });
await sleep(300);
const c1 = await text("#clock", bub);
await sleep(1500);
check(c1 === (await text("#clock", bub)), "на паузе таймер стоит");
await shot("bubble-paused", bub);
check((await send({ target: "offscreen", type: "start", source: "page" })).ok === false, "вторая запись одновременно не начинается");
for (const v of [{ phase: "recognizing" }, { phase: "copied", text: "Скопировано. Вставьте: Ctrl+V" }]) {
  await page.evaluate((view) => { chrome.runtime.sendMessage({ target: "bubble", view }).catch(() => {}); }, v);
  await sleep(300);
  await shot("bubble-" + v.phase, bub);
}
await bub.close();
await page.bringToFront();
await send({ target: "offscreen", type: "cancel" });
check((await send({ target: "offscreen", type: "copy", text: "x" })).ok, "копирование из фонового документа работает");

await tab("models");
await download("whisper-tiny");
await tab("history");
const n0 = (await page.$$("#histList .item")).length;
check(n0 >= 1, `записей в истории: ${n0}`);
await page.click(".item .acts button:nth-child(2)");
await sleep(300);
await page.select(".item .again select", "whisper-tiny");
await shot("history-again");
await page.click(".item .again button");
await page.waitForFunction(() => document.querySelector("#histList .item").querySelectorAll(".ver").length > 1, { timeout: 90000, polling: 300 });
check(true, "две расшифровки: " + (await page.$eval("#histList .item", (e) => [...e.querySelectorAll(".ver .text")].map((x) => x.textContent).join(" ⟷ "))));
await page.click("#histList .item .head button");
await sleep(1200);
await shot("history");
check(await page.$eval("#histList .item .head button", (b) => b.title.length > 0), "запись играет");
await page.type("#search", "zzzz");
await sleep(200);
check(!(await page.$("#histList .item")), "поиск отсеивает лишнее");
await page.$eval("#search", (e) => { e.value = ""; e.oninput(); });
await page.evaluate(async () => {
  const h = await import("./history.js");
  for (let i = 0; i < 4; i++) await h.addItem({ seconds: 1, peaks: [0.1], versions: [{ model: "gigaam-v4", text: "запись " + i, at: 0 }] });
});
await sleep(300);
const setCount = (n) => page.$eval("#histCount", (e, n) => { e.value = n; e.onchange(); }, n);
await setCount(2);
await sleep(600);
check((await page.$$("#histList .item")).length === 2, "предел «последние 2» оставил две записи");
await setCount(30);

await tab("settings");
await page.click("#trigSet");
await page.keyboard.down("Control");
await page.keyboard.down("Alt");
await page.keyboard.press("KeyD");
await page.keyboard.up("Alt");
await page.keyboard.up("Control");
await sleep(200);
check((await text("#trigLabel")) === "Ctrl + Alt + D", "сочетание сменилось");
await page.click('input[value="hold"]');
await page.select("#bubble", "cursor");
await sleep(200);
const saved = await page.evaluate(() => chrome.storage.sync.get(null));
check(saved.keyMode === "hold" && saved.bubble === "cursor", "настройки сохранены");
await page.click("#diag");
await sleep(300);
const diag = await send({ target: "bg", type: "diag" });
check(diag.startsWith("Govori 1.") && !diag.includes(said), "диагностика собирается, текста диктовок в ней нет");
await shot("settings");
await tab("home");
await shot("home-ready");
await page.setViewport({ width: 480, height: 860 });
await sleep(200);
await shot("narrow-home");
await tab("history");
await shot("narrow-history");
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "узкий экран не разъезжается");
await page.evaluate(() => chrome.storage.sync.clear());
console.log(bad ? `ОШИБОК: ${bad}` : "всё хорошо", `(${Math.round((Date.now() - t0) / 1000)} с)`);
await browser.close();
process.exit(bad ? 1 : 0);
