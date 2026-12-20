// Loading states for regions that wait on the server — see css/loading.css for
// how they look, and for the grace period that keeps a fast answer from
// flashing a spinner. Callers can therefore mark every load, not only the ones
// they expect to be slow: the stylesheet decides whether it was worth showing.

import { el } from './dom.js';

function loaderOf(host) {
  let loader = host.querySelector(':scope > .loader');
  if (!loader) {
    loader = el('div', 'loader');
    const card = el('div', 'loader-card');
    card.appendChild(el('span', 'spinner'));
    card.appendChild(el('span', 'loader-text'));
    loader.appendChild(card);
    host.classList.add('busy-host');
    host.appendChild(loader);
  }
  return loader;
}

function setState(host, state, caption) {
  loaderOf(host).querySelector('.loader-text').textContent = caption || '';
  host.classList.toggle('is-loading', state === 'loading');
  host.classList.toggle('is-failed', state === 'failed');
  if (state === 'loading') host.setAttribute('aria-busy', 'true');
  else host.removeAttribute('aria-busy');
}

/** Dim `host` and caption it while its data is on the way. */
export const showLoading = (host, caption) => setState(host, 'loading', caption);

/** Keep `host` dimmed, with `message` where the spinner was. */
export const showFailed = (host, message) => setState(host, 'failed', message);

export const hideLoading = host => setState(host, null);

/**
 * Light a marker while any of the promises passed through it is unsettled.
 *
 * Counted rather than toggled, so two overlapping background loads don't have
 * the first one to finish switch the marker off under the second.
 */
export function activityMarker(node) {
  let pending = 0;
  return promise => {
    node.classList.add('active');
    pending++;
    const settle = () => { if (--pending === 0) node.classList.remove('active'); };
    promise.then(settle, settle);
    return promise;
  };
}
