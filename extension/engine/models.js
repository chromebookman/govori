// Реестр моделей распознавания. Чтобы добавить модель — добавьте запись сюда.
// Файлы скачиваются с HuggingFace (ревизия закреплена) и кэшируются в браузере.
//
// type:
//   "gigaam-rnnt" — GigaAM v2+ RNN-T: отдельные decoder (LSTM) и joint.
//   "nemo-tdt"    — NVIDIA NeMo Parakeet TDT: общий decoder_joint, предсказывает и токен, и «прыжок».

export const MODELS = {
  "gigaam-v4": {
    title: { en: "GigaAM v4 — Russian (Sber)", ru: "GigaAM v4 — русский (Сбер)" },
    langs: { en: "Russian (+ English words)", ru: "Русский (+ английские слова)" },
    note: { en: "Adds punctuation and writes numbers as digits. The best choice for Russian.", ru: "Сама ставит пунктуацию и пишет числа цифрами. Лучший выбор для русского." },
    type: "gigaam-rnnt",
    repo: "istupakov/gigaam-v4-onnx",
    revision: "ca06ac6f19de8e321a12e6a7804fc0975a04d293",
    license: "MIT",
    homepage: "https://github.com/salute-developers/GigaAM",
    preprocessor: { local: "engine/preprocessors/gigaam_v4.onnx" },
    files: {
      encoder: { webgpu: "v4_rnnt_encoder.fp16.onnx", wasm: "v4_rnnt_encoder.int8.onnx" },
      decoder: "v4_rnnt_e2e_decoder.int8.onnx",
      joint: "v4_rnnt_e2e_joint.int8.onnx",
      vocab: "v4_rnnt_e2e_vocab.txt",
    },
    sizeMB: { webgpu: 480, wasm: 255 },
    featuresSize: 64,
    subsampling: 4,
    maxTokensPerStep: 10,
    predHidden: 320,
    encoderOut: { name: "encoded", len: "encoded_len" },
  },

  "parakeet-v3": {
    title: { en: "Parakeet TDT 0.6B v3 — 25 languages (NVIDIA)", ru: "Parakeet TDT 0.6B v3 — 25 языков (NVIDIA)" },
    langs: { en: "English, Russian, Ukrainian, German, French, Spanish, Italian, Polish and 17 more European languages", ru: "Английский, русский, украинский, немецкий, французский, испанский, итальянский, польский и ещё 17 европейских" },
    note: { en: "Multilingual, with punctuation. Heavier than GigaAM; for Russian, GigaAM is more accurate.", ru: "Многоязычная, с пунктуацией. Тяжелее GigaAM; для русского GigaAM точнее." },
    type: "nemo-tdt",
    repo: "istupakov/parakeet-tdt-0.6b-v3-onnx",
    revision: "2b137ccbd5ba5421c1e1391a227af0ab94a9beb5",
    license: "CC-BY-4.0",
    homepage: "https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3",
    preprocessor: { local: "engine/preprocessors/nemo128.onnx" },
    files: {
      encoder: { webgpu: "encoder-model.fp16.onnx", wasm: "encoder-model.int8.onnx" },
      decoderJoint: "decoder_joint-model.int8.onnx",
      vocab: "vocab.txt",
    },
    sizeMB: { webgpu: 1420, wasm: 660 },
    featuresSize: 128,
    subsampling: 8,
    maxTokensPerStep: 10,
    encoderOut: { name: "outputs", len: "encoded_lengths" },
  },
};

// OpenAI Whisper (экспорт onnx-community). Декодер всегда на CPU (int8/q4), энкодер — на видеоядре или CPU.
function whisper({ size, title, note, repo, revision, mels, enc, dec, sizeMB }) {
  return {
    title,
    langs: { en: "~100 languages, auto-detected", ru: "~100 языков, автоопределение" },
    note,
    type: "whisper",
    repo,
    revision,
    license: "MIT",
    homepage: `https://huggingface.co/openai/whisper-${size}`,
    preprocessor: { local: `engine/preprocessors/whisper${mels}.onnx` },
    files: {
      encoder: enc,
      decoder: dec,
      vocab: "vocab.json",
      addedTokens: "added_tokens.json",
      config: "config.json",
    },
    sizeMB,
    multilingual: true,
  };
}

Object.assign(MODELS, {
  "whisper-tiny": whisper({
    size: "tiny", mels: 80, title: { en: "Whisper Tiny — 99 languages (OpenAI)", ru: "Whisper Tiny — 99 языков (OpenAI)" },
    note: { en: "The smallest and fastest. Noticeably worse than GigaAM for Russian.", ru: "Самая маленькая и быстрая. Для русского заметно хуже GigaAM." },
    repo: "onnx-community/whisper-tiny", revision: "ff4177021cc41f7db950912b73ea4fdf7d01d8e7",
    enc: { webgpu: "onnx/encoder_model_fp16.onnx", wasm: "onnx/encoder_model_q4.onnx" },
    dec: "onnx/decoder_model_merged_int8.onnx", sizeMB: { webgpu: 50, wasm: 45 },
  }),
  "whisper-base": whisper({
    size: "base", mels: 80, title: { en: "Whisper Base — 99 languages (OpenAI)", ru: "Whisper Base — 99 языков (OpenAI)" },
    note: { en: "Small and fast, average accuracy.", ru: "Маленькая и быстрая, точность средняя." },
    repo: "onnx-community/whisper-base", revision: "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c",
    enc: { webgpu: "onnx/encoder_model_fp16.onnx", wasm: "onnx/encoder_model_q4.onnx" },
    dec: "onnx/decoder_model_merged_int8.onnx", sizeMB: { webgpu: 100, wasm: 80 },
  }),
  "whisper-small": whisper({
    size: "small", mels: 80, title: { en: "Whisper Small — 99 languages (OpenAI)", ru: "Whisper Small — 99 языков (OpenAI)" },
    note: { en: "A balance of speed and accuracy for many languages. For Russian, GigaAM is more accurate.", ru: "Баланс скорости и точности для многих языков. Для русского GigaAM точнее." },
    repo: "onnx-community/whisper-small", revision: "36050c46d777d46dc4b5f43f6d90574fc38f8732",
    enc: { webgpu: "onnx/encoder_model_fp16.onnx", wasm: "onnx/encoder_model_q4.onnx" },
    dec: "onnx/decoder_model_merged_int8.onnx", sizeMB: { webgpu: 340, wasm: 255 },
  }),
  "whisper-turbo": whisper({
    size: "large-v3-turbo", mels: 128, title: { en: "Whisper Large v3 Turbo — 99 languages (OpenAI)", ru: "Whisper Large v3 Turbo — 99 языков (OpenAI)" },
    note: { en: "The most accurate Whisper, but large and heavy: needs a GPU (WebGPU); on CPU it takes 10+ seconds per phrase.", ru: "Самая точная из Whisper, но большая и тяжёлая: нужна видеокарта (WebGPU), на процессоре — 10+ секунд на фразу." },
    repo: "onnx-community/whisper-large-v3-turbo", revision: "360ebcde2559d60bb474678be3c1de9ef347d01a",
    enc: { webgpu: "onnx/encoder_model_q4.onnx", wasm: "onnx/encoder_model_q4.onnx" },
    dec: "onnx/decoder_model_merged_q4.onnx", sizeMB: { webgpu: 760, wasm: 760 },
  }),
});

export const DEFAULT_MODEL = "gigaam-v4";

export function fileUrl(spec, name) {
  return `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${name}`;
}

// Список удалённых файлов модели для выбранного бэкенда.
export function remoteFiles(spec, backend) {
  const list = [];
  for (const v of Object.values(spec.files)) list.push(typeof v === "string" ? v : v[backend]);
  return list;
}
