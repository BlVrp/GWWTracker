import { fetchConfig, fetchDates, fetchDay } from './api.js';
import { buildBars } from './bars.js';
import { cachePaint, setColors } from './colors.js';
import { getDashboard, setDashboard } from './config.js';
import { $ } from './dom.js';
import { fmtDuration } from './format.js';
import { activityMarker, hideLoading, showFailed, showLoading } from './loading.js';
import { applyMode } from './mode.js';
import { setTheme } from './palette.js';
import { buildTimeline, resetZoom, setDefaultZoom, zoomBy } from './timeline.js';

const ZOOM_STEP = 1.25;
const WHEEL_ZOOM_STEP = 1.15;

const view = $('day-view');
const stats = document.querySelector('.stats');
const background = activityMarker($('activity'));

let availableDates = [];
let currentDate = null;
let refreshTimer = null;
let refreshSeconds = null;
let lastDay = null;   // the response on screen, for redraws that need no fetch
let dayTicket = 0;

async function loadDates() {
  availableDates = await fetchDates();
}

async function loadConfig() {
  try {
    const cfg = await fetchConfig();
    setTheme(cfg.theme);
    setColors(cfg.colors);
    setDashboard(cfg.dashboard);
  } catch (err) {
    console.warn('settings fetch failed, keeping defaults:', err);
  }
  // Bar tints are baked into inline styles, so a desktop-driven swap has to
  // redraw the day rather than just repoint the CSS variables. The colours are
  // all the swap changed, so it redraws what is already here.
  applyMode(getDashboard().mode, () => lastDay && render(lastDay));
  cachePaint(getDashboard().mode);
  applyRefreshInterval();
}

/** Restart the poll timer only when the configured interval actually changed. */
function applyRefreshInterval() {
  const seconds = getDashboard().refreshSeconds;
  if (seconds === refreshSeconds) return;
  refreshSeconds = seconds;
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = seconds > 0 ? setInterval(refresh, seconds * 1000) : null;
}

/**
 * Fetch and draw one day, dimming the view until it arrives.
 *
 * Only the most recent call draws: stepping through days fires a request per
 * press, and a superseded one answering late would put the wrong day on
 * screen. That makes the latest call the only one that may clear the view's
 * loading state, too — an earlier one finishing doesn't mean the day shown is
 * the day asked for. A `quiet` load is the refresh tick re-reading the day
 * already on screen; it leaves that day readable and lights only the header
 * marker.
 */
async function loadDay(date, { quiet = false } = {}) {
  const ticket = ++dayTicket;
  if (!quiet) {
    showLoading(view, `Loading ${date}…`);
    stats.classList.add('stale');
  }
  try {
    const data = await (quiet ? background(fetchDay(date)) : fetchDay(date));
    if (ticket !== dayTicket) return;
    lastDay = data;
    render(data);
    hideLoading(view);
    stats.classList.remove('stale');
  } catch (err) {
    if (ticket !== dayTicket) return;
    console.error(err);
    showFailed(view, `Couldn't load ${date} — is the UI server running?`);
  }
}

async function refresh() {
  // Re-fetch the date list (a new day may have appeared) and reload the
  // current day's records. Scroll and zoom are preserved across the rebuild.
  // Settings ride along so an edit lands without reloading the page.
  const wasLatest = currentDate === availableDates[availableDates.length - 1];
  try {
    await background(Promise.all([loadConfig(), loadDates()]));
  } catch (err) {
    console.error(err);
    showFailed(view, 'Lost the UI server — retrying on the next refresh.');
    return;
  }
  if (!availableDates.length) return;
  const next = wasLatest || !availableDates.includes(currentDate)
    ? availableDates[availableDates.length - 1]
    : currentDate;
  // Rolling over to a new day is a change of view, so that one dims.
  setDate(next, { quiet: next === currentDate });
}

function render(data) {
  const s = data.summary || {};
  const dash = getDashboard();
  $('stat-active').textContent = fmtDuration(s.total_active || 0);
  $('stat-afk').textContent = fmtDuration(s.total_afk || 0);
  $('stat-tracked').textContent = fmtDuration((s.total_active || 0) + (s.total_afk || 0));
  // Hiding AFK only clears it off the timeline; it stays in the totals above,
  // which is the point of hiding it — the day still has to add up.
  const entries = data.entries || [];
  buildTimeline(dash.showAfk ? entries : entries.filter(e => e.status !== 'AFK'));
  buildBars('top-apps', (s.top_apps || []).slice(0, dash.topApps), x => x.app, x => x.app);
  buildBars('top-windows', s.top_windows || [], x => x.window || '(no title)', x => x.app);
  updateNavButtons();
}

function updateNavButtons() {
  const idx = availableDates.indexOf(currentDate);
  $('prev').disabled = idx <= 0;
  $('next').disabled = idx === -1 || idx >= availableDates.length - 1;
}

function setDate(d, options) {
  if (!d) return;
  currentDate = d;
  $('date').value = d;
  // Ahead of the data, so the arrows answer for the day being loaded.
  updateNavButtons();
  return loadDay(d, options);
}

function shiftDate(delta) {
  const idx = availableDates.indexOf(currentDate);
  if (idx === -1) return;
  const n = idx + delta;
  if (n < 0 || n >= availableDates.length) return;
  setDate(availableDates[n]);
}

document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (e.ctrlKey && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(ZOOM_STEP); }
  else if (e.ctrlKey && e.key === '-') { e.preventDefault(); zoomBy(1 / ZOOM_STEP); }
  else if (e.ctrlKey && e.key === '0') { e.preventDefault(); resetZoom(); }
  else if (e.key === 'ArrowLeft') shiftDate(-1);
  else if (e.key === 'ArrowRight') shiftDate(1);
});

(async function init() {
  // The empty hour grid, dimmed, is the shape the day is about to fill.
  buildTimeline([]);
  showLoading(view, 'Loading…');
  // Wired before the first load rather than after it, so the controls aren't
  // dead for however long that takes; each one no-ops until dates exist.
  $('prev').onclick = () => shiftDate(-1);
  $('next').onclick = () => shiftDate(1);
  $('latest').onclick = () => setDate(availableDates[availableDates.length - 1]);
  $('date').onchange = e => {
    if (availableDates.includes(e.target.value)) setDate(e.target.value);
    else e.target.value = currentDate || '';
  };
  $('zoom-in').onclick = () => zoomBy(ZOOM_STEP);
  $('zoom-out').onclick = () => zoomBy(1 / ZOOM_STEP);
  $('zoom-reset').onclick = () => resetZoom();

  const panel = document.querySelector('.timeline-panel');
  panel.addEventListener('wheel', e => {
    if (e.ctrlKey) {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP, e.clientY);
    }
  }, { passive: false });

  try {
    await Promise.all([loadConfig(), loadDates()]);
  } catch (err) {
    console.error(err);
    showFailed(view, "Couldn't reach the UI server.");
    return;
  }
  setDefaultZoom(getDashboard().zoom);
  resetZoom();
  if (!availableDates.length) {
    hideLoading(view);
    $('timeline').innerHTML = '<div class="empty" style="padding:40px 20px;">No data found in log</div>';
    return;
  }
  await setDate(availableDates[availableDates.length - 1]);

  // Open on the first entry of the day rather than on midnight.
  const first = document.querySelector('.entry');
  if (first) first.scrollIntoView({block: 'center'});
})();
