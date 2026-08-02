// A blocking classic script in <head>, deliberately not a module: it has to run
// before first paint so a light desktop doesn't get a flash of the dark palette
// while the module graph and the settings fetch are still in flight.
//
// `auto` is the default and the only mode resolvable synchronously. An explicit
// light/dark choice arrives with the config a moment later and is applied by
// mode.js, which owns the real logic — this only picks the opening frame.
document.documentElement.dataset.theme =
  window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
