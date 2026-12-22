<p align="center">
  <img src="extension/icons/icon128.png" width="96" alt="Govori icon">
</p>

<h1 align="center">Govori</h1>

<p align="center">
  <b>Offline voice typing for Chromebook.</b><br>
  Hold a key, speak, let go — your words appear in any text field. Nothing leaves your device.
</p>

<p align="center">
  <a href="README.ru.md">Читать по-русски</a> ·
  <a href="#install">Install</a> ·
  <a href="#models">Models</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#support-the-project">Support</a>
</p>

---

*Govori* means **"speak!"** in Russian.

Cloud dictation tools are great until you remember that every word you say is uploaded to someone's server. Govori runs modern speech-recognition models **right inside Chrome on your Chromebook**, on its GPU when it has one. No account, no subscription, no internet needed after the one-time model download.

## Why Govori

- 🔒 **Private by design.** Audio is processed on your device and never sent anywhere. There is no server, no analytics, no account.
- ⌨️ **Works everywhere in ChromeOS.** Govori is an *input method*, like a keyboard layout. It types into Google Docs, Gmail, Slack, Telegram, Android apps, Linux terminals, wherever your cursor is.
- ✍️ **Ready-to-send text.** The models add punctuation and capital letters themselves and write numbers as digits. Filler sounds ("uh", "um") are removed, and you can say "new line" or "new paragraph".
- 🎙 **See your voice.** While you speak, a hint at the cursor shows the waveform and the timer, with buttons to finish, pause or cancel. It stays above full-screen apps; a larger window is available in the settings. If the microphone is silent, it says so.
- 🕘 **Dictation history.** Find and copy earlier dictations, listen to them, or transcribe a recording again with another model. You decide how much to keep, and it all stays on your device.
- 🌍 **Pick your model.** A best-in-class Russian model, a 25-language European model, and the whole OpenAI Whisper family (99 languages). Download only what you need.
- ⚡ **Fast.** Uses the GPU through WebGPU when available, and falls back to the CPU automatically.
- 🆓 **Free and open source.** MIT license.

## Install

> **Chrome Web Store:** coming soon.

Until then, install it manually. It takes two minutes:

1. Download this repository (green **Code** button → **Download ZIP**) and unzip it.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder.
4. The settings page opens. Click **Allow microphone**, then **Download** to fetch the speech model. This happens once; after that Govori works offline.
5. Open ChromeOS **Settings → System → Keyboard and inputs → Languages and inputs → Add input methods** and add **Govori**.
6. Switch input methods with <kbd>Ctrl</kbd> + <kbd>Space</kbd>.

## Use it

| Action | What happens |
|---|---|
| Hold <kbd>Alt</kbd> + <kbd>V</kbd>, speak, release | Text is typed where your cursor is |
| Tap <kbd>Alt</kbd> + <kbd>V</kbd> | Hands-free: records until you tap again |
| <kbd>Esc</kbd> while recording | Cancel |
| Keyboard icon in the shelf → **Start dictation** | The same without the shortcut |
| Say "new line" / "new paragraph" | Line break / paragraph break |

In the settings you can change the shortcut and choose how it works: hold or tap, only while held, or press to start and press to finish. While Govori is active, your keyboard types normally.

## Models

All models run locally. Sizes are one-time downloads.

| Model | Languages | Download | Notes |
|---|---|---|---|
| **GigaAM v4** (Sber) ★ | Russian (+ English words) | 250–480 MB | Best choice for Russian. Punctuation and numbers built in. |
| **Parakeet TDT 0.6B v3** (NVIDIA) | 25 European languages | 0.7–1.4 GB | Strong multilingual model with punctuation. |
| **Whisper Tiny** (OpenAI) | 99 languages | ~50 MB | Tiny and fast, lower accuracy. |
| **Whisper Base** (OpenAI) | 99 languages | ~100 MB | Small and fast. |
| **Whisper Small** (OpenAI) | 99 languages | ~340 MB | Good balance for most languages. |
| **Whisper Large v3 Turbo** (OpenAI) | 99 languages | ~760 MB | Most accurate Whisper. Needs a GPU to feel fast. |

The smaller number is the CPU version and the larger one is the GPU version. Govori picks automatically.

Whisper models detect the language automatically, or you can pin one in the settings. Govori also guards against two well-known Whisper problems: inventing text during silence and repeating the same phrase in a loop.

## How it works

```
 ┌──────────── Chrome on your Chromebook ─────────────┐
 │                                                    │
 │  Input method (chrome.input.ime)                   │
 │    └─ catches your shortcut, types the result      │
 │                                                    │
 │  Offscreen document                                │
 │    ├─ microphone → 16 kHz audio                    │
 │    └─ onnxruntime-web ── WebGPU (GPU) or WASM (CPU)│
 │         features → encoder → decoder → text        │
 │                                                    │
 │  Models: downloaded once from Hugging Face,        │
 │          stored in the extension's cache           │
 └────────────────────────────────────────────────────┘
```

- Speech models run through [onnxruntime-web](https://onnxruntime.ai/). The heavy encoder runs on the GPU and the small decoder loop runs on the CPU.
- Long recordings are split at natural pauses, because the models are most accurate on clips under ~30 seconds.
- Model files are pinned to exact Hugging Face revisions, and interrupted downloads resume where they stopped.

### Project layout

```
extension/            the Chrome extension (load this folder)
  background.js       input method: shortcut, recording window, inserting text
  bubble.*            the recording window: waveform, timer, buttons
  options.*           the Govori page: dictate, history, models, settings
  offscreen.js        microphone and model host
  history.js          dictation history (IndexedDB)
  engine/
    models.js         model catalog (add new models here)
    engine.js         GigaAM / Parakeet transducer decoding
    whisper.js        Whisper encoder–decoder with KV cache
    chunk.js          splitting long audio at pauses
    cleanup.js        filler removal, voice commands, joining chunks
    store.js          downloads with resume and caching
tools/                Node and Chromium tests for the engine
```

### Adding a model

Add an entry to `extension/engine/models.js` with the Hugging Face repository, a pinned revision and the file names. If the model is a GigaAM-style RNN-T, a NeMo TDT or a Whisper export, no other code is needed.

### Testing

```bash
cd tools && npm install
node node-test.mjs gigaam-v4 cpu sample.wav    # engine in Node, compares with the Python reference
node ime-sim.mjs                                # input method logic without ChromeOS
node e2e.mjs sample.wav                         # full extension in headless Chromium
```

## Privacy

Govori has no server. Audio is recorded and recognized on your device. The history (the last 30 dictations by default) is also kept only there, and you can limit it, turn it off or delete it. The only network requests download model files from Hugging Face when you click **Download**. Read the [privacy policy](PRIVACY.md).

## Support the project

Govori is free and always will be. If it saves you time, you can say thanks:

- ☕ Ko-fi: *coming soon*
- 💙 PayPal: *coming soon*
- ⭐ Star this repository and tell a fellow Chromebook user. That helps a lot too.

## Credits

- [GigaAM](https://github.com/salute-developers/GigaAM) by Sber (MIT)
- [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) by NVIDIA (CC-BY-4.0)
- [Whisper](https://github.com/openai/whisper) by OpenAI (MIT), ONNX exports by [onnx-community](https://huggingface.co/onnx-community)
- ONNX exports of GigaAM and Parakeet, and the feature-extraction models, by [istupakov/onnx-asr](https://github.com/istupakov/onnx-asr) (MIT)
- [onnxruntime-web](https://github.com/microsoft/onnxruntime) by Microsoft (MIT)

## License

[MIT](LICENSE) © 2026 chromebookman
