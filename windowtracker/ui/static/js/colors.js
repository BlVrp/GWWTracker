// The chrome's own colours — everything css/base.css declares as a custom
// property. Two things keep this from turning into a second copy of that file:
// the defaults are read back *out* of the stylesheet (colorDefaults), and a
// property is written onto :root only where the config actually overrides one,
// so anything left alone still comes from base.css.
//
// Each appearance mode carries its own set, because a palette tuned for
// near-black is rarely the one that works on white — see mode.js for how one
// of the two gets chosen.

import { normalizeHex } from './hex.js';

export const COLOR_MODES = ['dark', 'light'];

// Every interface colour, in display order on the settings page. `group` is
// the sub-heading a run of them sits under there; it carries no meaning here.
export const COLOR_VARS = [
  { key: 'bg', css: '--bg', group: 'Page', label: 'Background',
    hint: 'The page behind everything, and the timeline’s own backdrop.' },
  { key: 'panel', css: '--panel', group: 'Page', label: 'Panels',
    hint: 'The header bar, hover cards, and this preview column.' },
  { key: 'border', css: '--border', group: 'Page', label: 'Lines',
    hint: 'Panel edges, control outlines, and the timeline’s hour rules.' },
  { key: 'fg', css: '--fg', group: 'Page', label: 'Text',
    hint: 'Primary text: headings, labels, and the header’s figures.' },
  { key: 'muted', css: '--muted', group: 'Page', label: 'Muted text',
    hint: 'Hints, durations, hour labels — anything deliberately secondary.' },
  { key: 'accent', css: '--accent', group: 'Page', label: 'Accent',
    hint: 'Checkboxes, the outline on a hovered block, and the Save button.' },
  { key: 'afkA', css: '--afk-a', group: 'Page', label: 'AFK hatch',
    hint: 'One half of the diagonal hatch on away-from-keyboard blocks.' },
  { key: 'afkB', css: '--afk-b', group: 'Page', label: 'AFK hatch, second',
    hint: 'The other half. Set both to the same value for a flat AFK block.' },
  { key: 'danger', css: '--danger', group: 'Page', label: 'Error',
    hint: 'Save failures, and an unusable colour typed into one of these fields.' },

  { key: 'controlBg', css: '--control-bg', group: 'Controls', label: 'Control fill',
    hint: 'Behind buttons, text fields, and the date box — the dashboard’s ‹ › and − + included.' },
  { key: 'controlFg', css: '--control-fg', group: 'Controls', label: 'Control text and arrows',
    hint: 'Text on those controls, and the arrows drawn from it: ‹ ›, the select’s caret, the seed spinner.' },
  { key: 'sliderKnob', css: '--slider-knob', group: 'Controls', label: 'Slider knob',
    hint: 'The handle you drag on every slider here.' },
  { key: 'sliderTrack', css: '--slider-track', group: 'Controls', label: 'Slider track, filled',
    hint: 'The part of the groove behind the knob — how far along the slider is.' },
  { key: 'sliderGroove', css: '--slider-groove', group: 'Controls', label: 'Slider track, empty',
    hint: 'The rest of the groove, ahead of the knob.' },

  { key: 'scrollKnob', css: '--scroll-knob', group: 'Scrollbars', label: 'Scrollbar knob',
    hint: 'The handle that rides in the bar beside the timeline and the app lists.' },
  { key: 'scrollTrack', css: '--scroll-track', group: 'Scrollbars', label: 'Scrollbar background',
    hint: 'The channel it rides in, and the ground behind the arrows.' },
  { key: 'scrollArrow', css: '--scroll-arrow', group: 'Scrollbars', label: 'Scrollbar arrows',
    hint: 'The triangles at each end of the bar.' },
];

export function normalizeColors(raw) {
  const out = {};
  for (const mode of COLOR_MODES) {
    const src = (raw && raw[mode]) || {};
    out[mode] = {};
    for (const v of COLOR_VARS) {
      if (src[v.key] == null) continue;
      const hex = normalizeHex(src[v.key]);
      // A value that won't parse is dropped rather than replaced, which leaves
      // base.css supplying that one colour — a typo costs you the override, not
      // a readable page.
      if (hex) out[mode][v.key] = hex;
      else console.warn(`unparseable ${mode} colour for ${v.key}:`, src[v.key]);
    }
  }
  return out;
}

let colors = normalizeColors(null);
let painted = COLOR_MODES[0];

/** Swap in a raw config block; every value is validated on the way through. */
export function setColors(raw) {
  colors = normalizeColors(raw);
  paintColors(painted);
}

export const getColors = () => colors;

/** Push one mode's overrides onto :root; anything unset falls back to base.css. */
export function paintColors(mode) {
  painted = COLOR_MODES.includes(mode) ? mode : COLOR_MODES[0];
  const set = colors[painted];
  const style = document.documentElement.style;
  for (const v of COLOR_VARS) {
    if (set[v.key]) style.setProperty(v.css, set[v.key]);
    else style.removeProperty(v.css);
  }
}

let cssDefaults = null;

/** The stylesheet's own colours, per mode — what "reset to defaults" returns to. */
export function colorDefaults() {
  if (!cssDefaults) cssDefaults = readCssDefaults();
  return cssDefaults;
}

function readCssDefaults() {
  const root = document.documentElement;
  const theme = root.dataset.theme;
  // Inline custom properties — ours, or preflight's cached copy — would shadow
  // the stylesheet's, so they come off for the read. Dropping and restoring
  // them inside one task is invisible: nothing repaints until this returns.
  const inline = root.getAttribute('style');
  root.removeAttribute('style');
  const out = {};
  for (const mode of COLOR_MODES) {
    root.dataset.theme = mode;
    const computed = getComputedStyle(root);
    out[mode] = {};
    for (const v of COLOR_VARS) {
      const hex = normalizeHex(computed.getPropertyValue(v.css));
      if (hex) out[mode][v.key] = hex;
    }
  }
  root.dataset.theme = theme;
  if (inline === null) root.removeAttribute('style');
  else root.setAttribute('style', inline);
  return out;
}

// --- First-paint cache -----------------------------------------------------
// js/preflight.js reads this before the page has painted, so a customised
// interface doesn't flash the stylesheet's colours while the settings fetch is
// still in flight. That file is a classic script and can't import, so it
// spells the key out again; keep the two in step.
const CACHE_KEY = 'wt-paint';
let written = null;

/**
 * Record the appearance the *next* load should open with.
 *
 * Called only where the config is settled — the dashboard after a fetch, the
 * settings page after a save — never from the settings preview, so an
 * abandoned experiment can't come back as the opening frame of the next visit.
 */
export function cachePaint(mode) {
  const vars = {};
  for (const m of COLOR_MODES) {
    vars[m] = COLOR_VARS.filter(v => colors[m][v.key]).map(v => [v.css, colors[m][v.key]]);
  }
  const json = JSON.stringify({ mode, vars });
  if (json === written) return;  // the dashboard re-reads its config every tick
  written = json;
  try {
    localStorage.setItem(CACHE_KEY, json);
  } catch (err) {
    // Storage disabled or full. Costs a flash on the next load, nothing more.
    console.warn('could not cache appearance for first paint:', err);
  }
}
