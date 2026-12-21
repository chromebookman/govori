#!/usr/bin/env bash
# Установка сервера диктовки в Linux-контейнере ChromeOS (Crostini).
# Запуск: bash ~/dictation/setup.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

echo "==> Системные пакеты (python3-venv, ffmpeg)"
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-venv ffmpeg >/dev/null

echo "==> Python-окружение"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r server/requirements.txt

echo "==> Скачиваю модели GigaAM v4 (int8) и VAD (~300 МБ, один раз)"
HF_HOME="$DIR/models/hf" .venv/bin/python -c "
import onnx_asr
onnx_asr.load_model('gigaam-v4-e2e-rnnt', quantization='int8')
onnx_asr.load_vad('silero')
print('модели на месте')"

echo "==> Автозапуск (systemd --user)"
mkdir -p ~/.config/systemd/user
sed "s#@DIR@#$DIR#g" scripts/dictation.service > ~/.config/systemd/user/dictation.service
systemctl --user daemon-reload
systemctl --user enable --now dictation.service
systemctl --user restart dictation.service

echo -n "==> Жду, пока сервер загрузит модель"
for i in $(seq 60); do
  if curl -fs localhost:8765/health >/dev/null; then echo; echo "Готово: $(curl -s localhost:8765/health)"; exit 0; fi
  echo -n "."; sleep 1
done
echo; echo "Сервер не ответил. Логи: journalctl --user -u dictation -n 50"; exit 1
