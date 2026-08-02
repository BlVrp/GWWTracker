import { ZOOM_MAX, ZOOM_MIN, DASHBOARD_DEFAULTS } from './config.js';
import { $, el, escapeHtml } from './dom.js';
import { fmtDuration, fmtTime } from './format.js';
import { appTone, toneCss, TEXT_FLIP_L } from './palette.js';

let pxPerMin = DASHBOARD_DEFAULTS.zoom;   // 3 px/min is a 180px hour column
let defaultPxPerMin = pxPerMin;           // what the 1× button returns to
let lastEntries = [];

function computeColumns(entries) {
  // Greedy interval colouring: walk entries in time order, group each run of
  // mutually-overlapping entries into a cluster, and assign every entry the
  // first column whose previous entry has already ended. Returns a Map from
  // entry -> {index, count} where count is the cluster's column total.
  const layout = new Map();
  const sorted = entries.slice().sort((a, b) =>
    a.start_sec - b.start_sec || a.end_sec - b.end_sec);
  let cluster = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    if (!cluster.length) return;
    const colEnds = [];  // running end_sec per column
    for (const e of cluster) {
      let idx = colEnds.findIndex(end => end <= e.start_sec);
      if (idx === -1) idx = colEnds.length;
      colEnds[idx] = e.end_sec;
      layout.set(e, { index: idx });
    }
    for (const e of cluster) layout.get(e).count = colEnds.length;
    cluster = [];
  };
  for (const e of sorted) {
    if (e.start_sec >= clusterEnd) { flush(); clusterEnd = e.end_sec; }
    else clusterEnd = Math.max(clusterEnd, e.end_sec);
    cluster.push(e);
  }
  flush();
  return layout;
}

export function buildTimeline(entries) {
  lastEntries = entries;
  const tl = $('timeline');
  tl.innerHTML = '';
  const rowHeight = 60 * pxPerMin;
  for (let h = 0; h < 24; h++) {
    const row = el('div', 'hour-row');
    row.style.height = rowHeight + 'px';
    row.appendChild(el('div', 'hour-label', String(h).padStart(2,'0') + ':00'));
    tl.appendChild(row);
  }
  // Entries can overlap in time — an AFK block is backdated to when input
  // stopped (now - idle_time), so it often starts before a neighbouring entry
  // ends. Absolutely-positioned blocks are painted in start order, so without
  // this a later block would cover and hide most of an earlier one (the covered
  // block only revealed its true height on hover, via the z-index bump). Lay
  // each cluster of mutually-overlapping entries out in side-by-side columns
  // like a calendar; non-overlapping entries keep the full width.
  const layout = computeColumns(entries);

  for (const e of entries) {
    const div = el('div', 'entry' + (e.status === 'AFK' ? ' afk' : ''));
    const top = (e.start_sec / 60) * pxPerMin;
    const height = Math.max(2, ((e.end_sec - e.start_sec) / 60) * pxPerMin);
    div.style.top = top + 'px';
    div.style.height = height + 'px';
    const col = layout.get(e);
    if (col && col.count > 1) {
      div.style.left = (col.index / col.count * 100) + '%';
      div.style.width = (100 / col.count) + '%';
      div.style.right = 'auto';
    }
    if (e.status !== 'AFK') {
      const tone = appTone(e.app || '?');
      div.style.background = toneCss(tone);
      // .entry's white label only holds up on the darker half of the range,
      // which the lighter presets leave entirely.
      if (tone.l > TEXT_FLIP_L) div.style.color = 'rgba(0,0,0,0.85)';
    }
    if (height > 12) {
      div.textContent = (e.status === 'AFK' ? '⏸ AFK' : (e.app || '?'))
        + (height > 22 ? '  •  ' + (e.window || '') : '');
    }
    div.addEventListener('mouseenter', ev => showPopup(ev, e));
    div.addEventListener('mousemove', positionPopup);
    div.addEventListener('mouseleave', hidePopup);
    tl.appendChild(div);
  }
}

/** Set the zoom the page opens at, and that the 1× button returns to. */
export function setDefaultZoom(px) {
  defaultPxPerMin = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, px));
}

export function setZoom(newPx, anchorClientY) {
  newPx = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, newPx));
  if (newPx === pxPerMin) return;
  const panel = document.querySelector('.timeline-panel');
  const rect = panel.getBoundingClientRect();
  const anchor = anchorClientY != null ? (anchorClientY - rect.top) : rect.height / 2;
  const minuteAtAnchor = (panel.scrollTop + anchor) / pxPerMin;
  pxPerMin = newPx;
  buildTimeline(lastEntries);
  panel.scrollTop = minuteAtAnchor * pxPerMin - anchor;
}

export const zoomBy = (factor, anchorClientY) => setZoom(pxPerMin * factor, anchorClientY);
export const resetZoom = () => setZoom(defaultPxPerMin);

function showPopup(ev, e) {
  const p = $('popup');
  p.innerHTML = `
    <div class="pp-app">${e.status === 'AFK' ? '⏸ AFK' : escapeHtml(e.app || '?')}</div>
    <div class="pp-window">${escapeHtml(e.window || '')}</div>
    <div class="pp-time">${fmtTime(e.start_sec)} → ${fmtTime(e.end_sec)} • ${fmtDuration(e.duration_sec)}</div>
  `;
  p.style.display = 'block';
  positionPopup(ev);
}

function positionPopup(ev) {
  const p = $('popup');
  const w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = Math.min(ev.clientX + 14, window.innerWidth - w - 8) + 'px';
  p.style.top = Math.min(ev.clientY + 14, window.innerHeight - h - 8) + 'px';
}

function hidePopup() { $('popup').style.display = 'none'; }
