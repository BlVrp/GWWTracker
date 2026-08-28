// A blocking classic script in <head>, deliberately not a module: it has to run
// before first paint so a light desktop — or a customised interface — doesn't
// get a flash of the stylesheet's dark defaults while the module graph and the
// settings fetch are still in flight.
//
// It only picks the opening frame, from the copy js/colors.js leaves in
// localStorage; mode.js and colors.js own the real logic and repaint a moment
// later once the config actually arrives. Nothing here may throw: a missing,
// stale, or corrupt cache just means the frame is drawn from the stylesheet,
// which is what happened before the cache existed.
(function () {
  let cache = null;
  try { cache = JSON.parse(localStorage.getItem('wt-paint')); } catch (err) { /* ignore */ }
  const mode = cache && cache.mode;
  // 'auto' is the default, and the only mode resolvable without the config.
  const resolved = mode === 'dark' || mode === 'light' ? mode
    : (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  document.documentElement.dataset.theme = resolved;

  const vars = cache && cache.vars && cache.vars[resolved];
  if (!Array.isArray(vars)) return;
  for (const pair of vars) {
    if (Array.isArray(pair) && String(pair[0]).startsWith('--') && typeof pair[1] === 'string') {
      document.documentElement.style.setProperty(pair[0], pair[1]);
    }
  }
})();
