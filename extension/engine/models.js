// Реестр моделей распознавания. Чтобы добавить модель — добавьте запись сюда.
// Файлы скачиваются с HuggingFace (ревизия закреплена) и кэшируются в браузере.
//
// type:
//   "gigaam-rnnt" — GigaAM v2+ RNN-T: отдельные decoder (LSTM) и joint.
//   "nemo-tdt"    — NVIDIA NeMo Parakeet TDT: общий decoder_joint, предсказывает и токен, и «прыжок».

export const MODELS = {
  "gigaam-v4": {
    title: "GigaAM v4 — русский (Сбер)",
    langs: "Русский (+ английские слова)",
    note: "Сама ставит пунктуацию и пишет числа цифрами. Лучший выбор для русского.",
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
    title: "Parakeet TDT 0.6B v3 — 25 языков (NVIDIA)",
    langs: "Английский, русский, украинский, немецкий, французский, испанский, итальянский, польский и ещё 17 европейских",
    note: "Многоязычная, с пунктуацией. Тяжелее GigaAM; для русского GigaAM точнее.",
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

export const DEFAULT_MODEL = "gigaam-v4";

export function fileUrl(spec, name) {
  return `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${name}`;
}

// Список удалённых файлов модели для выбранного бэкенда.
export function remoteFiles(spec, backend) {
  const f = spec.files;
  const list = [f.encoder[backend], f.vocab];
  if (f.decoder) list.push(f.decoder, f.joint);
  if (f.decoderJoint) list.push(f.decoderJoint);
  return list;
}
