// Сочетание клавиш для диктовки: { code, ctrl, alt, shift }.
// code — физическая клавиша (KeyV, AltRight, F12…), не зависит от раскладки.

import { t } from "./i18n.js";

export const DEFAULT_TRIGGER = { code: "KeyV", ctrl: false, alt: true, shift: false };

const MODIFIERS = new Set(["AltLeft", "AltRight", "ControlLeft", "ControlRight", "ShiftLeft", "ShiftRight"]);

export const isModifierCode = (code) => MODIFIERS.has(code);

// Нажатие клавиши-триггера (keydown) с нужными модификаторами?
export function matchesDown(e, t) {
  if (e.code !== t.code) return false;
  if (isModifierCode(t.code)) return true; // одиночная клавиша-модификатор, например правый Alt
  return !!e.ctrlKey === !!t.ctrl && !!e.altKey === !!t.alt && !!e.shiftKey === !!t.shift;
}

// Отпускание одной из клавиш сочетания?
export function isPartOf(code, t) {
  if (code === t.code) return true;
  if (t.alt && (code === "AltLeft" || code === "AltRight")) return true;
  if (t.ctrl && (code === "ControlLeft" || code === "ControlRight")) return true;
  if (t.shift && (code === "ShiftLeft" || code === "ShiftRight")) return true;
  return false;
}

const NAMES = {
  AltLeft: t("keyAltLeft"), AltRight: t("keyAltRight"), ControlLeft: t("keyControlLeft"), ControlRight: t("keyControlRight"),
  ShiftLeft: t("keyShiftLeft"), ShiftRight: t("keyShiftRight"), Space: t("keySpace"), Backquote: "`",
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'",
  Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Enter: "Enter", Tab: "Tab",
};

export function keyName(code) {
  if (NAMES[code]) return NAMES[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return code;
}

export function label(t) {
  if (!t?.code) return "—";
  const parts = [];
  if (t.ctrl) parts.push("Ctrl");
  if (t.alt) parts.push("Alt");
  if (t.shift) parts.push("Shift");
  parts.push(keyName(t.code));
  return parts.join(" + ");
}

// Из события keydown на странице настроек. Возвращает {trigger} или {error}.
export function fromKeyboardEvent(ev) {
  const code = ev.code;
  if (!code) return { error: t("keyInvisible") };
  if (isModifierCode(code)) {
    // одиночный модификатор (правый Alt и т.п.) — разрешаем, если нажат один
    const others = [ev.ctrlKey && !code.startsWith("Control"), ev.altKey && !code.startsWith("Alt"), ev.shiftKey && !code.startsWith("Shift")];
    if (others.some(Boolean)) return { pending: true }; // ждём основную клавишу
    return { pending: true, single: { code, ctrl: false, alt: false, shift: false } };
  }
  if (code === "Escape") return { error: t("keyEscTaken") };
  const trig = { code, ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey };
  const isF = /^F\d+$/.test(code);
  if (!trig.ctrl && !trig.alt && !isF) {
    return { error: t("keyNeedMod") };
  }
  return { trigger: trig };
}
