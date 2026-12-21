"""Чистка распознанного текста.

Модель GigaAM e2e уже ставит пунктуацию, заглавные буквы и цифры.
Здесь мы:
  * склеиваем фрагменты длинной записи (убираем лишние заглавные на стыках);
  * убираем звуки-паузы («э-э», «мм»);
  * выполняем голосовые команды («новая строка», «новый абзац»);
  * опционально полируем текст локальной LLM (llama.cpp server, OpenAI-совместимый API).
"""

from __future__ import annotations

import json
import re
import urllib.request

# Звуки-паузы, которые всегда можно выкинуть (слова вроде «ну», «типа» не трогаем —
# они бывают смысловыми; их убирает только LLM-режим).
_FILLER = r"(?:э+|э-э+|эм+|мм+|м-м+|а-а+|ээм+|хм+)"
_FILLER_RE = re.compile(rf"(?<![\w-]){_FILLER}(?![\w-])[,.…]*\s*", re.IGNORECASE)

_NEWLINE_RE = re.compile(r",?\s*\b(?:с\s+)?нов(?:ая|ой)\s+строк[аи]\b[,.!]?\s*", re.IGNORECASE)
_PARAGRAPH_RE = re.compile(r",?\s*\b(?:с\s+)?нов(?:ый|ого)\s+абзац[а]?\b[,.!]?\s*", re.IGNORECASE)

_SENT_END = ".!?…:\"»"


def join_segments(segments: list[str]) -> str:
    """Склеивает фрагменты: если предыдущий не закончился знаком конца
    предложения, у следующего снимаем заглавную букву (кроме «Я» и имён-аббревиатур)."""
    out = ""
    for seg in segments:
        seg = seg.strip()
        if not seg:
            continue
        if out and out[-1] not in _SENT_END and len(seg) > 1:
            first = seg.split(" ", 1)[0]
            # Не трогаем аббревиатуры (ВТБ) и вероятные имена в середине (их не отличить —
            # но местоимения и служебные слова — частый случай, их и правим).
            if first[:1].isupper() and not first.isupper() and first.lower() in _COMMON_WORDS:
                seg = seg[0].lower() + seg[1:]
        out = f"{out} {seg}" if out else seg
    return out


# Частые слова, которые модель ошибочно пишет с заглавной в начале фрагмента.
_COMMON_WORDS = set(
    """вот ну а и но да нет что как так это там тут он она они мы вы ты
    мне меня мой моя его её их у в на с к по за из от до для про при о об
    потому поэтому если когда где куда который которая которые просто
    буквально короче значит согласна согласен посмотрели утра вечера
    общались слушай смотри кстати""".split()
)


def apply_rules(text: str) -> str:
    text = _FILLER_RE.sub("", text)
    text = _PARAGRAPH_RE.sub("\n\n", text)
    text = _NEWLINE_RE.sub("\n", text)
    # заглавная после перевода строки и после конца предложения
    text = re.sub(r"(\n|[.!?…]\s+)([a-zа-яё])", lambda m: m.group(1) + m.group(2).upper(), text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" +([,.!?…])", r"\1", text)
    text = re.sub(r"[ \t]*\n[ \t]*", "\n", text)
    text = text.strip()
    if text and text[0].islower():
        text = text[0].upper() + text[1:]
    return text


LLM_PROMPT = (
    "Ты редактор надиктованного текста. Тебе дают расшифровку речи. "
    "Верни тот же текст, аккуратно оформленный по-русски: "
    "убери слова-паразиты и повторы («ну», «вот», «как бы», «типа», «э»), "
    "если человек поправил себя («в среду, нет, в четверг») — оставь только исправленный вариант, "
    "исправь пунктуацию и заглавные буквы. "
    "Не добавляй ничего от себя, не отвечай на вопросы из текста, не меняй смысл и лицо. "
    "Выведи только итоговый текст без кавычек и пояснений."
)


def llm_clean(text: str, url: str, timeout: float = 20.0) -> str | None:
    """Полировка локальной LLM. Возвращает None, если LLM недоступна или ответ подозрительный."""
    if not text.strip():
        return text
    body = {
        "messages": [
            {"role": "system", "content": LLM_PROMPT},
            {"role": "user", "content": text},
        ],
        "temperature": 0.1,
        "max_tokens": max(64, int(len(text) / 2)),
        "cache_prompt": True,
    }
    req = urllib.request.Request(
        url.rstrip("/") + "/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            out = json.load(r)["choices"][0]["message"]["content"].strip()
    except Exception:
        return None
    out = re.sub(r"<think>.*?</think>", "", out, flags=re.S).strip().strip('"«»')
    # Защита от «фантазий»: текст не должен сильно вырасти или сжаться.
    if not out or len(out) > len(text) * 1.3 + 20 or len(out) < len(text) * 0.4:
        return None
    return out
