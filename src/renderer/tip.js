// Hints in the shell's own look, for everything that has a `title`. The attribute is taken off while the pointer
// is there, so that Windows' own hint stays away, and put back afterwards: other scripts need not know.
// A script can give an element more to show than one line:
//   el.tipView = { icon (an SVG from ICONS), name, sub, level (0-100), kind: 'good' | 'low' | 'live' | 'off' }
//
// The top bar is only as high as its buttons, so its hints (<html data-tips="below">) lie in a window of their own
// under it: opened by this page, it shares its process and is filled from here. The main process puts it in
// place and shows it.
(function () {
  const root = document.documentElement;
  const outside = root.dataset.tips === 'below';
  const DELAY_MS = 380, WARM_MS = 50; // WARM: one was on screen a moment ago
  const LINGER_MS = 110; // on the way to a neighbour it stays, and glides over
  const LEAVE_MS = 170;  // tip.css, plus a frame
  const GAP = 7, EDGE = 6;

  let over = null, title = '';        // what the pointer is on, and its title
  let shown = false, shownAt = -1e9;  // until when one was seen
  let turn = 0;
  let timer = null, leaveTimer = null, goneTimer = null;
  let box = null, tipWindow = null;
  const watch = new MutationObserver(() => {
    const t = over && over.getAttribute('title');
    if (!t) return;
    title = t;
    over.removeAttribute('title');
    watch.takeRecords();
    if (shown) show(); // its charge has changed, say
  });

  function place() {
    if (box && box.isConnected && (!outside || !tipWindow.closed)) return box;
    let doc = document;
    if (outside) {
      tipWindow = window.open('about:blank', 'tips ' + window.name);
      if (!tipWindow) return null;
      doc = tipWindow.document;
      for (const href of ['theme.css', 'tip.css']) {
        const l = doc.createElement('link');
        l.rel = 'stylesheet';
        l.href = new URL(href, location.href).href;
        doc.head.append(l);
      }
      doc.body.style.background = 'transparent';
    }
    box = doc.createElement('div');
    box.className = 'tip';
    doc.body.append(box);
    return box;
  }

  function content(doc) {
    const view = over.tipView;
    const make = (cls, text) => { const d = doc.createElement('div'); d.className = cls; if (text !== undefined) d.textContent = text; return d; };
    const inner = make('in');
    if (!view) { inner.append(make('plain', title)); return inner; }
    const rich = make('rich ' + (view.kind || ''));
    const ico = make('ico'), words = make('words');
    ico.innerHTML = view.icon;
    words.append(make('name', view.name));
    if (view.sub) words.append(make('sub', view.sub));
    rich.append(ico, words);
    if (view.level !== undefined) {
      const level = make('level'), fill = doc.createElement('i');
      fill.style.width = view.level + '%';
      level.append(fill);
      rich.append(make('num', view.level + '%'), level);
    }
    inner.append(rich);
    return inner;
  }

  async function show() {
    const mine = ++turn;
    if (!over || !over.isConnected || !over.getClientRects().length) return hide();
    if (!place()) return;
    clearTimeout(goneTimer);
    const doc = box.ownerDocument;
    if (outside) {
      for (const a of root.attributes) doc.documentElement.setAttribute(a.name, a.value); // the looks, the accent colour
      if (doc.fonts.status !== 'loaded' || [...doc.styleSheets].length < 2) await new Promise((r) => setTimeout(r, 60)); // the very first one
      if (!shown) await window.shellApi.tip(true);
      if (mine !== turn || !over) return;
    }
    const glide = shown;
    const inner = content(doc);
    if (glide) inner.classList.add('swap');
    if (!glide) box.classList.add('still');
    box.replaceChildren(inner);
    const W = innerWidth, H = outside ? 1e6 : innerHeight;
    const w = Math.ceil(inner.offsetWidth) + 2, h = Math.ceil(inner.offsetHeight) + 2;
    const r = over.getBoundingClientRect();
    const middle = r.left + r.width / 2;
    const x = Math.round(Math.max(EDGE, Math.min(W - w - EDGE, middle - w / 2)));
    let y = outside ? GAP : r.bottom + GAP;
    const above = y + h + EDGE > H && r.top - GAP - h >= EDGE;
    if (above) y = r.top - GAP - h;
    box.classList.toggle('above', above);
    Object.assign(box.style, { left: x + 'px', top: Math.round(y) + 'px', width: w + 'px', height: h + 'px' });
    box.style.setProperty('--tip-x', Math.round(middle - x) + 'px');
    if (!glide) { void box.offsetWidth; box.classList.remove('still'); }
    box.classList.add('on');
    shown = true;
  }

  function hide() {
    turn++;
    clearTimeout(timer);
    clearTimeout(leaveTimer);
    if (!shown) return;
    shown = false;
    shownAt = performance.now();
    box.classList.remove('on');
    clearTimeout(goneTimer);
    if (outside) goneTimer = setTimeout(() => window.shellApi.tip(false), LEAVE_MS);
  }

  function leave() {
    if (!over) return;
    watch.disconnect();
    if (!over.hasAttribute('title')) over.setAttribute('title', title);
    over = null;
    clearTimeout(timer);
    clearTimeout(leaveTimer);
    if (shown) leaveTimer = setTimeout(hide, LINGER_MS); else turn++;
  }
  function enter(el) {
    over = el;
    title = el.getAttribute('title');
    el.removeAttribute('title');
    watch.observe(el, { attributes: true, attributeFilter: ['title'] });
    clearTimeout(leaveTimer);
    clearTimeout(timer);
    if (outside) place(); // the first time it takes a moment
    timer = setTimeout(show, shown || performance.now() - shownAt < 400 ? WARM_MS : DELAY_MS);
  }

  document.addEventListener('mouseover', (e) => {
    if (over && over.contains(e.target)) return;
    const el = e.target.closest('[title]');
    if (over) leave();
    if (el && el.getAttribute('title')) enter(el);
  });
  root.addEventListener('mouseleave', leave);
  // A click is on its way: the hint has done its work, until the pointer comes back.
  // (Not where a click does nothing: data-tip-stays.)
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('[data-tip-stays]')) hide(); }, true);
  window.addEventListener('blur', () => { if (!outside) hide(); });
  window.hideTip = () => { leave(); hide(); };
})();
