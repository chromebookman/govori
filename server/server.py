"""Локальный сервер распознавания речи (GigaAM через onnx-asr, CPU).

POST /transcribe?clean=rules|llm|off
    тело: либо сырой звук float32 little-endian, 16 кГц, моно
          (Content-Type: audio/pcm-f32), либо любой аудиофайл (декодируется ffmpeg).
    ответ: {"text", "raw", "duration", "asr_ms", "clean_ms", "clean"}
GET  /health
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import threading
import time

import numpy as np
import onnx_asr
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from cleanup import apply_rules, join_segments, llm_clean

MODEL = os.environ.get("DICTATION_MODEL", "gigaam-v4-e2e-rnnt")
QUANT = os.environ.get("DICTATION_QUANT", "int8") or None
LLM_URL = os.environ.get("DICTATION_LLM_URL", "http://127.0.0.1:8766")
THREADS = int(os.environ.get("DICTATION_THREADS", "0"))  # 0 = авто
SR = 16000
SHORT_LIMIT_S = 20.0  # длиннее — режем по паузам (VAD)

log = logging.getLogger("dictation")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

import onnxruntime as rt  # noqa: E402

opts = rt.SessionOptions()
if THREADS:
    opts.intra_op_num_threads = THREADS

log.info("Загружаю модель %s (%s)…", MODEL, QUANT or "fp32")
_t = time.time()
asr = onnx_asr.load_model(MODEL, quantization=QUANT, sess_options=opts)
vad = onnx_asr.load_vad("silero")
asr_long = asr.with_vad(vad, max_speech_duration_s=SHORT_LIMIT_S, min_silence_duration_ms=300)
asr.recognize(np.zeros(SR, dtype=np.float32), sample_rate=SR)  # прогрев
log.info("Модель готова за %.1f с", time.time() - _t)
_lock = threading.Lock()

app = FastAPI(title="Dictation")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(chrome-extension://.*|http://(localhost|127\.0\.0\.1)(:\d+)?)$",
    allow_methods=["*"],
    allow_headers=["*"],
)


def _llm_available() -> bool:
    import urllib.request

    try:
        with urllib.request.urlopen(LLM_URL + "/health", timeout=0.5) as r:
            return r.status == 200
    except Exception:
        return False


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL, "quant": QUANT or "fp32", "llm": _llm_available()}


def _decode(body: bytes, content_type: str) -> np.ndarray:
    if content_type.startswith("audio/pcm-f32"):
        if len(body) % 4:
            raise HTTPException(400, "длина тела не кратна 4 байтам")
        return np.frombuffer(body, dtype="<f4").astype(np.float32)
    if not shutil.which("ffmpeg"):
        raise HTTPException(415, "для аудиофайлов нужен ffmpeg (sudo apt install ffmpeg)")
    p = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-ar", str(SR), "-f", "f32le", "pipe:1"],
        input=body,
        capture_output=True,
    )
    if p.returncode:
        raise HTTPException(400, "не удалось декодировать аудио: " + p.stderr.decode(errors="ignore")[:300])
    return np.frombuffer(p.stdout, dtype="<f4").astype(np.float32)


@app.post("/transcribe")
async def transcribe(request: Request, clean: str = "rules"):
    body = await request.body()
    audio = _decode(body, request.headers.get("content-type", ""))
    duration = len(audio) / SR
    if duration < 0.3 or float(np.abs(audio).max(initial=0)) < 1e-4:
        return {"text": "", "raw": "", "duration": duration, "asr_ms": 0, "clean_ms": 0, "clean": clean}

    t = time.perf_counter()
    with _lock:
        if duration <= SHORT_LIMIT_S:
            raw = asr.recognize(audio, sample_rate=SR)
        else:
            raw = join_segments([s.text for s in asr_long.recognize(audio, sample_rate=SR)])
    asr_ms = (time.perf_counter() - t) * 1000

    t = time.perf_counter()
    used = clean
    if clean == "off":
        text = raw
    else:
        text = apply_rules(raw)
        if clean == "llm":
            polished = llm_clean(text, LLM_URL)
            if polished is None:
                used = "rules"  # LLM недоступна или ответ отбракован
            else:
                text = polished
    clean_ms = (time.perf_counter() - t) * 1000

    log.info("%.1f с аудио → ASR %.0f мс, чистка(%s) %.0f мс: %s", duration, asr_ms, used, clean_ms, text[:80])
    return {
        "text": text,
        "raw": raw,
        "duration": round(duration, 2),
        "asr_ms": round(asr_ms),
        "clean_ms": round(clean_ms),
        "clean": used,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=os.environ.get("DICTATION_HOST", "0.0.0.0"), port=int(os.environ.get("DICTATION_PORT", "8765")))
