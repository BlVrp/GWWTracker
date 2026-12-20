import { fetchConfig, fetchDates, fetchDay, saveConfig } from './api.js';
import { buildBars } from './bars.js';
import {
  COLOR_MODES, COLOR_VARS, cachePaint, colorDefaults, normalizeColors, paintColors, setColors,
} from './colors.js';
import { DASHBOARD_DEFAULTS, MODES, ZOOM_MAX, ZOOM_MIN } from './config.js';
import { $, el } from './dom.js';
import { normalizeHex } from './hex.js';
import { hideLoading, showLoading } from './loading.js';
import { applyMode } from './mode.js';
import { PRESETS, SCHEMES, THEME_DEFAULTS, paintBlock, setTheme } from './palette.js';

// Only used until the real log answers; seconds are shaped like a plausible
// day so the preview's bar lengths look like the dashboard's.
const FALLBACK_APPS = [
  { app: 'Code', seconds: 14400 },
  { app: 'Google Chrome', seconds: 9600 },
  { app: 'Terminal', seconds: 5400 },
  { app: 'Slack', seconds: 3000 },
  { app: 'Files', seconds: 1800 },
  { app: 'Spotify', seconds: 1200 },
  { app: 'Settings', seconds: 600 },
];

const SEED_RANGE = 1000;
const PREVIEW_APPS = 12;

// The sample timeline, as [top, height] in px inside .preview-timeline. Sized
// to look like a stretch of a real day: a long block, two short ones, and an
// idle gap between them.
const PREVIEW_BLOCKS = [
  { top: 4, height: 32 },
  { top: 38, height: 20 },
  { afk: true, top: 60, height: 22 },
  { top: 84, height: 28 },
];

const BLOCKS = ['theme', 'colors', 'dashboard'];

// Every knob the page owns, in display order. Defaults and bounds come from
// palette.js / colors.js / config.js so this table never restates them.
const FIELDS = [
  { block: 'theme', key: 'base', type: 'color', label: 'Base colour',
    hint: 'The colour the palette is built around. Barely matters for rainbow; matters more as the scheme narrows.' },
  { block: 'theme', key: 'scheme', type: 'select', label: 'Scheme', options: Object.keys(SCHEMES),
    hint: 'How hues fan out from the base, tightest to widest.' },
  { block: 'theme', key: 'preset', type: 'select', label: 'Preset', options: Object.keys(PRESETS),
    hint: 'How vivid the colours are.' },
  { block: 'theme', key: 'spread', type: 'range', label: 'Spread', min: 0, max: 180, step: 1,
    format: v => v + '°',
    hint: 'Hue wander within one family. 0 pins each family to a single hue.' },
  { block: 'theme', key: 'steps', type: 'range', label: 'Steps', min: 1, max: 24, step: 1,
    hint: 'Distinct hues per family. Lower looks tidier but starts handing two apps the same colour.' },
  { block: 'theme', key: 'shades', type: 'range', label: 'Shades', min: 1, max: 6, step: 1,
    hint: 'Lightness levels, so apps sharing a hue still differ.' },
  { block: 'theme', key: 'seed', type: 'seed', label: 'Seed',
    hint: 'Re-deals which app gets which slot. The fastest fix when the two apps you use most happen to clash.' },
  { block: 'theme', key: 'barAlpha', type: 'range', label: 'Bar tint', min: 0.02, max: 1, step: 0.02,
    format: v => Math.round(v * 100) + '%',
    hint: 'How solidly the Top Apps bars are filled with their app’s colour. The left edge stays full strength.' },

  // One row per interface colour, both modes sharing the row: which set a row
  // writes to follows the Dark/Light switch above them.
  ...COLOR_VARS.map(v => ({
    block: 'colors', key: v.key, type: 'color', label: v.label, hint: v.hint, group: v.group,
  })),

  { block: 'dashboard', key: 'mode', type: 'select', label: 'Appearance', options: MODES,
    hint: 'Auto follows your desktop’s light/dark preference and switches with it.' },
  { block: 'dashboard', key: 'refreshSeconds', type: 'range', label: 'Auto-refresh', min: 0, max: 600, step: 10,
    format: v => (v === 0 ? 'off' : v + 's'),
    hint: 'How often the dashboard reloads the day and these settings.' },
  { block: 'dashboard', key: 'zoom', type: 'range', label: 'Default zoom', min: ZOOM_MIN, max: ZOOM_MAX, step: 0.5,
    format: v => v + ' px/min',
    hint: 'Timeline height per minute when the page opens, and what 1× returns to.' },
  { block: 'dashboard', key: 'topApps', type: 'range', label: 'Top apps shown', min: 1, max: 50, step: 1,
    hint: 'Rows in the dashboard’s Top Apps list.' },
  { block: 'dashboard', key: 'showAfk', type: 'checkbox', label: 'Show AFK blocks',
    hint: 'Draw away-from-keyboard periods on the timeline. Totals include them either way.' },
];

let values = { theme: {}, colors: {}, dashboard: {} };
let saved = '';
let sampleApps = FALLBACK_APPS;
// Which of the two colour sets the fields are editing — and, because the only
// honest preview of a colour is the page wearing it, which one is painted.
let editMode = COLOR_MODES[0];

const snapshot = () => JSON.stringify(values);

// The colours block is the one that nests, carrying a full set per mode.
const bucket = field => field.block === 'colors' ? values.colors[editMode] : values[field.block];
const readValue = field => bucket(field)[field.key];
const fieldId = field => 'f-' + field.block + '-' + field.key;

const BLOCK_DEFAULTS = { theme: THEME_DEFAULTS, dashboard: DASHBOARD_DEFAULTS };
const defaultFor = field => field.block === 'colors'
  ? colorDefaults()[editMode][field.key]
  : BLOCK_DEFAULTS[field.block][field.key];

const atDefault = field => field.type === 'color'
  // Compared through the parser, so #ABC and #aabbcc count as the same colour.
  ? normalizeHex(readValue(field)) === normalizeHex(defaultFor(field))
  : readValue(field) === defaultFor(field);

function setStatus(text, cls = '') {
  const s = $('status');
  s.textContent = text;
  s.className = 'status ' + cls;
}

function markDirty() {
  setStatus(snapshot() === saved ? '' : 'Unsaved changes');
}

// One entry per built row, so the revert buttons can be hidden and shown
// without rebuilding the fields on every keystroke.
const reverts = [];

/** A field's revert button is its "this one is not the default" marker. */
function updateReverts() {
  for (const entry of reverts) {
    entry.button.style.visibility = atDefault(entry.field) ? 'hidden' : 'visible';
  }
}

function change(field, value) {
  bucket(field)[field.key] = value;
  // Repaint this page too, so the choice is visible before it's even saved.
  if (field.key === 'mode') noteMode(applyMode(value, repaint));
  renderPreview();
  updateReverts();
  markDirty();
}

/** Follow the resolved appearance, so the fields edit the colours on screen. */
function noteMode(resolved) {
  if (!COLOR_MODES.includes(resolved) || resolved === editMode) return;
  editMode = resolved;
  buildModeSwitch();
  buildBlock('colors');
}

const repaint = () => {
  noteMode(document.documentElement.dataset.theme);
  renderPreview();
};

// --- Controls --------------------------------------------------------------

function makeControl(field, readout) {
  const id = fieldId(field);
  const current = readValue(field);

  if (field.type === 'range') {
    const input = el('input');
    Object.assign(input, { id, type: 'range', min: field.min, max: field.max, step: field.step });
    input.value = current;
    const show = v => {
      readout.textContent = field.format ? field.format(v) : String(v);
      // Chromium draws no filled portion once appearance is none — see the
      // ::-webkit-slider-runnable-track rule, which reads this back.
      input.style.setProperty('--fill', (v - field.min) / (field.max - field.min) * 100 + '%');
    };
    show(Number(current));
    input.addEventListener('input', () => {
      const v = Number(input.value);
      show(v);
      change(field, v);
    });
    return input;
  }

  if (field.type === 'select') {
    const select = el('select');
    select.id = id;
    for (const name of field.options) {
      const option = el('option', null, name);
      option.value = name;
      select.appendChild(option);
    }
    select.value = current;
    select.addEventListener('change', () => change(field, select.value));
    return select;
  }

  if (field.type === 'checkbox') {
    const input = el('input');
    Object.assign(input, { id, type: 'checkbox', checked: !!current });
    input.addEventListener('change', () => change(field, input.checked));
    const row = el('div', 'control-row');
    row.appendChild(input);
    return row;
  }

  if (field.type === 'color') {
    const row = el('div', 'control-row');
    const picker = el('input');
    Object.assign(picker, { id, type: 'color' });
    const text = el('input');
    Object.assign(text, { type: 'text', spellcheck: false });
    text.setAttribute('aria-label', field.label + ' hex');
    const sync = hex => {
      // normalizeHex is the same parser the renderer uses, so the field accepts
      // exactly what will be drawn — #rgb included.
      const ok = normalizeHex(hex) !== null;
      text.classList.toggle('invalid', !ok);
      if (ok) picker.value = normalizeHex(hex);
      readout.textContent = ok ? '' : 'invalid';
      return ok;
    };
    picker.value = normalizeHex(current) || '#000000';
    text.value = current;
    sync(current);
    picker.addEventListener('input', () => { text.value = picker.value; sync(picker.value); change(field, picker.value); });
    text.addEventListener('input', () => { if (sync(text.value)) change(field, text.value.trim()); });
    row.appendChild(picker);
    row.appendChild(text);
    return row;
  }

  if (field.type === 'seed') {
    const row = el('div', 'control-row');
    const input = el('input');
    Object.assign(input, { id, type: 'number', step: 1 });
    input.value = current;
    const shuffle = el('button', null, 'Shuffle');
    shuffle.type = 'button';
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (Number.isFinite(v)) change(field, v);
    });
    shuffle.addEventListener('click', () => {
      input.value = Math.floor(Math.random() * SEED_RANGE);
      change(field, Number(input.value));
    });
    row.appendChild(input);
    row.appendChild(shuffle);
    return row;
  }

  throw new Error('unknown field type: ' + field.type);
}

/** A one-field counterpart to "Reset to defaults", for undoing a single colour. */
function makeRevert(field) {
  const button = el('button', 'revert', '↺');
  button.type = 'button';
  button.setAttribute('aria-label', 'Reset ' + field.label + ' to its default');
  button.title = 'Reset to ' + defaultFor(field);
  button.addEventListener('click', () => {
    change(field, defaultFor(field));
    // The control still shows the old value, and only this block's rows can be
    // holding one, so redrawing that block is enough.
    buildBlock(field.block);
  });
  reverts.push({ field, button });
  return button;
}

function buildBlock(block) {
  const host = $('fields-' + block);
  host.innerHTML = '';
  // Their rows are about to be replaced; drop them before they're re-registered.
  for (let i = reverts.length - 1; i >= 0; i--) {
    if (reverts[i].field.block === block) reverts.splice(i, 1);
  }
  let group = null;
  for (const field of FIELDS.filter(f => f.block === block)) {
    if (field.group && field.group !== group) {
      group = field.group;
      host.appendChild(el('h3', null, group));
    }
    const row = el('div', 'field');
    const label = el('label', null, field.label);
    label.htmlFor = fieldId(field);
    const readout = el('div', 'readout');
    row.appendChild(label);
    row.appendChild(makeControl(field, readout));
    row.appendChild(readout);
    row.appendChild(makeRevert(field));
    row.appendChild(el('div', 'hint', field.hint));
    host.appendChild(row);
  }
  updateReverts();
}

const buildFields = () => BLOCKS.forEach(buildBlock);

function buildModeSwitch() {
  const host = $('color-mode');
  host.innerHTML = '';
  for (const mode of COLOR_MODES) {
    const button = el('button', 'seg' + (mode === editMode ? ' active' : ''), mode);
    button.type = 'button';
    // Painting the chosen mode is the point, so this overrides Appearance for
    // the rest of the visit — including 'auto', which stops tracking the
    // desktop until the page is reloaded.
    button.addEventListener('click', () => {
      if (mode === editMode) return;
      editMode = mode;
      buildModeSwitch();
      buildBlock('colors');
      applyMode(mode, repaint);
      renderPreview();
    });
    host.appendChild(button);
  }
}

// --- Preview ---------------------------------------------------------------

function renderPreview() {
  setTheme(values.theme);
  setColors(values.colors);
  paintColors(editMode);
  const blocks = $('swatch-blocks');
  blocks.innerHTML = '';
  for (const item of sampleApps) {
    const chip = el('div', 'swatch', item.app);
    paintBlock(chip, item.app);
    blocks.appendChild(chip);
  }
  renderTimeline();
  buildBars('swatch-bars', sampleApps, x => x.app, x => x.app);
}

/** A stretch of timeline built from the real .entry rules, for the AFK hatch. */
function renderTimeline() {
  const host = $('preview-timeline');
  host.innerHTML = '';
  let app = 0;
  for (const block of PREVIEW_BLOCKS) {
    const name = ((sampleApps[app] || {}).app) || '?';
    const div = el('div', 'entry' + (block.afk ? ' afk' : ''), block.afk ? '⏸ AFK' : name);
    div.style.top = block.top + 'px';
    div.style.height = block.height + 'px';
    if (!block.afk) {
      paintBlock(div, name);
      app++;
    }
    host.appendChild(div);
  }
}

/** Swap the preview's stand-in apps for the latest day's, once the log answers. */
async function loadSampleApps() {
  const host = $('preview-samples');
  showLoading(host, 'Loading your apps…');
  let note = 'Example apps — nothing tracked yet.';
  try {
    const dates = await fetchDates();
    if (dates.length) {
      const day = await fetchDay(dates[dates.length - 1]);
      const apps = ((day.summary || {}).top_apps || []).slice(0, PREVIEW_APPS);
      if (apps.length) {
        sampleApps = apps;
        note = `Your apps from ${day.date}.`;
      }
    }
  } catch (err) {
    console.warn('preview sample fetch failed:', err);
    note = 'Example apps — your log couldn’t be read.';
  }
  $('preview-source').textContent = note;
  renderPreview();
  hideLoading(host);
}

// --- Load / save -----------------------------------------------------------

function adopt(cfg) {
  values.theme = Object.assign({}, THEME_DEFAULTS, cfg.theme || {});
  values.dashboard = Object.assign({}, DASHBOARD_DEFAULTS, cfg.dashboard || {});
  // Unlike the other blocks, the colour defaults are read out of base.css
  // rather than declared in JS — see colorDefaults. The stored block is filtered
  // on the way in, so a value the renderer can't use shows up here as the colour
  // that is actually on screen rather than as itself.
  const defaults = colorDefaults();
  const stored = normalizeColors(cfg.colors);
  values.colors = {};
  for (const mode of COLOR_MODES) {
    values.colors[mode] = Object.assign({}, defaults[mode], stored[mode]);
  }
}

async function save() {
  setStatus('Saving…');
  try {
    adopt(await saveConfig(values));
    saved = snapshot();
    // Now that they're the real settings, they're worth opening the next page
    // with; the preview deliberately leaves the cache alone.
    setColors(values.colors);
    cachePaint(values.dashboard.mode);
    setStatus('Saved', 'ok');
  } catch (err) {
    console.error(err);
    setStatus(String(err.message || err), 'err');
  }
}

(async function init() {
  // Read the stylesheet's colours before anything paints over them.
  colorDefaults();
  showLoading($('fields'), 'Loading settings…');
  try {
    adopt(await fetchConfig());
  } catch (err) {
    console.warn('settings fetch failed, showing defaults:', err);
    adopt({});
  }
  saved = snapshot();
  // applyMode paints from colors.js's copy, which is still empty here; painting
  // that would strip preflight's cached colours off the page and show the
  // stylesheet's until something set them again.
  setColors(values.colors);
  editMode = applyMode(values.dashboard.mode, repaint);
  buildModeSwitch();
  buildFields();
  renderPreview();
  hideLoading($('fields'));
  // Not awaited: the log can take seconds to parse, and nothing on the page
  // but the preview's sample apps depends on it. They redraw when it answers.
  loadSampleApps();

  $('save').onclick = save;
  $('reset').onclick = () => {
    adopt({});
    noteMode(applyMode(values.dashboard.mode, repaint));
    buildModeSwitch();
    buildFields();
    renderPreview();
    markDirty();
  };
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key === 's') { e.preventDefault(); save(); }
  });
})();
