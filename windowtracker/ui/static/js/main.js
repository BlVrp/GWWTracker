import { fetchDates, fetchDay, fetchTheme } from './api.js';
import { buildBars } from './bars.js';
import { $ } from './dom.js';
import { fmtDuration } from './format.js';
import { setTheme } from './palette.js';
import { buildTimeline, resetZoom, zoomBy } from './timeline.js';

const REFRESH_MS = 60000; // auto-refresh records every minute
const TOP_APPS_SHOWN = 15;
const ZOOM_STEP = 1.25;
const WHEEL_ZOOM_STEP = 1.15;

let availableDates = [];
let currentDate = null;

async function loadDates() {
  availableDates = await fetchDates();
}

async function loadTheme() {
  try {
    setTheme(await fetchTheme());
  } catch (err) {
    console.warn('theme fetch failed, keeping defaults:', err);
  }
}

async function loadDay(date) {
  render(await fetchDay(date));
}

async function refresh() {
  // Re-fetch the date list (a new day may have appeared) and reload the
  // current day's records. Scroll and zoom are preserved across the rebuild.
  // The palette rides along so config edits land without reloading the page.
  const wasLatest = currentDate === availableDates[availableDates.length - 1];
  await Promise.all([loadTheme(), loadDates()]);
  if (!availableDates.length) return;
  if (wasLatest || !availableDates.includes(currentDate)) {
    setDate(availableDates[availableDates.length - 1]);
  } else {
    loadDay(currentDate);
  }
}

function render(data) {
  const s = data.summary || {};
  $('stat-active').textContent = fmtDuration(s.total_active || 0);
  $('stat-afk').textContent = fmtDuration(s.total_afk || 0);
  $('stat-tracked').textContent = fmtDuration((s.total_active || 0) + (s.total_afk || 0));
  buildTimeline(data.entries || []);
  buildBars('top-apps', (s.top_apps || []).slice(0, TOP_APPS_SHOWN), x => x.app, x => x.app);
  buildBars('top-windows', s.top_windows || [], x => x.window || '(no title)', x => x.app);
  updateNavButtons();
}

function updateNavButtons() {
  const idx = availableDates.indexOf(currentDate);
  $('prev').disabled = idx <= 0;
  $('next').disabled = idx === -1 || idx >= availableDates.length - 1;
}

function setDate(d) {
  if (!d) return;
  currentDate = d;
  $('date').value = d;
  loadDay(d);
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
  await Promise.all([loadTheme(), loadDates()]);
  if (!availableDates.length) {
    $('timeline').innerHTML = '<div class="empty" style="padding:40px 20px;">No data found in log</div>';
    return;
  }
  setDate(availableDates[availableDates.length - 1]);
  $('prev').onclick = () => shiftDate(-1);
  $('next').onclick = () => shiftDate(1);
  $('latest').onclick = () => setDate(availableDates[availableDates.length - 1]);
  $('date').onchange = e => {
    if (availableDates.includes(e.target.value)) setDate(e.target.value);
    else setDate(currentDate);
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

  // Auto-scroll timeline to first entry of the day
  setTimeout(() => {
    const first = document.querySelector('.entry');
    if (first) first.scrollIntoView({block: 'center'});
  }, 100);

  setInterval(refresh, REFRESH_MS);
})();
