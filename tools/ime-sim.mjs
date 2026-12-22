// Проверка логики метода ввода без ChromeOS: node tools/ime-sim.mjs
const L = {}, sent = [], commits = [], wins = new Map();
let set = {}, winId = 0, composed = 0, candidates = [], micOk = true, lastCopy = null;
const ev = (name) => ({ addListener: (f) => (L[name] = f) });
globalThis.chrome = {
  input: { ime: new Proxy({
    setMenuItems: async () => {}, setComposition: async () => { composed++; },
    setCandidateWindowProperties: async () => {}, setCandidates: async (o) => { candidates = o.candidates.map((c) => c.candidate); },
    commitText: async (o) => { commits.push([o.contextID, o.text]); return true; },
  }, { get: (o, k) => o[k] ?? ev(k) }) },
  storage: { sync: { get: async (d) => ({ ...d, ...set }) }, local: { set: async () => {} }, session: { get: async () => ({}), set: async () => {} }, onChanged: ev("changed") },
  windows: {
    onRemoved: ev("winRemoved"), getLastFocused: async () => ({ left: 0, top: 0, width: 1200, height: 800 }),
    create: async (o) => { wins.set(++winId, { id: winId, focused: false, ...o }); return wins.get(winId); },
    get: async (id) => { if (!wins.has(id)) throw Error("no window"); return wins.get(id); },
    remove: async (id) => { wins.delete(id); L.winRemoved(id); },
  },
  tabs: { create() {} },
  runtime: {
    getContexts: async () => [{}], getURL: (x) => x, onMessage: ev("msg"), onInstalled: ev("inst"),
    sendMessage: async (m) => {
      sent.push(m.type ?? m.view?.phase);
      if (m.type === "start") { await sleep(30); return micOk ? { ok: true } : { ok: false, error: "нет микрофона" }; }
      if (m.type === "copy") lastCopy = m.text;
      return m.type === "stop" ? { ok: true, text: "Привет, мир." } : { ok: true };
    },
  },
  offscreen: { createDocument: async () => {} },
  action: { onClicked: ev("act") },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
set = { bubble: "window" };
await import("../extension/background.js");
const key = (type, code, mods = {}) => L.onKeyEvent("e", { type, code, key: code, ...mods });
const down = () => key("keydown", "KeyV", { altKey: true });
const up = () => key("keyup", "KeyV");
let bad = 0;
const check = (c, m) => { if (!c) bad++; console.log(c ? "✓" : "✗", m); };
const mode = async (o) => { set = { bubble: "window", ...o }; L.changed({}, "sync"); await sleep(10); };
const mode2 = async () => { L.changed({}, "sync"); await sleep(10); };
const reset = () => { sent.length = commits.length = 0; lastCopy = null; candidates = []; };
const menu = (n) => L.onMenuItemActivated("e", n);
L.onActivate("e"); L.onFocus({ contextID: 7, type: "text" }); await sleep(20);

console.log("— удержание");
check(key("keydown", "AltLeft", { altKey: true }) === false, "Alt сам по себе проходит в систему");
check(down() === true && down() === true, "Alt+V и автоповтор перехвачены");
await sleep(500);
check(wins.size === 1, "окошко записи открыто");
check(key("keyup", "AltLeft") === false && up() === true, "отпускание: Alt проходит, V глотается");
await sleep(300);
check(commits[0]?.[1] === "Привет, мир." && wins.size === 0, "текст вставлен, окошко закрыто");

console.log("— короткое нажатие");
reset(); down(); await sleep(80); up(); await sleep(500);
check(!sent.includes("stop"), "запись продолжается");
down(); up(); await sleep(300);
check(commits.length === 1, "второе нажатие вставило текст");

console.log("— меню у часов (баг: текст терялся, в поле оставалось «распознаю…»)");
reset(); L.onBlur(7); menu("toggle"); await sleep(100); L.onFocus({ contextID: 8, type: "text" }); await sleep(300);
L.onBlur(8); menu("toggle"); await sleep(200); L.onFocus({ contextID: 9, type: "text" }); await sleep(400);
check(commits.length === 1 && commits[0][0] === 9, "текст вставлен в поле, куда вернулся фокус");
check(composed === 0, "служебный текст в поле не писали");

console.log("— кнопки окошка");
reset(); down(); await sleep(50); up(); await sleep(100);
[...wins.values()][0].focused = true; L.onBlur(9); L.onReset?.("e");
L.msg({ target: "bg", type: "finish" }); await sleep(100);
check(wins.size === 0, "окошко с фокусом закрылось до распознавания");
L.onFocus({ contextID: 10, type: "text" }); await sleep(400);
check(commits[0]?.[0] === 10, "«Готово» вставляет текст");
reset(); down(); await sleep(50); up(); await sleep(100); L.msg({ target: "bg", type: "cancel" }); await sleep(100);
check(sent.includes("cancel") && !sent.includes("stop") && !wins.size && !commits.length, "«Отменить» ничего не вставляет");
reset(); down(); await sleep(50); up(); await sleep(100); await chrome.windows.remove([...wins.keys()][0]); await sleep(100);
check(sent.includes("cancel"), "закрытие окошка крестиком — отмена");

reset(); down(); await sleep(500); L.onBlur(10); L.msg({ target: "bg", type: "keyup", code: "KeyV" }); await sleep(100);
L.onFocus({ contextID: 10, type: "text" }); await sleep(400);
check(commits.length === 1, "окошко перехватило фокус: отпускание клавиши всё равно вставляет");

reset(); down(); await sleep(30); L.onBlur(10); up(); await sleep(400);
check([...wins.values()][0]?.focused === true, "окошко открывается впереди, с фокусом");
L.msg({ target: "bg", type: "keydown", code: "KeyV", altKey: true }); await sleep(100);
check(wins.size === 0, "повторное сочетание в окошке останавливает запись");
L.onFocus({ contextID: 10, type: "text" }); await sleep(400); check(commits.length === 1, "и текст вставляется");

console.log("— поля нет");
reset(); down(); await sleep(50); up(); await sleep(100); L.onBlur(10); L.msg({ target: "bg", type: "finish" }); await sleep(3000);
check(!commits.length && lastCopy === "Привет, мир." && wins.size === 1, "текст в буфере обмена, окошко сообщает об этом");
await sleep(4200); check(wins.size === 0, "сообщение само закрылось");

console.log("— режимы клавиш");
L.onFocus({ contextID: 11, type: "text" });
await mode({ keyMode: "hold" }); reset(); down(); await sleep(80); up(); await sleep(200);
check(sent.includes("cancel") && !sent.includes("stop"), "«только пока зажато»: случайное касание не пишет");
down(); await sleep(450); up(); await sleep(300); check(commits.length === 1, "«только пока зажато»: удержание вставляет");
await mode({ keyMode: "toggle" }); reset(); down(); await sleep(500); up(); await sleep(200);
check(!sent.includes("stop"), "«нажать — нажать»: отпускание не останавливает");
down(); up(); await sleep(300); check(commits.length === 1, "«нажать — нажать»: второе нажатие вставляет");

console.log("— подсказка у курсора");
set = {}; await mode2(); // по умолчанию
 reset(); down(); await sleep(50); up(); await sleep(100);
check(candidates.length === 3 && wins.size === 0, "три кнопки, окошка нет: " + candidates.join(" / "));
L.onCandidateClicked("e", 1, "left"); await sleep(300); check(commits.length === 1, "клик «Готово» вставляет");

console.log("— язык интерфейса");
for (const [uiLang, word] of [["ru", "Готово"], ["en", "Done"]]) {
  set = { uiLang }; await mode2(); reset(); down(); await sleep(50); up(); await sleep(100);
  check(candidates[0] === word, uiLang + ": " + candidates[0]);
  L.onCandidateClicked("e", 3, "left"); await sleep(150);
}

console.log("— ошибки и мелочи");
await mode({}); micOk = false; reset(); down(); await sleep(400); up(); await sleep(100);
check(sent.includes("error") && wins.size === 1, "ошибка микрофона видна"); micOk = true;
down(); await sleep(450); up(); await sleep(300); check(commits.length === 1, "после ошибки диктовка работает");
check(key("keydown", "KeyV") === false && key("keydown", "KeyA", { altKey: true }) === false, "v и Alt+A печатаются как обычно");
console.log(bad ? `ОШИБОК: ${bad}` : "всё хорошо");
process.exit(bad ? 1 : 0);
