/**
 * Expand a hex colour to a lowercase `#rrggbb`, or null if it isn't one.
 *
 * The single parser for user-typed colours: the palette's base, every interface
 * colour, and the settings page's validation all go through it, so what the
 * fields accept is exactly what the renderer accepts — `#rgb` included.
 */
export function normalizeHex(value) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value).trim());
  if (!m) return null;
  const s = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1];
  return '#' + s.toLowerCase();
}
