// An app's colour is derived purely from its name, so it stays stable across
// days and machines. What the config controls is not which colours exist but
// the shape of the space they're drawn from: where it's centred (base), how it
// fans out (scheme, spread), how vivid it is (preset), how finely it's divided
// (steps, shades), and how names map onto it (seed).

import { normalizeHex } from './hex.js';

const SHADE_STEP = 0.05;  // oklch lightness between shades of one hue family
const TINT_LIFT = 0.10;   // bar fills are drawn at low alpha; lift them to compensate
const TEXT_FLIP_L = 0.54; // above this lightness a block takes dark label text

// Hue offsets from the base, in degrees. Each entry is one family an app can
// land in; 'rainbow' reproduces the original full-circle behaviour.
export const SCHEMES = {
  'monochrome': [0],
  'analogous': [-30, 0, 30],
  'complementary': [0, 180],
  'split-complementary': [0, 150, 210],
  'triadic': [0, 120, 240],
  'tetradic': [0, 90, 180, 270],
  'rainbow': [0, 45, 90, 135, 180, 225, 270, 315],
};

// oklch lightness/chroma. oklch rather than hsl because perceived lightness
// there holds steady across the hue circle — in hsl a yellow block at 42%
// lightness burns out while a blue one at the same value goes nearly black, so
// no single pair of numbers can describe a whole palette. Each lightness below
// is set so all its shades clear 4.5:1 against the label colour TEXT_FLIP_L
// gives them; moving one means re-checking it against SHADE_STEP and the flip.
export const PRESETS = {
  'vivid': { l: 0.45, c: 0.15 },
  'muted': { l: 0.46, c: 0.07 },
  'pastel': { l: 0.72, c: 0.09 },
  'earthy': { l: 0.46, c: 0.06 },
  'neon': { l: 0.70, c: 0.24 },
};

// Defaults reproduce the original full circle of hues, so the palette only
// changes for people who ask it to. steps/shades are high on purpose: coarser
// quantisation looks tidier but starts handing two apps the *same* colour, and
// this grid is where that hit zero on a 40-app log. The seed is not special —
// every value is an equally arbitrary shuffle of names onto slots — but it was
// searched for rather than guessed: it's the one that left no two apps in that
// log sharing a colour while keeping the busiest few furthest apart. The
// default seed of 0 put the two heaviest both in green, which is the one
// failure a palette can't argue its way out of.
export const THEME_DEFAULTS = {
  base: '#6ea1ff', scheme: 'rainbow', preset: 'vivid',
  spread: 30, steps: 16, shades: 4, seed: 323, barAlpha: 0.18,
};

const OKLCH = !!(window.CSS && window.CSS.supports('color', 'oklch(0.5 0.1 200)'));

function baseHue(hex) {
  const s = normalizeHex(hex);
  if (s === null) return null;
  const lin = i => {
    const v = parseInt(s.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const r = lin(0), g = lin(1), b = lin(2);
  // sRGB -> OKLab (Ottosson's matrices). Worth the arithmetic: hsl and oklch
  // disagree about where a hue sits by up to ~45deg, so converting properly is
  // what makes the rendered palette actually centre on the colour the user named.
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
  return (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360;
}

export function normalizeTheme(raw) {
  const src = Object.assign({}, THEME_DEFAULTS, raw || {});
  const num = (v, fb, lo, hi) =>
    typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb;
  if (!SCHEMES[src.scheme]) console.warn('unknown scheme:', src.scheme);
  if (!PRESETS[src.preset]) console.warn('unknown preset:', src.preset);
  const preset = PRESETS[src.preset] || PRESETS[THEME_DEFAULTS.preset];
  const hue = baseHue(src.base);
  if (hue === null) console.warn('unparseable base colour:', src.base);
  return {
    hue: hue === null ? baseHue(THEME_DEFAULTS.base) : hue,
    anchors: SCHEMES[src.scheme] || SCHEMES[THEME_DEFAULTS.scheme],
    l: preset.l,
    c: preset.c,
    spread: num(src.spread, THEME_DEFAULTS.spread, 0, 180),
    steps: Math.round(num(src.steps, THEME_DEFAULTS.steps, 1, 24)),
    shades: Math.round(num(src.shades, THEME_DEFAULTS.shades, 1, 6)),
    seed: num(src.seed, 0, -1e9, 1e9),
    barAlpha: num(src.barAlpha, THEME_DEFAULTS.barAlpha, 0.02, 1),
  };
}

let theme = normalizeTheme(THEME_DEFAULTS);

/** Swap in a raw config block; every value is validated on the way through. */
export const setTheme = raw => { theme = normalizeTheme(raw); };

export const getTheme = () => theme;

function hash32(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  // Avalanche the accumulator (MurmurHash3's finalizer). A plain 31-multiplier
  // leaves names that differ by one character with neighbouring low bits, which
  // went unnoticed across a full hue circle but would visibly pair them up in a
  // narrow scheme where a slot is only a few degrees wide.
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function appTone(name) {
  const t = theme;
  const h = hash32(name + ' ' + t.seed);
  // Three independent choices, taken from disjoint bit ranges so they don't
  // correlate: which family, where in it, and how light.
  const family = t.anchors[h % t.anchors.length];
  const slot = (h >>> 8) % t.steps;
  const shade = (h >>> 20) % t.shades;
  // Shading is a second axis on purpose — inside a narrow family there aren't
  // enough distinguishable hues to separate a day's worth of apps on hue alone.
  const offset = t.steps > 1 ? (slot / (t.steps - 1) - 0.5) * t.spread : 0;
  return {
    h: (t.hue + family + offset + 720) % 360,
    l: t.l + (shade - (t.shades - 1) / 2) * SHADE_STEP,
    c: t.c,
  };
}

let surface = 'dark';

/** Tell the palette which background its translucent fills land on. */
export const setSurface = value => { surface = value === 'light' ? 'light' : 'dark'; };

export function toneCss(tone, alpha = 1) {
  // A fill drawn at low alpha takes most of its lightness from whatever it sits
  // on, so the correction has to point away from that surface: lift the tone on
  // a dark page, push it down on a light one. Lifting on both would leave the
  // light theme's bars a barely-there wash.
  const lift = surface === 'light' ? -TINT_LIFT : TINT_LIFT;
  const l = alpha < 1 ? tone.l + lift : tone.l;
  if (!OKLCH) {
    // Pre-2023 browsers: hue means something different in hsl, so this drifts
    // from the configured base. Still better than unpainted blocks.
    return `hsl(${tone.h} ${Math.round(tone.c * 380)}% ${Math.round(l * 88)}% / ${alpha})`;
  }
  return `oklch(${l.toFixed(3)} ${tone.c.toFixed(3)} ${tone.h.toFixed(1)} / ${alpha})`;
}

export const appColor = (name, alpha = 1) => toneCss(appTone(name), alpha);

/**
 * Fill a solid block with an app's colour and pick a label that survives it.
 *
 * The two label colours are the one legitimate place a colour is hardcoded
 * outside base.css: they are relative to the block's own fill rather than to
 * the page, so they stay put when the interface colours change underneath.
 */
export function paintBlock(node, name) {
  const tone = appTone(name);
  node.style.background = toneCss(tone);
  node.style.color = tone.l > TEXT_FLIP_L ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.95)';
}
