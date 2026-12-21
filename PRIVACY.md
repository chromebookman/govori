# Govori — Privacy Policy

*Last updated: December 21, 2026*

**Short version: Govori does not collect, store on any server, or share any of your data. Your voice never leaves your device.**

## What Govori does with your audio
When you hold the dictation shortcut, Govori records audio from your microphone. The audio is processed **locally on your device** by a speech-recognition model running inside Chrome. The recognized text is typed into the field you are using. Audio is kept in memory only until recognition finishes, and then it is discarded. It is never written to disk and never transmitted.

## Network requests
Govori makes network requests only to **download speech-recognition model files from Hugging Face (huggingface.co)**, and only when you click **Download** in the settings. These requests contain no personal data. Hugging Face may log standard request information such as your IP address, under [its own privacy policy](https://huggingface.co/privacy). After a model is downloaded, Govori works fully offline.

## Data stored on your device
- Downloaded model files, in the extension's cache.
- Your settings (chosen model, language, keyboard shortcut and similar), in Chrome's extension storage. If Chrome sync is on, Chrome may sync these settings between your devices.

## What Govori does not do
- No analytics, telemetry, crash reporting or tracking.
- No accounts and no advertising.
- No sale or transfer of data to third parties. There is no data to sell.

## Permissions
- **Microphone:** to hear your dictation.
- **input:** to work as a ChromeOS input method and type the recognized text.
- **offscreen:** to run the microphone and the model in a background page.
- **storage, unlimitedStorage:** to keep settings and model files (hundreds of MB) on your device.
- **Access to huggingface.co:** to download model files.

## Contact
Questions: open an issue at https://github.com/chromebookman/govori

---

# Govori — Политика конфиденциальности

**Коротко: Govori не собирает и не передаёт ваши данные и не хранит их ни на каком сервере. Голос не покидает ваше устройство.**

- **Звук** записывается, только пока вы держите сочетание клавиш, и распознаётся **на вашем устройстве** моделью внутри Chrome. После распознавания он удаляется из памяти. Звук не сохраняется на диск и никуда не отправляется.
- **Сеть** используется только для скачивания файлов модели с Hugging Face, когда вы нажимаете «Скачать». В этих запросах нет личных данных. После загрузки Govori работает без интернета.
- **На устройстве хранятся** файлы моделей и ваши настройки. Если в Chrome включена синхронизация, Chrome может синхронизировать настройки между вашими устройствами.
- **Нет** аналитики, рекламы, аккаунтов и передачи данных третьим лицам.

Вопросы: https://github.com/chromebookman/govori/issues
