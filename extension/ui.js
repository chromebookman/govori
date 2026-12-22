// Мелочи, общие для страницы и окошка: значки, время, волна.
import { t } from "./i18n.js";

const I = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 4v4.5h4.5M12 8v4.5l3 1.8"/>',
  models: '<path d="M12 3.5 20 8l-8 4.5L4 8zM4 12l8 4.5 8-4.5M4 16l8 4.5 8-4.5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  redo: '<path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 4v4.5h-4.5"/>',
  save: '<path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 19.5h14"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.1"/>',
};
export const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

export function translate(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll("[data-i18n-html]")) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll("[data-icon]")) el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
}

export function clock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Рисует столбики волны. values — 0…1; played — доля, закрашенная акцентом (1 — вся).
export function drawWave(canvas, values, { played = 1, bar = 3, gap = 2, align = "right" } = {}) {
  const w = canvas.clientWidth, h = canvas.clientHeight, k = devicePixelRatio;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) {
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
  }
  const g = canvas.getContext("2d");
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, w, h);
  const css = getComputedStyle(canvas);
  const on = css.getPropertyValue("--accent"), off = css.getPropertyValue("--wave");
  const n = Math.floor((w + gap) / (bar + gap));
  // align "right": живая запись, новое справа; "fit": вся запись растянута на ширину
  const at = align === "fit"
    ? (i) => values[Math.floor((i / n) * values.length)] ?? 0
    : (i) => values[values.length - n + i];
  for (let i = 0; i < n; i++) {
    const v = at(i);
    const bh = Math.max(bar, (v ?? 0) * h);
    g.fillStyle = v !== undefined && (i + 0.5) / n <= played ? on : off;
    g.beginPath();
    g.roundRect(i * (bar + gap), (h - bh) / 2, bar, bh, bar / 2);
    g.fill();
  }
}
