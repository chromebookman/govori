// Сквозная проверка расширения в Chromium (без IME): скачивание модели, запись «микрофона» из файла, распознавание.
// node tools/e2e.mjs <файл.wav> [wasm|webgpu|auto] [секунд записи]
import puppeteer from "puppeteer-core";
import path from "node:path";

const [wav, backend = "wasm", secs = "16"] = process.argv.slice(2);
const ext = path.resolve(import.meta.dirname, "../extension");
const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  pipe: true,
  enableExtensions: [ext],
  args: [
    "--no-sandbox",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${path.resolve(wav)}`,
    "--enable-unsafe-webgpu",
    `--lang=${process.env.UILANG || "en-US"}`,
  ],
  env: { ...process.env, LANGUAGE: process.env.UILANG || "en-US" },
});
const sw = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().startsWith("chrome-extension://"));
const id = new URL(sw.url()).host;
const hook = async (t) => {
  if (!t.url().startsWith("chrome-extension://")) return;
  const w = t.type() === "service_worker" ? await t.worker() : t.type() === "background_page" || t.type() === "other" || t.type() === "page" ? await t.page().catch(() => null) : null;
  if (!w) return;
  const tag = t.url().split("/").pop();
  if (tag === "options.html") return;
  w.on("console", (m) => console.log(`[${tag}]`, m.type(), m.text()));
  w.on?.("pageerror", (e) => console.log(`[${tag}] PAGEERROR`, e.message));
};
await hook(sw);
browser.on("targetcreated", hook);
const page = await browser.newPage();
page.on("console", (m) => console.log("[page]", m.text()));
if (process.env.UILANG) {
  const cdp = await page.createCDPSession();
  await cdp.send("Emulation.setLocaleOverride", { locale: process.env.UILANG });
}
await page.goto(`chrome-extension://${id}/options.html`);
const txt = (sel) => page.$eval(sel, (e) => e.textContent);
if (process.env.MODEL) {
  await page.select("#model", process.env.MODEL);
  if (process.env.WLANG) await page.select("#language", process.env.WLANG);
  await new Promise((r) => setTimeout(r, 500));
  console.log("модель выбрана:", await page.$eval("#model", (e) => e.options[e.selectedIndex].text), "| язык виден:", !(await page.$eval("#langRow", (e) => e.hidden)));
}
await new Promise((r) => setTimeout(r, 1500));
console.log("состояние:", await txt("#engText"), "|", await txt("#dlText"), "| сочетание:", await txt("#trigLabel"));
console.log("crossOriginIsolated (страница):", await page.evaluate(() => crossOriginIsolated));

if ((await page.$eval("#dlBtn", (e) => e.dataset.mode)) === "download") {
  const t0 = Date.now();
  await page.click("#dlBtn");
  let last = "";
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const s = (await txt("#dlText")) + " | " + (await txt("#engText"));
    if (s !== last) console.log("  ", s), (last = s);
    if (/готова к работе|is ready|ошиб|не удалось|couldn|cannot|error/i.test(s)) break;
    if (Date.now() - t0 > 15 * 60e3) throw new Error("таймаут скачивания");
  }
}
console.log("модель:", await txt("#engText"));

await page.click("#rec");
await new Promise((r) => setTimeout(r, Number(secs) * 1000));
await page.click("#rec");
await page.waitForFunction(() => !document.getElementById("rec").disabled, { timeout: 120000 });
console.log("ТЕКСТ:", await txt("#out"));
console.log("МЕТА:", await txt("#meta"));

// смена сочетания клавиш
await page.click("#trigSet");
await page.keyboard.down("Control"); await page.keyboard.down("Alt"); await page.keyboard.press("KeyD");
await page.keyboard.up("Alt"); await page.keyboard.up("Control");
await new Promise((r) => setTimeout(r, 300));
console.log("новое сочетание:", await txt("#trigLabel"), JSON.stringify(await page.evaluate(() => chrome.storage.sync.get("trigger"))));
if (process.env.MODEL) {
  page.on("dialog", (d) => d.accept());
  await page.click("#dlBtn");
  await new Promise((r) => setTimeout(r, 1500));
  console.log("после удаления:", await txt("#dlText"), "|", await txt("#dlBtn"));
}
console.log("на странице нет замеров:", !(await page.$("#benchBtn")) && !/мс/.test(await txt("body")));
console.log("язык страницы:", await page.evaluate(() => document.documentElement.lang), "|", await txt("h2"));
await browser.close();
