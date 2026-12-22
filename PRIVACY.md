# Govori — Privacy Policy

*Last updated: December 22, 2026*

**Short version: Govori does not collect or share any of your data, and has no server. Your voice, your texts and your dictation history stay on your device.**

## What Govori does with your audio
When you start dictation, Govori records audio from your microphone. The audio is processed **locally on your device** by a speech-recognition model running inside Chrome. The recognized text is typed into the field you are using. Audio and text are never transmitted.

## Dictation history
So that you can find, copy, listen to and re-transcribe earlier dictations, Govori keeps a history **on your device only**, in the extension's own storage. By default it holds the last 30 dictations: the text and the audio recording. It is not synced to your Google account.

You control it on the History page: set a limit by number or size, keep everything, keep text without audio, or turn history off. You can delete one dictation or all of them at any time. Dictations you cancel are not saved. Removing the extension deletes the history.

If the text field is no longer available when recognition finishes, Govori puts the text on the clipboard so it isn't lost.

## Network requests
Govori makes network requests only to **download speech-recognition model files from Hugging Face (huggingface.co)**, and only when you click **Download** in the settings. These requests contain no personal data. Hugging Face may log standard request information such as your IP address, under [its own privacy policy](https://huggingface.co/privacy). After a model is downloaded, Govori works fully offline.

## Data stored on your device
- Dictation history, as described above.
- Downloaded model files, in the extension's cache.
- Your settings (chosen model, language, keyboard shortcut and similar), in Chrome's extension storage. If Chrome sync is on, Chrome may sync these settings between your devices.

## What Govori does not do
- No analytics, telemetry, crash reporting or tracking.
- No accounts and no advertising.
- No sale or transfer of data to third parties. There is no data to sell.

## Permissions
- **Microphone:** to hear your dictation.
- **input:** to work as a ChromeOS input method and type the recognized text.
- **clipboardWrite:** to copy the text when there is no text field to type it into. Govori never reads the clipboard.
- **offscreen:** to run the microphone and the model in a background page.
- **storage, unlimitedStorage:** to keep settings, dictation history and model files (hundreds of MB) on your device.
- **Access to huggingface.co:** to download model files.

## Contact
Questions: open an issue at https://github.com/chromebookman/govori

---

# Govori — Политика конфиденциальности

**Коротко: Govori не собирает и не передаёт ваши данные, сервера у него нет. Голос, тексты и история диктовок остаются на вашем устройстве.**

- **Звук** записывается, только пока идёт диктовка, и распознаётся **на вашем устройстве** моделью внутри Chrome. Звук и текст никуда не отправляются.
- **История диктовок** хранится только на вашем устройстве и не синхронизируется с аккаунтом Google. По умолчанию это последние 30 диктовок: текст и запись. На странице «История» можно задать предел по количеству или объёму, хранить всё, хранить только текст или отключить историю, а также удалить одну запись или все. Отменённые диктовки не сохраняются. При удалении расширения история удаляется.
- **Буфер обмена:** если к концу распознавания поля ввода уже нет, текст копируется в буфер, чтобы не пропасть. Читать буфер Govori не умеет.
- **Сеть** используется только для скачивания файлов модели с Hugging Face, когда вы нажимаете «Скачать». В этих запросах нет личных данных. После загрузки Govori работает без интернета.
- **На устройстве хранятся** история, файлы моделей и ваши настройки. Если в Chrome включена синхронизация, Chrome может синхронизировать настройки между вашими устройствами.
- **Нет** аналитики, рекламы, аккаунтов и передачи данных третьим лицам.

Вопросы: https://github.com/chromebookman/govori/issues
