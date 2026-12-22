// Обновление в Chrome Web Store: node tools/webstore.mjs status | upload <файл.zip> | publish | cancel
// Ключ сервисного аккаунта и номера лежат вне проекта: ~/.config/govori/{webstore-key,webstore}.json
import { createSign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";

const conf = (n) => JSON.parse(fs.readFileSync(`${os.homedir()}/.config/govori/${n}.json`, "utf8"));
const { publisher, item } = conf("webstore");
const API = "https://chromewebstore.googleapis.com";
const NAME = `v2/publishers/${publisher}/items/${item}`;

async function token() {
  const key = conf("webstore-key"), now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const aud = "https://oauth2.googleapis.com/token";
  const body = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: key.client_email, scope: "https://www.googleapis.com/auth/chromewebstore", aud, iat: now, exp: now + 1800 })}`;
  const assertion = `${body}.${createSign("RSA-SHA256").update(body).sign(key.private_key, "base64url")}`;
  const r = await fetch(aud, { method: "POST", signal: AbortSignal.timeout(20000), body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  const j = await r.json();
  if (!j.access_token) throw new Error(`вход не удался: ${j.error} ${j.error_description || ""}`);
  return j.access_token;
}

const auth = { Authorization: `Bearer ${await token()}` };
async function call(method, url, body) {
  const r = await fetch(`${API}/${url}`, { method, headers: auth, body, signal: AbortSignal.timeout(90000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${text}`);
  return JSON.parse(text || "{}");
}
const show = (o) => console.log(JSON.stringify(o, null, 2));
const status = () => call("GET", `${NAME}:fetchStatus`);

const [cmd = "status", file] = process.argv.slice(2);
try {
  if (cmd === "status") show(await status());
  else if (cmd === "upload") {
    let r = await call("POST", `upload/${NAME}:upload`, fs.readFileSync(file));
    show(r);
    for (let i = 0; /IN_PROGRESS/.test(r.uploadState || r.lastAsyncUploadState) && i < 15; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      r = await status();
    }
    show(r);
  } else if (cmd === "publish") show(await call("POST", `${NAME}:publish`));
  else if (cmd === "cancel") show(await call("POST", `${NAME}:cancelSubmission`));
  else throw new Error("неизвестная команда: " + cmd);
} catch (e) {
  console.log("✗", e.message);
  process.exit(1);
}
