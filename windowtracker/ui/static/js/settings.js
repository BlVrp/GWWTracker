import { fetchConfig, fetchDates, fetchDay, saveConfig } from './api.js';
import { buildBars } from './bars.js';
import { DASHBOARD_DEFAULTS, MODES, ZOOM_MAX, ZOOM_MIN } from './config.js';
import { $, el } from './dom.js';
import { applyMode } from './mode.js';
import {
  PRESETS, SCHEMES, TEXT_FLIP_L, THEME_DEFAULTS, appTone, baseHue, setTheme, toneCss,
} from './palette.js';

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

// Every knob the page owns, in display order. The palette's own defaults and
// bounds come from palette.js / config.js so this table never restates them.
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

const DEFAULTS = { theme: THEME_DEFAULTS, dashboard: DASHBOARD_DEFAULTS };

let values = { theme: {}, dashboard: {} };
let saved = '';
let sampleApps = FALLBACK_APPS;

const snapshot = () => JSON.stringify(values);

function setStatus(text, cls = '') {
  const s = $('status');
  s.textContent = text;
  s.className = 'status ' + cls;
}

function markDirty() {
  setStatus(snapshot() === saved ? '' : 'Unsaved changes');
}

function change(field, value) {
  values[field.block][field.key] = value;
  // Repaint this page too, so the choice is visible before it's even saved.
  if (field.key === 'mode') applyMode(value, renderPreview);
  renderPreview();
  markDirty();
}

// --- Controls --------------------------------------------------------------

function makeControl(field, readout) {
  const id = 'f-' + field.key;
  const current = values[field.block][field.key];

  if (field.type === 'range') {
    const input = el('input');
    Object.assign(input, { id, type: 'range', min: field.min, max: field.max, step: field.step });
    input.value = current;
    const show = v => { readout.textContent = field.format ? field.format(v) : String(v); };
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
    text.setAttribute('aria-label', 'Base colour hex');
    const sync = hex => {
      // baseHue is the same parser the palette uses, so the field accepts
      // exactly what the renderer will accept — #rgb included.
      const ok = baseHue(hex) !== null;
      text.classList.toggle('invalid', !ok);
      if (ok) picker.value = normalizeHex(hex);
      readout.textContent = ok ? '' : 'invalid';
      return ok;
    };
    picker.value = normalizeHex(current);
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

const normalizeHex = hex => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return '#000000';
  const s = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1];
  return '#' + s.toLowerCase();
};

function buildFields() {
  for (const block of ['theme', 'dashboard']) {
    const host = $('fields-' + block);
    host.innerHTML = '';
    for (const field of FIELDS.filter(f => f.block === block)) {
      const row = el('div', 'field');
      const label = el('label', null, field.label);
      label.htmlFor = 'f-' + field.key;
      const readout = el('div', 'readout');
      row.appendChild(label);
      row.appendChild(makeControl(field, readout));
      row.appendChild(readout);
      row.appendChild(el('div', 'hint', field.hint));
      host.appendChild(row);
    }
  }
}

// --- Preview ---------------------------------------------------------------

function renderPreview() {
  setTheme(values.theme);
  const blocks = $('swatch-blocks');
  blocks.innerHTML = '';
  for (const item of sampleApps) {
    const tone = appTone(item.app);
    const chip = el('div', 'swatch', item.app);
    chip.style.background = toneCss(tone);
    // Same flip the timeline uses; a light preset would otherwise be unreadable.
    if (tone.l > TEXT_FLIP_L) chip.style.color = 'rgba(0,0,0,0.85)';
    blocks.appendChild(chip);
  }
  buildBars('swatch-bars', sampleApps, x => x.app, x => x.app);
}

async function loadSampleApps() {
  try {
    const dates = await fetchDates();
    if (dates.length) {
      const day = await fetchDay(dates[dates.length - 1]);
      const apps = ((day.summary || {}).top_apps || []).slice(0, PREVIEW_APPS);
      if (apps.length) {
        sampleApps = apps;
        $('preview-source').textContent = `Your apps from ${day.date}.`;
        return;
      }
    }
  } catch (err) {
    console.warn('preview sample fetch failed:', err);
  }
  $('preview-source').textContent = 'Example apps — nothing tracked yet.';
}

// --- Load / save -----------------------------------------------------------

function adopt(cfg) {
  for (const block of ['theme', 'dashboard']) {
    values[block] = Object.assign({}, DEFAULTS[block], cfg[block] || {});
  }
}

async function save() {
  setStatus('Saving…');
  try {
    adopt(await saveConfig(values));
    saved = snapshot();
    setStatus('Saved', 'ok');
  } catch (err) {
    console.error(err);
    setStatus(String(err.message || err), 'err');
  }
}

(async function init() {
  try {
    adopt(await fetchConfig());
  } catch (err) {
    console.warn('settings fetch failed, showing defaults:', err);
    adopt({});
  }
  saved = snapshot();
  applyMode(values.dashboard.mode, renderPreview);
  await loadSampleApps();
  buildFields();
  renderPreview();

  $('save').onclick = save;
  $('reset').onclick = () => {
    adopt({});
    applyMode(values.dashboard.mode, renderPreview);
    buildFields();
    renderPreview();
    markDirty();
  };
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key === 's') { e.preventDefault(); save(); }
  });
})();
