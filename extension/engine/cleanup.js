// Чистка распознанного текста (порт server/cleanup.py).
// Модели уже ставят пунктуацию; здесь — звуки-паузы, голосовые команды, склейка кусков.

const FILLER = /(?<![\p{L}\p{N}-])(?:э+|э-э+|эм+|мм+|м-м+|а-а+|ээм+|хм+|uh+|um+|erm+)(?![\p{L}\p{N}-])[,.…]*\s*/giu;
const NEWLINE = /,?\s*(?<![\p{L}])(?:с\s+)?нов(?:ая|ой)\s+строк[аи](?![\p{L}])[,.!]?\s*|,?\s*\bnew\s+line\b[,.!]?\s*/giu;
const PARAGRAPH = /,?\s*(?<![\p{L}])(?:с\s+)?нов(?:ый|ого)\s+абзаца?(?![\p{L}])[,.!]?\s*|,?\s*\bnew\s+paragraph\b[,.!]?\s*/giu;

export function applyRules(text) {
  text = text.replace(FILLER, "");
  text = text.replace(PARAGRAPH, "\n\n");
  text = text.replace(NEWLINE, "\n");
  text = text.replace(/(\n|[.!?…]\s+)(\p{Ll})/gu, (_, a, b) => a + b.toUpperCase());
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/ +([,.!?…])/g, "$1");
  text = text.replace(/[ \t]*\n[ \t]*/g, "\n");
  text = text.trim();
  if (text && /\p{Ll}/u.test(text[0])) text = text[0].toUpperCase() + text.slice(1);
  return text;
}

// Частые слова, которые модель пишет с заглавной в начале куска, хотя это середина фразы.
export const COMMON_WORDS = new Set(
  (
    "вот ну а и но да нет что как так это там тут он она они мы вы ты мне меня мой моя его её их " +
    "у в на с к по за из от до для про при о об потому поэтому если когда где куда который которая " +
    "которые просто буквально короче значит потом ещё еще уже очень тоже также чтобы или либо даже " +
    "только все всё всех можно нужно надо слушай смотри кстати " +
    "the a an and but or so to of in on at for with it is was that this then"
  ).split(" ")
);

const SENT_END = /[.!?…:"»]$/;

export function joinSegments(segments) {
  let out = "";
  for (let seg of segments) {
    seg = seg.trim();
    if (!seg) continue;
    if (out && !SENT_END.test(out) && seg.length > 1) {
      const first = seg.split(" ", 1)[0].replace(/[^\p{L}]/gu, "");
      if (/^\p{Lu}\p{Ll}/u.test(first) && COMMON_WORDS.has(first.toLowerCase())) {
        seg = seg[0].toLowerCase() + seg.slice(1);
      }
    }
    out = out ? out + " " + seg : seg;
  }
  return out;
}
