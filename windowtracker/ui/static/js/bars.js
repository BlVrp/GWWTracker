import { $, el } from './dom.js';
import { fmtDuration } from './format.js';
import { appColor, getTheme } from './palette.js';

export function buildBars(containerId, items, getLabel, getColorKey) {
  const c = $(containerId);
  c.innerHTML = '';
  if (!items.length) {
    c.innerHTML = '<div class="empty">No data</div>';
    return;
  }
  const max = items[0].seconds;
  for (const item of items) {
    const row = el('div', 'bar-row');
    const wrap = el('div', 'label-wrap');
    const bar = el('div', 'bar');
    bar.style.width = (item.seconds / max * 100) + '%';
    const key = getColorKey(item);
    bar.style.background = appColor(key, getTheme().barAlpha);
    bar.style.borderLeft = '2px solid ' + appColor(key);
    const lbl = el('div', 'label', getLabel(item));
    lbl.title = getLabel(item);
    wrap.appendChild(bar);
    wrap.appendChild(lbl);
    row.appendChild(wrap);
    row.appendChild(el('div', 'duration', fmtDuration(item.seconds)));
    c.appendChild(row);
  }
}
