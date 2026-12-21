// Движок распознавания речи на onnxruntime (web или node — передаётся снаружи).
// Повторяет логику onnx-asr: препроцессор (ONNX) → энкодер → жадное декодирование трансдьюсера.

import { splitLongAudio } from "./chunk.js";
import { joinSegments } from "./cleanup.js";
import { WhisperEngine } from "./whisper.js";

const SR = 16000;

export class AsrEngine {
  /**
   * @param ort       модуль onnxruntime-web / onnxruntime-node
   * @param spec      запись из MODELS
   * @param backend   "webgpu" | "wasm" | "cpu" (cpu — для onnxruntime-node)
   * @param loadFile  async (spec, name, {local}) => Uint8Array
   */
  static async create(ort, spec, backend, loadFile, onStage = () => {}) {
    const e = spec.type === "whisper" ? await WhisperEngine.create(ort, spec, backend, loadFile, onStage) : null;
    if (e) return withRecognize(e);
    return AsrEngine.createTransducer(ort, spec, backend, loadFile, onStage);
  }

  static async createTransducer(ort, spec, backend, loadFile, onStage) {
    const e = new AsrEngine();
    e.ort = ort;
    e.spec = spec;
    e.backend = backend;
    const light = backend === "cpu" ? ["cpu"] : ["wasm"]; // маленькие модели — всегда на CPU
    const heavy = backend === "cpu" ? ["cpu"] : [backend];
    const encKey = backend === "webgpu" ? "webgpu" : "wasm";
    const opts = (eps) => ({ executionProviders: eps, graphOptimizationLevel: "all", logSeverityLevel: 3 });

    onStage("preprocessor");
    e.pre = await ort.InferenceSession.create(await loadFile(spec, spec.preprocessor.local, { local: true }), opts(light));

    onStage("vocab");
    const vocabText = new TextDecoder().decode(await loadFile(spec, spec.files.vocab));
    e.vocab = [];
    for (const line of vocabText.split("\n")) {
      if (!line) continue;
      const i = line.lastIndexOf(" ");
      e.vocab[Number(line.slice(i + 1))] = line.slice(0, i).replaceAll("\u2581", " ");
    }
    e.vocabSize = e.vocab.length;
    e.blank = e.vocab.indexOf("<blk>");
    if (e.blank < 0) e.blank = e.vocabSize - 1;

    if (spec.type === "gigaam-rnnt") {
      onStage("decoder");
      e.decoder = await ort.InferenceSession.create(await loadFile(spec, spec.files.decoder), opts(light));
      e.joint = await ort.InferenceSession.create(await loadFile(spec, spec.files.joint), opts(light));
    } else if (spec.type === "nemo-tdt") {
      onStage("decoder");
      e.decoderJoint = await ort.InferenceSession.create(await loadFile(spec, spec.files.decoderJoint), opts(light));
    } else {
      throw new Error("Unknown model type: " + spec.type);
    }

    onStage("encoder");
    let encBytes = await loadFile(spec, spec.files.encoder[encKey]);
    e.encoder = await ort.InferenceSession.create(encBytes, opts(heavy));
    encBytes = null;

    // прогрев (первый запуск на WebGPU компилирует шейдеры)
    onStage("warmup");
    await e.recognizeChunk(new Float32Array(SR));
    return e;
  }

  recognize(samples, opts) {
    return recognizeLong(this, samples, opts);
  }

  async recognizeChunk(samples) {
    const { ort } = this;
    const timing = {};
    let t = now();
    const pre = await this.pre.run({
      waveforms: new ort.Tensor("float32", samples, [1, samples.length]),
      waveforms_lens: new ort.Tensor("int64", BigInt64Array.from([BigInt(samples.length)]), [1]),
    });
    timing.pre = now() - t;

    t = now();
    const enc = await this.encoder.run({ audio_signal: pre.features, length: pre.features_lens });
    const out = enc[this.spec.encoderOut.name];
    const [, D, T] = out.dims;
    const data = await out.getData();
    let len = Number(enc[this.spec.encoderOut.len].data[0]);
    len = Math.min(len, T); // fp16 может переоценить длину
    timing.enc = now() - t;
    pre.features.dispose?.();
    out.dispose?.();

    // [1, D, T] → кадры подряд [T][D]
    const frames = new Float32Array(T * D);
    for (let d = 0; d < D; d++) {
      const row = d * T;
      for (let i = 0; i < T; i++) frames[i * D + d] = data[row + i];
    }

    t = now();
    const tokens =
      this.spec.type === "gigaam-rnnt" ? await this.decodeGigaam(frames, D, len) : await this.decodeTdt(frames, D, len);
    timing.dec = now() - t;

    let text = "";
    for (const id of tokens) text += this.vocab[id];
    return { text: text.trimStart(), timing };
  }

  // GigaAM RNN-T: LSTM-декодер (h, c) + joint.
  async decodeGigaam(frames, D, len) {
    const { ort, spec } = this;
    const H = spec.predHidden;
    let h = new ort.Tensor("float32", new Float32Array(H), [1, 1, H]);
    let c = new ort.Tensor("float32", new Float32Array(H), [1, 1, H]);
    let decOut = null, nh = null, nc = null;
    const tokens = [];
    let last = this.blank;
    let emitted = 0;
    for (let t = 0; t < len; ) {
      if (!decOut) {
        const r = await this.decoder.run({
          x: new ort.Tensor("int64", BigInt64Array.from([BigInt(last)]), [1, 1]),
          "h.1": h,
          "c.1": c,
        });
        // dec: [1,1,H] → для joint нужен [1,H,1]: при одном элементе по оси это та же раскладка памяти
        decOut = new ort.Tensor("float32", r.dec.data, [1, H, 1]);
        nh = r.h;
        nc = r.c;
      }
      const j = await this.joint.run({
        enc: new ort.Tensor("float32", frames.subarray(t * D, (t + 1) * D), [1, D, 1]),
        dec: decOut,
      });
      const tok = argmax(j.joint.data, 0, this.vocabSize);
      if (tok !== this.blank) {
        tokens.push(tok);
        last = tok;
        h = nh;
        c = nc;
        decOut = null; // нужен новый выход декодера
        emitted++;
      }
      if (tok === this.blank || emitted === spec.maxTokensPerStep) {
        t++;
        emitted = 0;
      }
    }
    return tokens;
  }

  // Parakeet TDT: decoder_joint выдаёт логиты токенов и «длительность» (на сколько кадров прыгнуть).
  async decodeTdt(frames, D, len) {
    const { ort, spec } = this;
    const L = 2, H = 640; // decoder_layers, decoder_hidden_size для Parakeet v3
    let s1 = new ort.Tensor("float32", new Float32Array(L * H), [L, 1, H]);
    let s2 = new ort.Tensor("float32", new Float32Array(L * H), [L, 1, H]);
    const tokens = [];
    let last = this.blank;
    let emitted = 0;
    const V = this.vocabSize;
    for (let t = 0; t < len; ) {
      const r = await this.decoderJoint.run({
        encoder_outputs: new ort.Tensor("float32", frames.subarray(t * D, (t + 1) * D), [1, D, 1]),
        targets: new ort.Tensor("int32", Int32Array.from([last]), [1, 1]),
        target_length: new ort.Tensor("int32", Int32Array.from([1]), [1]),
        input_states_1: s1,
        input_states_2: s2,
      });
      const o = r.outputs.data;
      const tok = argmax(o, 0, V);
      const step = argmax(o, V, o.length) - V;
      if (tok !== this.blank) {
        tokens.push(tok);
        last = tok;
        s1 = r.output_states_1;
        s2 = r.output_states_2;
        emitted++;
      }
      if (step > 0) {
        t += step;
        emitted = 0;
      } else if (tok === this.blank || emitted === spec.maxTokensPerStep) {
        t++;
        emitted = 0;
      }
    }
    return tokens;
  }

  async dispose() {
    for (const s of [this.pre, this.encoder, this.decoder, this.joint, this.decoderJoint]) await s?.release?.();
  }
}

// Распознаёт запись любой длины: длинные режутся по паузам на куски ≤ ~25 с.
async function recognizeLong(engine, samples, opts = {}) {
  const t0 = now();
  const chunks = splitLongAudio(samples, SR);
  const texts = [];
  const timing = { pre: 0, enc: 0, dec: 0 };
  let language;
  for (const c of chunks) {
    const r = await engine.recognizeChunk(c, opts);
    texts.push(r.text);
    language ??= r.language;
    for (const k in timing) timing[k] += r.timing[k];
  }
  return { text: joinSegments(texts), chunks: chunks.length, timing, totalMs: now() - t0, language };
}

function withRecognize(e) {
  e.recognize = (samples, opts) => recognizeLong(e, samples, opts);
  return e;
}

function argmax(a, from, to) {
  let best = from;
  for (let i = from + 1; i < to; i++) if (a[i] > a[best]) best = i;
  return best;
}

const now = () => (globalThis.performance ? performance.now() : Date.now());
