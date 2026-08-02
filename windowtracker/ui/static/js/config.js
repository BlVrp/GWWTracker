// Dashboard behaviour knobs, and the bounds every numeric setting is clamped
// to. These live next to the palette's defaults rather than in Python so that
// ui.json stays a document the server only has to move around — see
// palette.js for the same arrangement on the colour side.

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 30;

// 'auto' follows the desktop's prefers-color-scheme; see mode.js.
export const MODES = ['auto', 'dark', 'light'];

export const DASHBOARD_DEFAULTS = {
  mode: 'auto',
  refreshSeconds: 60,
  zoom: 3,
  topApps: 15,
  showAfk: true,
};

export function normalizeDashboard(raw) {
  const src = Object.assign({}, DASHBOARD_DEFAULTS, raw || {});
  const num = (v, fb, lo, hi) =>
    typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb;
  return {
    mode: MODES.includes(src.mode) ? src.mode : DASHBOARD_DEFAULTS.mode,
    // 0 is meaningful here: it turns auto-refresh off rather than falling back.
    refreshSeconds: Math.round(num(src.refreshSeconds, DASHBOARD_DEFAULTS.refreshSeconds, 0, 3600)),
    zoom: num(src.zoom, DASHBOARD_DEFAULTS.zoom, ZOOM_MIN, ZOOM_MAX),
    topApps: Math.round(num(src.topApps, DASHBOARD_DEFAULTS.topApps, 1, 50)),
    showAfk: typeof src.showAfk === 'boolean' ? src.showAfk : DASHBOARD_DEFAULTS.showAfk,
  };
}

let dashboard = normalizeDashboard();

export const setDashboard = raw => { dashboard = normalizeDashboard(raw); };
export const getDashboard = () => dashboard;
