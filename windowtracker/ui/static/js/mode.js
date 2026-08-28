import { paintColors } from './colors.js';
import { setSurface } from './palette.js';

const media = window.matchMedia('(prefers-color-scheme: light)');
let watcher = null;

/**
 * Paint the page light or dark, resolving 'auto' against the desktop.
 *
 * `onSystemChange` fires only when the desktop's own preference flips while in
 * auto — never on the initial paint. Callers use it to redraw anything whose
 * colour was burned into an inline style, which the CSS swap alone can't reach.
 */
export function applyMode(mode, onSystemChange) {
  // Only auto tracks the desktop. Dropping the old listener on every call keeps
  // an explicit choice from being overwritten later by a GNOME theme switch,
  // and stops the dashboard's refresh tick from stacking up subscriptions.
  if (watcher) {
    media.removeEventListener('change', watcher);
    watcher = null;
  }
  const paint = () => {
    const resolved = mode === 'auto' ? (media.matches ? 'light' : 'dark') : mode;
    document.documentElement.dataset.theme = resolved;
    setSurface(resolved);
    // The interface colours are per mode too, so they swap with the stylesheet.
    paintColors(resolved);
    return resolved;
  };
  if (mode === 'auto') {
    watcher = () => { paint(); if (onSystemChange) onSystemChange(); };
    media.addEventListener('change', watcher);
  }
  return paint();
}
