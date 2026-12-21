// Нарезка длинных записей по паузам. Модели обучены на коротких фразах:
// до ~30 с качество отличное, дальше начинают теряться слова.

const MAX_S = 25;   // максимальная длина куска
const MIN_S = 12;   // не резать раньше
const WIN_S = 0.1;  // окно для оценки громкости

export function splitLongAudio(x, sr = 16000) {
  if (x.length <= (MAX_S + 5) * sr) return [x];
  const win = Math.round(WIN_S * sr);
  const chunks = [];
  let start = 0;
  while (x.length - start > (MAX_S + 5) * sr) {
    const from = start + MIN_S * sr;
    const to = start + MAX_S * sr;
    // ищем самое тихое окно (середину паузы) в [from, to]
    let bestPos = to, bestE = Infinity;
    for (let p = from; p + win <= to; p += win / 2) {
      let e = 0;
      for (let i = p; i < p + win; i++) e += x[i] * x[i];
      // лёгкое предпочтение более поздним точкам: меньше кусков
      e *= 1 + 0.15 * (1 - (p - from) / (to - from));
      if (e < bestE) {
        bestE = e;
        bestPos = p + (win >> 1);
      }
    }
    chunks.push(x.subarray(start, bestPos));
    start = bestPos;
  }
  chunks.push(x.subarray(start));
  return chunks;
}
