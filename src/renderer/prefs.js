// The user's customisation (Gnomish Center, prefs.json), applied to this page and kept current:
// the accent colour, the looks, the shell's own animations on/off. window.PREFS holds the values; a 'prefs'
// event on window tells the page's own script when they change.
(function () {
  const api = window.shellApi;
  const root = document.documentElement;
  window.PREFS = window.PREFS || {};
  function apply(p) {
    if (!p) return;
    window.PREFS = p;
    if (window.TEXTS) TEXTS.set(p.language);
    root.style.setProperty('--accent', p.accentColor);
    root.style.setProperty('--accent-hover', p.accentHover);
    root.classList.toggle('no-motion', !p.animations);
    // Looks chosen from a few: theme.css and the page's own styles have the rules.
    root.dataset.bar = p.barStyle;
    root.dataset.menus = p.menuStyle;
    root.dataset.overview = p.overviewStyle;
    root.dataset.clock = p.clockPosition;
    window.dispatchEvent(new CustomEvent('prefs', { detail: p }));
  }
  api.getPrefs().then(apply).catch(() => {});
  api.on('prefs:changed', apply);
})();
