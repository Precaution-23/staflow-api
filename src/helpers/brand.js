// A company's brand colour, made safe to use everywhere: buttons, the
// sidebar and email buttons all put white text on it, so it must give at
// least 4.5:1 contrast with white (WCAG AA). Too light, and it's darkened
// until it does. Dark mode gets a slightly lighter version.

const DEFAULT_COLOR = "#5B4BD6";

// Offered at sign-up and in Settings; all pass with white text
const PRESETS = [
  { name: "StaFlow purple", color: "#5B4BD6" },
  { name: "Ocean blue", color: "#2563EB" },
  { name: "Teal", color: "#0F766E" },
  { name: "Forest green", color: "#15803D" },
  { name: "Sunset orange", color: "#C2410C" },
  { name: "Rose", color: "#BE123C" },
  { name: "Violet", color: "#7C3AED" },
  { name: "Charcoal", color: "#334155" },
];

// "#abc", "abc", "#AABBCC" → "#aabbcc"; anything else → null
function normalizeHex(value) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(`${value ?? ""}`.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return `#${hex.toLowerCase()}`;
}

const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

function luminance(hex) {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

function toHsl(hex) {
  const [r, g, b] = toRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl([h, s, l]) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

const withLightness = (hex, l) => {
  const [h, s] = toHsl(hex);
  return fromHsl([h, s, Math.max(0, Math.min(1, l))]);
};

const WHITE = "#ffffff";
const MIN_CONTRAST = 4.5;

/**
 * The brand colours to store for a chosen colour:
 * { color, dark, adjusted } where adjusted says it was darkened to keep
 * white text readable, or null if the input isn't a colour.
 */
function brandColors(input) {
  const chosen = normalizeHex(input);
  if (!chosen) return null;

  let color = chosen;
  let l = toHsl(color)[2];
  while (contrast(color, WHITE) < MIN_CONTRAST && l > 0) {
    l -= 0.01;
    color = withLightness(chosen, l);
  }

  // Dark mode: up to 10 points lighter, while white text stays at 3:1
  // (large text and controls)
  let dark = color;
  const base = toHsl(color)[2];
  for (let step = 0.01; step <= 0.1001; step += 0.01) {
    const next = withLightness(color, base + step);
    if (contrast(next, WHITE) < 3) break;
    dark = next;
  }

  return { color, dark, adjusted: color !== chosen };
}

module.exports = { DEFAULT_COLOR, PRESETS, normalizeHex, contrast, brandColors };
