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
  ],
});
const sw = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().startsWith("chrome-extension://"));
const id = new URL(sw.url()).host;
const page = await browser.newPage();
page.on("console", (m) => console.log("[page]", m.text()));
await page.goto(`chrome-extension://${id}/options.html`);
await page.evaluate((b) => chrome.storage.sync.set({ backend: b }), backend);
await page.reload();
const txt = (sel) => page.$eval(sel, (e) => e.textContent);
await new Promise((r) => setTimeout(r, 1500));
console.log("состояние:", await txt("#engText"), "|", await txt("#backendInfo"), "|", await txt("#dlText"));
console.log("crossOriginIsolated (страница):", await page.evaluate(() => crossOriginIsolated));

if ((await txt("#dlBtn")) === "Скачать") {
  const t0 = Date.now();
  await page.click("#dlBtn");
  let last = "";
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const s = (await txt("#dlText")) + " | " + (await txt("#engText"));
    if (s !== last) console.log("  ", s), (last = s);
    if (/загружена за|ошиб|не удалось|cannot|error/i.test(s)) break;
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

await page.click("#benchBtn");
await page.waitForSelector("#bench table", { timeout: 300000 });
console.log("СРАВНЕНИЕ:", await page.$eval("#bench", (e) => e.innerText.replace(/\n+/g, " | ")));
await browser.close();
