// OpenAI Whisper (экспорт optimum / onnx-community): энкодер + декодер с KV-кэшем.
// Повторяет WhisperHf из onnx-asr, плюс: выбор языка только среди языковых токенов,
// отсечение «тишины» по <|nospeech|> и остановка при зацикливании.

const SR = 16000;

function bytesToUnicode() {
  const bs = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n++);
    }
  }
  const m = new Map();
  bs.forEach((b, i) => m.set(String.fromCharCode(cs[i]), b));
  return m; // символ → байт
}

export class WhisperEngine {
  static async create(ort, spec, backend, loadFile, onStage = () => {}) {
    const e = new WhisperEngine();
    e.ort = ort;
    e.spec = spec;
    const light = backend === "cpu" ? ["cpu"] : ["wasm"];
    const heavy = backend === "cpu" ? ["cpu"] : [backend];
    const encKey = backend === "webgpu" ? "webgpu" : "wasm";
    const opts = (eps) => ({ executionProviders: eps, graphOptimizationLevel: "all", logSeverityLevel: 3 });
    const json = async (name) => JSON.parse(new TextDecoder().decode(await loadFile(spec, name)));

    onStage("preprocessor");
    e.pre = await ort.InferenceSession.create(await loadFile(spec, spec.preprocessor.local, { local: true }), opts(light));

    onStage("vocab");
    const tokens = { ...(await json(spec.files.vocab)), ...(await json(spec.files.addedTokens)) };
    e.id2tok = [];
    for (const [t, id] of Object.entries(tokens)) e.id2tok[id] = t;
    e.tok = tokens;
    e.sot = tokens["<|startoftranscript|>"];
    e.eot = tokens["<|endoftext|>"];
    e.transcribe = tokens["<|transcribe|>"];
    e.noTs = tokens["<|notimestamps|>"];
    e.noSpeech = tokens["<|nospeech|>"] ?? tokens["<|nocaptions|>"];
    e.langIds = Object.entries(tokens)
      .filter(([t]) => /^<\|[a-z]{2,3}(_[a-z]+)?\|>$/.test(t) && !["<|nospeech|>"].includes(t))
      .map(([, id]) => id)
      .filter((id) => id > e.sot && id < e.transcribe);
    e.byteDec = bytesToUnicode();

    const cfg = await json(spec.files.config);
    e.layers = cfg.decoder_layers;
    e.heads = cfg.decoder_attention_heads;
    e.headDim = cfg.d_model / cfg.decoder_attention_heads;
    e.maxLen = cfg.max_target_positions || 448;

    onStage("decoder");
    e.decoder = await ort.InferenceSession.create(await loadFile(spec, spec.files.decoder), opts(light));
    e.pastNames = e.decoder.inputNames.filter((n) => n.startsWith("past_key_values."));

    onStage("encoder");
    e.encoder = await ort.InferenceSession.create(await loadFile(spec, spec.files.encoder[encKey]), opts(heavy));

    onStage("warmup");
    await e.recognizeChunk(new Float32Array(SR), { language: "en" });
    return e;
  }

  async recognizeChunk(samples, { language = "auto" } = {}) {
    const { ort } = this;
    const timing = { pre: 0, enc: 0, dec: 0 };
    // почти тишина — Whisper на ней фантазирует, не запускаем
    let energy = 0;
    for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
    if (Math.sqrt(energy / Math.max(1, samples.length)) < 0.002) return { text: "", timing };

    let t = now();
    const pre = await this.pre.run({
      waveforms: new ort.Tensor("float32", samples, [1, samples.length]),
      waveforms_lens: new ort.Tensor("int64", BigInt64Array.from([BigInt(samples.length)]), [1]),
    });
    timing.pre = now() - t;

    t = now();
    const enc = await this.encoder.run({ input_features: pre.features });
    const h = enc.last_hidden_state;
    const encTensor = new ort.Tensor("float32", await h.getData(), h.dims); // декодер работает на CPU
    timing.enc = now() - t;

    t = now();
    let state = this.emptyState();
    let tokens = [this.sot];
    // шаг 1: язык и «есть ли речь»
    let r = await this.step(tokens, state, encTensor);
    state = r.state;
    const noSpeechProb = softmaxAt(r.logits, this.noSpeech);
    if (noSpeechProb > 0.6) return { text: "", timing };
    const lang = language !== "auto" && this.tok[`<|${language}|>`] != null ? this.tok[`<|${language}|>`] : argmaxOf(r.logits, this.langIds);
    tokens.push(lang, this.transcribe, this.noTs);

    // дальше — по одному токену
    const out = [];
    const limit = Math.min(this.maxLen - tokens.length, 24 + Math.ceil((samples.length / SR) * 10));
    let fed = 1; // сколько токенов уже в кэше
    for (let i = 0; i < limit; i++) {
      r = await this.step(tokens.slice(fed), state, encTensor);
      state = r.state;
      fed = tokens.length;
      const next = argmaxRange(r.logits, 0, this.eot + 1); // без служебных токенов, кроме конца
      if (next === this.eot) break;
      tokens.push(next);
      out.push(next);
      if (isLooping(out)) {
        out.length -= loopTail(out);
        break;
      }
    }
    timing.dec = now() - t;
    return { text: this.detok(out).trim(), timing, language: this.id2tok[lang]?.slice(2, -2) };
  }

  emptyState() {
    const st = {};
    for (const n of this.pastNames) st[n] = new this.ort.Tensor("float32", new Float32Array(0), [1, this.heads, 0, this.headDim]);
    st.__used = false;
    return st;
  }

  // ids — новые токены (при первом вызове все, потом по одному); возвращает логиты последней позиции.
  async step(ids, state, encTensor) {
    const { ort } = this;
    const feeds = {
      input_ids: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
      encoder_hidden_states: encTensor,
      use_cache_branch: new ort.Tensor("bool", Uint8Array.from([state.__used ? 1 : 0]), [1]),
    };
    for (const n of this.pastNames) feeds[n] = state[n];
    const r = await this.decoder.run(feeds);
    const logits = r.logits;
    const V = logits.dims[2];
    const last = logits.data.subarray((logits.dims[1] - 1) * V, logits.dims[1] * V);
    const next = { __used: true };
    for (const n of this.pastNames) {
      const o = r[n.replace("past_key_values.", "present.")];
      // в ветке с кэшем выходы кэша энкодера пустые — оставляем прежние
      next[n] = o.dims[0] === 0 || (state.__used && n.includes(".encoder.")) ? state[n] : o;
    }
    return { logits: last, state: next };
  }

  detok(ids) {
    const s = ids.map((id) => this.id2tok[id] ?? "").join("");
    const bytes = new Uint8Array([...s].map((c) => this.byteDec.get(c) ?? 32));
    return new TextDecoder().decode(bytes);
  }

  async dispose() {
    for (const s of [this.pre, this.encoder, this.decoder]) await s?.release?.();
  }
}

function argmaxRange(a, from, to) {
  let best = from;
  for (let i = from + 1; i < to; i++) if (a[i] > a[best]) best = i;
  return best;
}
function argmaxOf(a, ids) {
  let best = ids[0];
  for (const i of ids) if (a[i] > a[best]) best = i;
  return best;
}
function softmaxAt(a, idx) {
  if (idx == null) return 0;
  let m = -Infinity;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.exp(a[i] - m);
  return Math.exp(a[idx] - m) / sum;
}
// Хвост из одного и того же куска (1–12 токенов), повторённого 4+ раза — зацикливание.
function loopTail(out) {
  for (let n = 1; n <= 12; n++) {
    if (out.length < n * 4) break;
    let reps = 1;
    for (let k = 1; (k + 1) * n <= out.length; k++) {
      let same = true;
      for (let j = 0; j < n; j++) if (out[out.length - 1 - j] !== out[out.length - 1 - j - k * n]) same = false;
      if (!same) break;
      reps++;
    }
    if (reps >= 4) return (reps - 1) * n; // оставляем одно вхождение
  }
  return 0;
}
const isLooping = (out) => loopTail(out) > 0;
const now = () => (globalThis.performance ? performance.now() : Date.now());
