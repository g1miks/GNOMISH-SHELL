const api = window.shellApi;
const $ = (s) => document.querySelector(s);
const body = document.body;
const BAR_H = 0; // the overview window already starts below the top bar

const state = {
  open: false,
  mode: 'windows',          // windows | apps | search
  modeBeforeSearch: 'windows',
  windows: [],              // [{hwnd,title,exe,minimized,icon}] topmost first; of the workspace on screen
  all: [],                  // of every workspace (w.desk: which)
  desks: null,              // { ids, current }; null: no workspaces
  thumbs: {},               // hwnd -> {url,w,h}
  catalog: [],
  favorites: [],
  page: 0,
  pages: [],                // arrays of apps per page
  cols: 6,
  selected: -1,
  results: [],
};
let geom = null;
const SIDE_GAP = 34; // between the workspace on screen and its neighbours
const byId = new Map();
const byExe = new Map();

// ================================================================ icons (lazy, cached, 4 at a time)
// Icons are requested at the exact size they are drawn (CSS size x screen scale) and resized
// once, with a high-quality filter, by the main process: no blurry browser downscaling.
const DPR = window.devicePixelRatio || 1;
const GRID_ICON = Math.round(72 * DPR);   // search results
// Sizes chosen in Gnomish Center.
const DOCK = { small: 40, medium: 50, large: 60 };
const GRID = {
  small: { icon: 56, w: 124, h: 122, cols: 10, rows: 6 },
  medium: { icon: 72, w: 152, h: 142, cols: 8, rows: 5 },
  large: { icon: 92, w: 184, h: 168, cols: 7, rows: 4 },
};
const dockSize = () => DOCK[window.PREFS && window.PREFS.dockSize] || DOCK.medium;
const gridSize = () => GRID[window.PREFS && window.PREFS.gridSize] || GRID.medium;
const dashIcon = () => Math.round(dockSize() * 1.52 * DPR); // it swells to ~1.5 under the cursor
const gridIcon = () => Math.round(gridSize().icon * DPR);
const iconCache = new Map();              // "id@px" -> data URL | null
const iconWaits = new Map();
const iconFailed = new Map();             // "id@px" -> when: asked again a minute later (the file may have been busy)
const ICON_AGAIN_MS = 60000;
const iconQueue = [];
let iconActive = 0;

function requestIcon(id, px = GRID_ICON) {
  const key = id + '@' + px;
  if (iconCache.has(key)) return Promise.resolve(iconCache.get(key));
  if (iconWaits.has(key)) return iconWaits.get(key);
  if (Date.now() - (iconFailed.get(key) || 0) < ICON_AGAIN_MS) return Promise.resolve(null);
  const p = new Promise((resolve) => { iconQueue.push({ id, px, key, resolve }); pumpIcons(); });
  iconWaits.set(key, p);
  return p;
}
function pumpIcons() {
  while (iconActive < 4 && iconQueue.length) {
    const { id, px, key, resolve } = iconQueue.shift();
    iconActive++;
    api.appIcon(id, px).catch(() => null).then((url) => {
      iconActive--;
      if (url) { iconCache.set(key, url); iconFailed.delete(key); } else iconFailed.set(key, Date.now());
      iconWaits.delete(key);
      if (url) document.querySelectorAll('[data-icon-key]').forEach((el) => { if (el.dataset.iconKey === key) { setIconImg(el, url); if (state.open) comeIn(el.firstChild, 'none', 200); } });
      resolve(url);
      pumpIcons();
    });
  }
}
// Something comes into sight, once. Not a CSS animation: those start over each time the page wakes from its sleep (see
// sleepSoon), and with the app list seen once, a hundred of them ran unseen in every opening of the overview.
const EASE_OUT = 'cubic-bezier(0.2, 0.9, 0.3, 1)'; // theme.css: --ease-out
function comeIn(el, from, duration, delay = 0) {
  if (reduceMotion.matches) return null;
  return el.animate({ opacity: [0, 1], transform: [from, 'none'] }, { duration, delay, easing: EASE_OUT, fill: 'backwards' });
}
// (Those that are left: done once, they are over.)
document.addEventListener('animationend', (e) => e.target.classList.remove('appear'));
function setIconImg(el, url) {
  el.textContent = '';
  const img = document.createElement('img');
  img.src = url;
  img.draggable = false;
  el.appendChild(img);
}
// An icon slot: the real icon when known, otherwise a lettered tile that is swapped once it loads.
function iconSlot(id, name, directUrl, px = GRID_ICON) {
  const el = document.createElement('span');
  el.className = 'ic';
  const key = id + '@' + px;
  const url = directUrl || (id && iconCache.get(key));
  if (url) { setIconImg(el, url); return el; }
  const fb = document.createElement('span');
  fb.className = 'fallback';
  fb.textContent = (name || '?').trim().charAt(0).toUpperCase();
  el.appendChild(fb);
  if (id) { el.dataset.iconKey = key; requestIcon(id, px); }
  return el;
}

// ================================================================ geometry
function geometry() {
  const W = innerWidth, H = innerHeight;
  const underSearch = BAR_H + 14 + 36 + 22;
  const strip = state.desks ? { y: underSearch - 6, h: Math.round(H * 0.088) } : null; // the workspaces
  const stageTop = strip ? strip.y + strip.h + 20 : underSearch;
  const stageH = H - stageTop - (14 + dockSize() + 30 + 22); // the dock: an icon and 15 px on each side of it
  const aspect = W / H;
  let wh = stageH, ww = wh * aspect;
  if (ww > W * 0.9) { ww = W * 0.9; wh = ww / aspect; }
  const big = { x: (W - ww) / 2, y: 0, w: ww, h: wh };
  // Over the app list: where the strip was. Large, but never at the cost of a row of apps.
  const y = underSearch - stageTop, cell = gridSize();
  const least = Math.max(70, Math.round(stageH * 0.15));
  const rows = Math.max(2, Math.min(cell.rows, Math.floor((stageH - least - 26 - 40) / cell.h)));
  const smallH = Math.max(least, Math.min(Math.round(stageH * 0.225), stageH - y - 26 - 34 - 24 - rows * cell.h)); // the gap, the dots, some air
  const s = smallH / wh;
  const small = { x: (W - ww * s) / 2, y, w: ww * s, h: smallH, s };
  return { W, H, stageTop, stageH, strip, big, small, rows };
}

function applyGeometry() {
  geom = geometry();
  const st = $('#stage');
  st.style.top = geom.stageTop + 'px';
  st.style.height = geom.stageH + 'px';
  const ws = $('#workspace');
  Object.assign(ws.style, { left: geom.big.x + 'px', top: '0px', width: geom.big.w + 'px', height: geom.big.h + 'px' });
  const grid = $('#app-grid');
  const gridTop = geom.small.y + geom.small.h + 26;
  grid.style.top = gridTop + 'px';
  grid.style.height = geom.stageH - gridTop + 'px';
  body.classList.toggle('desks', !!geom.strip);
  ws.style.setProperty('--ws-gap', SIDE_GAP + 'px');
  ws.style.setProperty('--small', geom.small.s);
  if (geom.strip) Object.assign($('#strip').style, { top: geom.strip.y + 'px', height: geom.strip.h + 'px' });
  if (typeof layoutStill === 'function') layoutStill();
}

// Over the app list the workspace on screen and its neighbours stand in the middle as one row: at either end of it there
// is a neighbour on one side only, and the card moves half a step to the other. slid: seen from the one before (slideTo).
function smallTransform(id, slid = 0) {
  const { big, small } = geom;
  const ids = state.desks ? state.desks.ids : [id], at = ids.indexOf(id);
  const lean = (at > 0 ? 1 : 0) - (at < ids.length - 1 ? 1 : 0);
  const x = small.x - big.x + (lean / 2 - slid) * (small.w + SIDE_GAP * small.s);
  return `translate(${x}px, ${small.y}px) scale(${small.s})`;
}
function setWorkspaceTransform(kind) {
  const ws = $('#workspace');
  const { big } = geom;
  if (kind === 'full') {
    const k = geom.W / big.w;
    ws.style.transform = `translate(${-big.x}px, ${-geom.stageTop}px) scale(${k})`;
  } else if (kind === 'small') {
    ws.style.transform = smallTransform(state.desks && state.desks.current);
  } else {
    ws.style.transform = 'none';
  }
}

// ================================================================ modes
function setMode(mode) {
  if (sliding && mode !== 'windows') sliding.land();
  if (mode !== 'windows' && drag) endDrag();
  if (mode !== state.mode) closeMenu();
  if (mode === 'search' && state.mode !== 'search') state.modeBeforeSearch = state.mode;
  if (state.open && mode !== state.mode && typeof sampleFrames === 'function') sampleFrames(`mode ${state.mode}->${mode}`, 900);
  state.mode = mode;
  body.classList.toggle('mode-windows', mode === 'windows');
  body.classList.toggle('mode-apps', mode === 'apps');
  body.classList.toggle('mode-search', mode === 'search');
  if (!body.classList.contains('pre-open') && !body.classList.contains('closing')) {
    setWorkspaceTransform(mode === 'apps' ? 'small' : 'normal');
  }
  if (mode === 'apps') {
    if (!state.pages.length) renderGrid();
    goPage(0);
    if (!body.classList.contains('pre-open')) animateGridPage();
    farewellSoon(750); // once the icons have risen
  }
  state.selected = mode === 'search' ? 0 : -1;
  renderSelection();
  if (mode === 'windows' && body.classList.contains('settled')) settleSoon(); // opened with the app grid: the previews come alive now
}

// ================================================================ windows
// The window's own shape (known the moment the overview opens and the same as its picture's), so
// previews arriving a little later do not change the layout while everything is still flying in.
// A minimized window has no rect: its last picture decides.
function aspectOf(w) {
  const t = state.thumbs[w.hwnd];
  const a = w.rect ? w.rect.w / w.rect.h : t ? t.w / t.h : 1.6;
  return Number.isFinite(a) && a > 0 ? Math.max(0.45, Math.min(3, a)) : 1.6;
}

function layoutWindows(items, W, H) {
  const n = items.length;
  const out = new Map();
  if (!n) return out;
  const pad = Math.max(24, W * 0.035), gapX = 34, gapY = 72;
  let best = null;
  for (let rows = 1; rows <= n; rows++) {
    const per = Math.ceil(n / rows);
    const rowsArr = [];
    for (let i = 0; i < n; i += per) rowsArr.push(items.slice(i, i + per));
    if (rowsArr.length !== rows) continue;
    let h = (H - 2 * pad - (rows - 1) * gapY) / rows;
    for (const r of rowsArr) {
      const sumA = r.reduce((s, it) => s + it.aspect, 0);
      h = Math.min(h, (W - 2 * pad - (r.length - 1) * gapX) / sumA);
    }
    h = Math.min(h, H * 0.62);
    if (!best || h > best.h + 0.5) best = { h, rowsArr };
  }
  const { h, rowsArr } = best;
  const totalH = rowsArr.length * h + (rowsArr.length - 1) * gapY;
  let y = (H - totalH) / 2 - 12;
  for (const r of rowsArr) {
    const rowW = r.reduce((s, it) => s + it.aspect * h, 0) + (r.length - 1) * gapX;
    let x = (W - rowW) / 2;
    for (const it of r) {
      const w = it.aspect * h;
      out.set(it.hwnd, { x, y, w, h });
      x += w + gapX;
    }
    y += h + gapY;
  }
  return out;
}

function makeWin(w) {
  const el = document.createElement('div');
  el.className = 'win';
  el.dataset.hwnd = w.hwnd;
  el.innerHTML = '<div class="frame"></div><img class="appicon" draggable="false"><div class="title"></div><button class="close" data-t-label="close"></button>';
  el.querySelector('.close').setAttribute('aria-label', tr('close'));
  el.querySelector('.close').innerHTML = ICONS.close;
  el.addEventListener('click', (e) => {
    if (e.target.closest('.close')) { e.stopPropagation(); closeWin(w.hwnd); return; }
    api.activateWindow(w.hwnd);
  });
  el.addEventListener('pointerdown', (e) => onWinPointerDown(e, el));
  el.addEventListener('auxclick', (e) => { if (e.button === 1) closeWin(w.hwnd); });
  el.addEventListener('mouseenter', () => { state.selected = -1; renderSelection(); });
  return el;
}

function updateWin(el, w) {
  const frame = el.querySelector('.frame');
  const t = state.thumbs[w.hwnd];
  // Minimized windows show their last captured frame when there is one.
  const want = t ? 'thumb' : 'ph';
  if (want === 'thumb' && frame.dataset.kind === 'thumb') {
    // Fresher picture for a window that already shows one: decode it off-screen, then swap
    // the source in place — no removal, no fade, so the preview never blinks.
    if (frame.dataset.src !== t.url) {
      const url = t.url;
      frame.dataset.src = url;
      const pre = new Image();
      pre.src = url;
      pre.decode().catch(() => {}).then(() => {
        const img = frame.querySelector('img.thumb');
        if (img && frame.dataset.src === url) img.src = url;
      });
    }
  } else if (frame.dataset.kind !== want) {
    if (want === 'thumb') {
      const img = document.createElement('img');
      img.className = 'thumb';
      img.src = t.url;
      img.draggable = false;
      frame.dataset.src = t.url;
      frame.dataset.kind = want;
      const put = () => {
        if (img.isConnected || frame.dataset.kind !== 'thumb') return;
        if (frame.dataset.src !== t.url) img.src = frame.dataset.src; // a newer one came meanwhile
        // Fades in only when it replaces a placeholder after the overview is already open; the
        // placeholder stays under it until then (no see-through moment). Not a CSS animation: that one ran again
        // whenever the preview was moved to another card, so all of them blinked after each change of workspace.
        const late = !!el.dataset.shown;
        const others = () => [...frame.children].filter((c) => c !== img && !c.classList.contains('live') && !c.classList.contains('front'));
        for (const c of others()) c.classList.add('under');
        frame.appendChild(img);
        if (late) { comeIn(img, 'none', 220); setTimeout(() => { for (const c of others()) c.remove(); }, 260); }
        else for (const c of others()) c.remove();
      };
      // Decoded off the page's thread first: a big picture decoded while drawing stalls the flight.
      if (el.dataset.shown) img.decode().catch(() => {}).then(put); else put();
    } else {
      frame.textContent = '';
      const ph = document.createElement('div');
      ph.className = 'ph';
      if (w.icon) { const i = document.createElement('img'); i.src = w.icon; ph.appendChild(i); }
      frame.appendChild(ph);
    }
    frame.dataset.kind = want;
  }
  el.dataset.shown = '1'; // from now on, a thumbnail replacing a placeholder may fade in
  // No picture yet: it does not fly from the window's real place (a gray card over the whole screen
  // for a game), it fades in at its slot instead, as a minimized window does.
  el.classList.toggle('nopic', !t && !w.minimized && !frame.querySelector('.front'));
  const ai = el.querySelector('.appicon');
  if (w.icon) { if (ai.getAttribute('src') !== w.icon) ai.src = w.icon; ai.hidden = false; } else ai.hidden = true;
  el.querySelector('.title').textContent = w.title;
  el.classList.toggle('minimized', !!w.minimized);
  el.classList.remove('closing-win'); // still there: the program asks whether to save, or did not want to close
}

// Previews are sized to their slot and moved only with transforms (composited, no relayout).
// 'real' puts each one over its actual window: with the workspace zoomed to full screen
// (open/close), workspace-local = screen / k, so the previews fly between the windows and the grid.
function placeWin(el, where) {
  const p = el._layout;
  if (!p) return;
  if (where === 'real' && el._real && !el.classList.contains('nopic')) {
    const r = el._real;
    el.style.transform = `translate(${r.x}px, ${r.y}px) scale(${r.w / p.w}, ${r.h / p.h})`;
  } else if (where === 'real') {
    el.style.transform = `translate(${p.x + p.w * 0.04}px, ${p.y + p.h * 0.04}px) scale(0.92)`; // minimized: fades in where it lies, growing a little
  } else {
    el.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }
}

function placeAll(where) {
  for (const el of $('#windows').children) placeWin(el, where);
}

// While previews sit on top of each other (flying to/from their real places) they must stack
// like the real windows: state.windows is topmost-first, so the first one gets the highest z.
function applyStacking(target = 0) {
  const n = state.windows.length;
  state.windows.forEach((w, i) => {
    const el = $('#windows').querySelector(`.win[data-hwnd="${w.hwnd}"]`);
    if (!el) return;
    el.style.zIndex = w.hwnd === target ? n + 10 : n - i;
  });
}

// Closing: the window being switched to (or returned to) flies onto its real place on top, and the others that
// will be seen beside it to theirs. Those that end up behind another window fade out instead of piling up.
function coveredBy(target) {
  const covered = new Set(), above = [];
  const list = [...state.windows].sort((a, b) => (b.hwnd === target) - (a.hwnd === target)); // topmost first
  for (const { hwnd, minimized, rect: r } of list) {
    if (minimized || !r) continue;
    if (above.some((a) => a.x <= r.x + 2 && a.y <= r.y + 2 && a.x + a.w >= r.x + r.w - 2 && a.y + a.h >= r.y + r.h - 2)) covered.add(hwnd);
    else above.push(r);
  }
  return covered;
}
// place: where a minimized one will be.
function closeFlight(target, place) {
  const w = place && state.thumbs[target] && state.windows.find((x) => x.hwnd === target), chosen = w && winEl(target);
  if (chosen) {
    const k = geom.W / geom.big.w;
    Object.assign(w, { minimized: false, rect: place });
    chosen._real = { x: place.x / k, y: place.y / k, w: place.w / k, h: place.h / k };
    chosen.classList.remove('minimized');
  }
  applyStacking(target);
  const covered = coveredBy(target);
  for (const el of $('#windows').children) {
    el.classList.toggle('fade-out', covered.has(Number(el.dataset.hwnd)));
  }
  placeAll('real');
}

// Each preview's resting width in device pixels, so the main process can scale the window picture
// to exactly that once, with a good filter, instead of the browser shrinking a bigger one.
let lastSlots = '';
const slotsOf = {}; // the workspace on screen, and its neighbours: Map(hwnd -> { x, y, w, h })
function reportSlots() {
  const slots = {};
  for (const pos of Object.values(slotsOf)) for (const [hwnd, p] of pos) slots[hwnd] = Math.round(p.w * DPR);
  const key = JSON.stringify(slots);
  if (key === lastSlots) return;
  lastSlots = key;
  api.thumbSlots(slots);
}

// The previews of a workspace in their places. -> where each lies: Map(hwnd -> { x, y, w, h })
function renderInto(cont, list, where) {
  const pos = layoutWindows(list.map((w) => ({ hwnd: w.hwnd, aspect: aspectOf(w) })), geom.big.w, geom.big.h);
  const k = geom.W / geom.big.w;
  const keep = new Set();
  for (const w of list) {
    keep.add(String(w.hwnd));
    let el = cont.querySelector(`.win[data-hwnd="${w.hwnd}"]`);
    if (!el) { el = makeWin(w); cont.appendChild(el); }
    updateWin(el, w);
    const p = pos.get(w.hwnd);
    el._layout = p;
    el._real = w.rect ? { x: w.rect.x / k, y: w.rect.y / k, w: w.rect.w / k, h: w.rect.h / k } : null;
    el.style.width = p.w + 'px';
    el.style.height = p.h + 'px';
    if (el !== drag?.el || !drag.active) placeWin(el, where);
  }
  for (const el of [...cont.children]) if (!keep.has(el.dataset.hwnd)) el.remove();
  return pos;
}

function renderWindows(where = body.classList.contains('closing') || body.classList.contains('pre-open') ? 'real' : 'layout') {
  const cont = $('#windows');
  slotsOf.windows = renderInto(cont, orderedWindows(), where);
  reportSlots();
  if (!body.classList.contains('closing')) {
    for (const el of cont.children) el.classList.remove('fade-out');
    applyStacking();
  }
}

async function closeWin(hwnd) {
  const el = document.querySelector(`.win[data-hwnd="${hwnd}"]`);
  if (el) el.classList.add('closing-win');
  arrived(await api.closeWindow(hwnd));
}

async function endTask(wins, name) {
  for (const w of wins) winEl(w.hwnd)?.classList.add('closing-win');
  arrived(await api.endTask(wins.map((w) => w.hwnd), name));
}

// ================================================================ workspaces
// Windows' virtual desktops (desktops.js in the main process). The card shows the one on screen; its
// neighbours lie to the left and right of it (.ws-side), and all of them as small pictures of the desktop
// in the strip. Going to another one slides the whole row, and the previews that slid in become the card's own.
const windowsOf = (id) => state.all.filter((w) => w.desk === id);
const sides = { [-1]: $('.ws-side.prev'), 1: $('.ws-side.next') };
function take({ windows, desks }) {
  state.all = windows;
  state.desks = desks;
  state.windows = desks ? windowsOf(desks.current) : windows;
}
const onDesk = (id) => ({ windows: state.all, desks: { ids: state.desks.ids, current: id } });
// News from the main process: the windows and the workspaces as they are now.
function arrived(d) {
  if (!d) return;
  if (sliding) { sliding.news = d; return; }
  const before = state.desks && state.desks.current;
  if (state.open && before && d.desks && d.desks.current !== before && d.desks.ids.includes(before)) {
    take({ windows: d.windows, desks: { ids: d.desks.ids, current: before } });
    renderDesks();
    slideTo(d.desks.current, false); // switched by Windows' own keys
    return;
  }
  const other = !d.desks !== !state.desks;
  take(d);
  if (other) { applyGeometry(); renderGrid(); }
  // With one more or one less the row over the app list stands elsewhere.
  if ((other || state.mode === 'apps') && state.open && !body.classList.contains('pre-open')) setWorkspaceTransform(state.mode === 'apps' ? 'small' : 'normal');
  renderWindows();
  renderDesks();
  renderDash();
}

// The wallpaper as the card has it, on another canvas.
function paintPaper(el, width) {
  el.style.backgroundImage = $('#wallpaper').style.backgroundImage;
  el.style.backgroundColor = $('#wallpaper').style.backgroundColor;
  if (!wpCanvas.classList.contains('ready')) { if (el.width > 1) el.width = 1; return; }
  const w = Math.min(wpCanvas.width, Math.round(width)), h = Math.round(w * wpCanvas.height / wpCanvas.width);
  if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
  el.getContext('2d').drawImage(wpCanvas, 0, 0, w, h);
}
function paintDesks() {
  if (!state.desks) return;
  for (const side of Object.values(sides)) if (!side.hidden) paintPaper(side.querySelector('.paper'), geom.big.w * DPR);
  for (const el of $('#strip').children) paintPaper(el.querySelector('.paper'), thumbPaperWidth());
}
// Not smaller than this: Chromium keeps tiny canvases outside the GPU, and every frame would be read back for them.
const thumbPaperWidth = () => Math.max(384, geom.strip.h * geom.W / geom.H * DPR);
// An animated wallpaper goes on at the same moment on every workspace: each new frame on the card's canvas
// is passed on to the neighbours and to the strip. Of a neighbour at rest only the part that looks in.
function shareFrame() {
  if (!state.desks || !state.open || state.mode === 'search') return;
  if (!sliding && !body.classList.contains('settled')) return; // the flight has the GPU to itself
  const W = wpCanvas.width, H = wpCanvas.height;
  const seen = Math.min(1, ((geom.W - geom.big.w) / 2 - SIDE_GAP + 8) / geom.big.w);
  for (const [dir, side] of Object.entries(sides)) {
    const el = side.querySelector('.paper');
    if (side.hidden || el.width < 2) continue;
    const part = sliding || state.mode !== 'windows' ? 1 : seen;
    if (part <= 0) continue;
    const from = dir < 0 ? 1 - part : 0;
    el.getContext('2d').drawImage(wpCanvas, from * W, 0, part * W, H, from * el.width, 0, part * el.width, el.height);
  }
  if (state.mode !== 'windows') return; // the strip is hidden
  let first = null;
  for (const { firstChild: el } of $('#strip').children) {
    if (el.width < 2) continue;
    el.getContext('2d').drawImage(first || wpCanvas, 0, 0, el.width, el.height);
    first = first || el;
  }
}
function fillSide(dir, id) {
  const side = sides[dir];
  side.hidden = !id;
  side.dataset.desk = id || '';
  slotsOf[dir] = renderInto(side.querySelector('.wins'), id ? orderedWindows(windowsOf(id)) : [], 'layout');
}
function renderDesks() {
  const d = state.desks;
  const at = d ? d.ids.indexOf(d.current) : -1;
  if (!sliding) for (const dir of [-1, 1]) fillSide(dir, d && d.ids[at + dir]);
  if (d) reportSlots();
  renderStrip();
}
function renderStrip() {
  const strip = $('#strip');
  const ids = state.desks ? state.desks.ids : [];
  const there = new Map([...strip.children].filter((el) => !el.classList.contains('gone')).map((el) => [el.dataset.desk, el]));
  const known = there.size > 0;
  const w = geom.strip ? geom.strip.h * geom.W / geom.H : 0;
  ids.forEach((id, i) => {
    let el = there.get(id);
    if (!el) {
      el = document.createElement('button');
      el.className = known ? 'ws-thumb appear' : 'ws-thumb';
      el.dataset.desk = id;
      el.innerHTML = '<canvas class="paper"></canvas><span class="minis"></span>';
      el.addEventListener('mousedown', (e) => e.preventDefault()); // the search keeps the focus
      el.addEventListener('click', () => { if (id === state.desks.current) api.hideOverview(); else slideTo(id); });
      strip.appendChild(el); // a new one is always the last
      if (known) paintPaper(el.querySelector('.paper'), thumbPaperWidth());
    }
    there.delete(id);
    el.style.width = w + 'px';
    el.classList.toggle('on', id === (sliding ? sliding.to : state.desks.current));
    el.setAttribute('aria-label', tr('workspace', i + 1));
    renderMinis(el.querySelector('.minis'), windowsOf(id));
  });
  // They can be put in another order in Windows' Task View.
  const now = [...strip.children].filter((el) => ids.includes(el.dataset.desk) && !el.classList.contains('gone'));
  if (now.some((el, i) => el.dataset.desk !== ids[i])) now.sort((a, b) => ids.indexOf(a.dataset.desk) - ids.indexOf(b.dataset.desk)).forEach((el) => strip.appendChild(el));
  for (const el of there.values()) {
    el.classList.add('gone');
    el.style.marginRight = -(w + 12) + 'px'; // the others close the gap
    setTimeout(() => el.remove(), 230);
  }
}
// The windows where they really are, topmost last.
function renderMinis(cont, list) {
  const shown = list.filter((w) => !w.minimized && w.at).reverse();
  shown.forEach((w, i) => {
    let el = [...cont.children].find((c) => c.dataset.hwnd === String(w.hwnd));
    if (!el) { el = document.createElement('span'); el.className = 'mini'; el.dataset.hwnd = w.hwnd; el.appendChild(new Image()); }
    if (cont.children[i] !== el) cont.insertBefore(el, cont.children[i] || null);
    const pct = (v) => v * 100 + '%';
    Object.assign(el.style, { left: pct(w.at.x), top: pct(w.at.y), width: pct(w.at.w), height: pct(w.at.h) });
    const t = state.thumbs[w.hwnd];
    const img = el.firstChild;
    img.className = t ? '' : 'ico';
    const src = t ? t.url : w.icon || '';
    if (img.getAttribute('src') !== src) img.src = src;
  });
  while (cont.children.length > shown.length) cont.lastChild.remove();
}

const SLIDE_MS = 345; // --open-ms, plus a frame
let sliding = null; // { to, next, news, land }
async function slideTo(id, ask = true) {
  const d = state.desks;
  if (!d || !state.open || !d.ids.includes(id) || body.classList.contains('closing') || body.classList.contains('pre-open')) return;
  if (sliding) { sliding.next = id; return; }
  if (id === d.current) return;
  endDrag();
  closeMenu();
  hideTooltip();
  const dir = d.ids.indexOf(id) > d.ids.indexOf(d.current) ? 1 : -1;
  fillSide(dir, id);
  paintPaper(sides[dir].querySelector('.paper'), geom.big.w * DPR);
  unsettle();
  freezeMoving();
  sampleFrames('workspace', SLIDE_MS);
  let landed;
  const landing = new Promise((r) => { landed = r; });
  const s = sliding = {
    to: id, next: null, news: null,
    land() {
      if (sliding !== s) return;
      sliding = null;
      stopMoving();
      const mine = $('#windows'), theirs = sides[dir].querySelector('.wins');
      const out = [...mine.children];
      body.classList.add('no-anim');
      mine.replaceChildren(...theirs.children);
      sides[-dir].querySelector('.wins').replaceChildren(...out);
      take(onDesk(id));
      setWorkspaceTransform(state.mode === 'apps' ? 'small' : 'normal');
      renderWindows();
      renderDesks();
      paintDesks();
      void body.offsetWidth;
      body.classList.remove('no-anim');
      settleSoon();
      landed();
    },
  };
  renderStrip();
  $('#workspace').style.transform = state.mode === 'apps' ? smallTransform(id, dir) : `translate(${-dir * (geom.big.w + SIDE_GAP)}px, 0px)`;
  setTimeout(s.land, SLIDE_MS);
  const answer = ask ? await api.goDesk(id).catch(() => null) : null;
  await landing;
  const news = answer || s.news;
  if (news && state.open && !sliding) arrived(news);
  if (s.next && s.next !== id) slideTo(s.next);
}
function stepDesk(dir) {
  const d = state.desks;
  if (!d) return;
  const from = sliding ? sliding.next || sliding.to : d.current;
  const to = d.ids[d.ids.indexOf(from) + dir];
  if (to) slideTo(to);
}
api.on('overview:desks', (d) => { if (state.open) arrived(d); });
api.on('overview:step', (dir) => { if (state.mode === 'windows') stepDesk(dir); });
for (const side of Object.values(sides)) side.addEventListener('click', () => {
  const id = side.dataset.desk;
  if (state.mode === 'apps') { // it grows out of the row with its windows, as the one on screen does when clicked
    if (sliding) sliding.land();
    setMode('windows');
  }
  slideTo(id);
});

// The workspace under the pointer, to drop a window on.
function deskAt(x, y) {
  if (!state.desks) return null;
  for (const el of [...$('#strip').children, ...Object.values(sides)]) {
    if (el.hidden || el.classList.contains('gone')) continue;
    const r = el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el.dataset.desk;
  }
  return null;
}
function markDrop(id) {
  for (const el of document.querySelectorAll('.ws-thumb, .ws-side')) el.classList.toggle('drop', !!id && el.dataset.desk === id && id !== state.desks.current);
}

// ================================================================ moving previews
// Once the previews have landed they come alive (live.js): a video in a window plays on in its preview. The
// still pictures are what flies.
let live = null;
let liveTurn = 0; // a start that is overtaken (closed, opened again) gives up
let liveComing = false;
let liveEnd = null;
async function startMoving() {
  if (live || liveComing || state.light || !state.open || state.mode !== 'windows' || !window.PREFS || window.PREFS.livePreviews === false) return;
  const turn = ++liveTurn;
  const current = () => turn === liveTurn && state.open;
  liveComing = true;
  try {
    const widths = {};
    for (const w of state.windows) if (!w.minimized && winEl(w.hwnd)?._layout) widths[w.hwnd] = Math.round(winEl(w.hwnd)._layout.w * DPR);
    const all = await api.livePreviews(widths);
    if (!all || !current()) return;
    const got = await showLive(all, (hwnd) => {
      const el = winEl(hwnd);
      return el && el._layout && { frame: el.querySelector('.frame'), w: el._layout.w, h: el._layout.h };
    }, current);
    if (current()) live = got; else if (got) got.stop();
  } catch (e) {
    api.liveFailed('overview, ' + e.message);
  } finally {
    if (turn === liveTurn) liveComing = false;
  }
}
function stopMoving() {
  liveTurn++;
  liveComing = false;
  if (live) live.stop();
  live = null;
}
// Closing: the last picture stays for the flight back, then the capture ends.
function freezeMoving() {
  if (live) live.freeze();
  clearTimeout(liveEnd);
  liveEnd = setTimeout(stopMoving, 400);
}
function resumeMoving(resume) {
  clearTimeout(liveEnd);
  if (resume && live) live.resume(); else stopMoving();
}

// ================================================================ dragging previews
// A preview can be picked up: it shrinks a little and follows the pointer (with a short easing, so
// it glides rather than jitters), the others glide aside to make room as it passes over them, and
// on release it settles into its new slot. The order made this way is kept between openings; new
// windows come first, as the topmost ones did.
var winOrder = (() => { try { return JSON.parse(localStorage.getItem('winOrder') || '[]'); } catch { return []; } })();
function orderedWindows(list = state.windows) {
  if (!winOrder || !winOrder.length) return list;
  const idx = new Map(winOrder.map((h, i) => [h, i]));
  const fresh = list.filter((w) => !idx.has(w.hwnd));
  const known = list.filter((w) => idx.has(w.hwnd)).sort((a, b) => idx.get(a.hwnd) - idx.get(b.hwnd));
  return fresh.concat(known);
}
function saveOrder(list) {
  const own = new Set(list.map((w) => w.hwnd));
  winOrder = [...own, ...(winOrder || []).filter((h) => !own.has(h))].slice(0, 120); // the other workspaces keep theirs
  try { localStorage.setItem('winOrder', JSON.stringify(winOrder)); } catch { /* full or disabled */ }
}

var drag = null; // var: setMode/renderWindows may run before this line
let suppressClickUntil = 0;
const DRAG_START_PX = 6;
const winEl = (hwnd) => $('#windows').querySelector(`.win[data-hwnd="${hwnd}"]`);
function wsPoint(x, y) {
  const r = $('#workspace').getBoundingClientRect();
  const s = r.width / geom.big.w;
  return { x: (x - r.left) / s, y: (y - r.top) / s };
}
function onWinPointerDown(e, el) {
  if (e.button !== 0 || e.target.closest('.close') || state.mode !== 'windows' || !state.open || sliding
    || body.classList.contains('closing') || body.classList.contains('pre-open')) return;
  drag = { el, hwnd: Number(el.dataset.hwnd), id: e.pointerId, sx: e.clientX, sy: e.clientY, active: false, cool: 0 };
}
function beginDrag() {
  const { el } = drag;
  const p = el._layout;
  const pt = wsPoint(drag.sx, drag.sy);
  drag.active = true;
  drag.fx = Math.max(0, Math.min(1, (pt.x - p.x) / p.w)); // grab point, as a fraction of the preview
  drag.fy = Math.max(0, Math.min(1, (pt.y - p.y) / p.h));
  unsettle();
  hideTooltip();
  state.selected = -1;
  renderSelection();
  el.classList.add('dragging');
  el.style.zIndex = 1000;
  body.classList.add('dragging-win');
  try { el.setPointerCapture(drag.id); } catch { /* pointer already gone */ }
}
function moveDrag(x, y) {
  const { el } = drag;
  const p = el._layout;
  const pt = wsPoint(x, y);
  const target = deskAt(x, y);
  if (target !== drag.target) { drag.target = target; markDrop(target); }
  const overStrip = target && y < geom.stageTop;
  const s = overStrip ? Math.min(0.5, geom.strip.h * 0.8 / p.h) : Math.max(0.55, Math.min(0.85, 420 / p.w));
  el.style.transform = `translate(${pt.x - drag.fx * p.w * s}px, ${pt.y - drag.fy * p.h * s}px) scale(${s})`;
  // Over another preview (its middle, so neighbours do not flip back and forth at the edges): take
  // its place. The others then glide to their new slots.
  const now = performance.now();
  if (now < drag.cool || target) return;
  const list = orderedWindows();
  const over = list.find((w) => {
    if (w.hwnd === drag.hwnd) return false;
    const r = winEl(w.hwnd)?._layout;
    return r && pt.x > r.x + r.w * 0.15 && pt.x < r.x + r.w * 0.85 && pt.y > r.y && pt.y < r.y + r.h;
  });
  if (!over) return;
  const from = list.findIndex((w) => w.hwnd === drag.hwnd);
  const to = list.indexOf(over);
  const next = list.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  saveOrder(next);
  drag.cool = now + 250;
  renderWindows('layout');
  moveDrag(x, y); // its own slot may have changed size
}
function endDrag(cancelled = false) {
  const d = drag;
  drag = null;
  if (!d || !d.active) return;
  d.el.classList.remove('dragging');
  body.classList.remove('dragging-win');
  if (d.target) markDrop(null);
  try { d.el.releasePointerCapture(d.id); } catch { /* released already */ }
  if (cancelled) return;
  suppressClickUntil = performance.now() + 120; // the click that ends a drag does not open the window
  if (d.target && d.target !== state.desks.current) {
    d.el.classList.add('closing-win');
    api.moveToDesk(d.hwnd, d.target).then(arrived, () => arrived(onDesk(state.desks.current)));
    settleSoon();
    return;
  }
  placeWin(d.el, 'layout');
  // Stays above its neighbours while it settles, then stacks like the real windows again.
  setTimeout(() => { if (!drag && state.open && !body.classList.contains('closing')) applyStacking(); }, 380);
  settleSoon();
}
addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.active) {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < DRAG_START_PX) return;
    beginDrag();
  }
  moveDrag(e.clientX, e.clientY);
});
addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.id) endDrag(); });
addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.id) endDrag(); });
addEventListener('click', (e) => {
  if (performance.now() < suppressClickUntil) { e.stopPropagation(); e.preventDefault(); suppressClickUntil = 0; }
}, true);

// ================================================================ dash
// Which running windows belong to an app: by exe path, or for packaged apps by the
// package folder (…\WindowsApps\<Name>_<ver>_<arch>__<publisher>\…).
const matchers = new Map();
function matcherFor(app) {
  if (matchers.has(app.id)) return matchers.get(app.id);
  let fn = null;
  if (app.exe) {
    const e = app.exe.toLowerCase();
    fn = (x) => x === e;
  } else if (app.aumid) {
    const fam = app.aumid.split('!')[0].toLowerCase();
    const i = fam.lastIndexOf('_');
    if (i > 0) {
      const name = fam.slice(0, i), pub = fam.slice(i + 1);
      fn = (x) => x.includes('\\windowsapps\\' + name + '_') && x.includes('__' + pub + '\\');
    }
  }
  matchers.set(app.id, fn);
  return fn;
}
function winsForApp(app) {
  const fn = app && matcherFor(app);
  return fn ? state.all.filter((w) => w.exe && fn(w.exe.toLowerCase())) : [];
}
function appForExe(exeLower) {
  if (byExe.has(exeLower)) return byExe.get(exeLower);
  if (!exeLower.includes('\\windowsapps\\')) return null;
  return state.catalog.find((a) => a.aumid && matcherFor(a) && matcherFor(a)(exeLower)) || null;
}

function friendlyName(w) {
  const parts = w.title.split(/\s[—–-]\s/);
  if (parts.length > 1) return parts[parts.length - 1];
  return w.exe ? w.exe.split('\\').pop().replace(/\.exe$/i, '') : w.title;
}

function dashEntries() {
  const used = new Set();
  const entries = [];
  for (const id of state.favorites) {
    const a = byId.get(id);
    if (!a) continue;
    const wins = winsForApp(a);
    wins.forEach((w) => used.add(w.hwnd));
    entries.push({ app: a, name: a.name, wins, fav: true });
  }
  const rest = new Map();
  for (const w of state.all) {
    if (used.has(w.hwnd) || !w.exe) continue;
    const exe = w.exe.toLowerCase();
    const a = appForExe(exe);
    const key = a ? a.id : 'exe:' + exe;
    if (!rest.has(key)) rest.set(key, { app: a, name: a ? a.name : friendlyName(w), wins: [], fav: false, icon: w.icon });
    rest.get(key).wins.push(w);
  }
  return entries.concat([...rest.values()]);
}

let dashKeys = null; // keys shown last time: items that are new this time pop in
function renderDash() {
  const cont = $('#dash-apps');
  cont.textContent = '';
  const keys = new Set();
  const entries = dashEntries();
  // Smaller when there are more icons than fit (the last one is the app grid's button).
  dockIcon = Math.max(24, Math.min(dockSize(), Math.floor((innerWidth - 90) / (entries.length + 1)) - 16));
  dock.style.setProperty('--dash-icon', dockIcon + 'px');
  const px = dashIcon();
  for (const e of entries) {
    const key = e.app ? e.app.id : 'exe:' + (e.wins[0] && e.wins[0].exe);
    keys.add(key);
    const b = document.createElement('button');
    b.className = 'dash-item';
    b.dataset.key = key;
    if (dashKeys && !dashKeys.has(key)) b.classList.add('appear');
    if (e.app && removing.has(e.app.id)) b.classList.add('removing');
    if (e.wins.length) b.classList.add('running');
    if (e.wins.length > 1) b.classList.add('many');
    const slot = iconSlot(e.app ? e.app.id : null, e.name, e.app ? null : e.icon, px);
    slot.className = '';
    b.appendChild(slot);
    b.addEventListener('click', (ev) => {
      if (ev.ctrlKey && e.app) { launchEffect(b); return api.launchApp(e.app.id); }
      if (e.wins.length) return api.activateWindow(e.wins[0].hwnd);
      if (e.app) { launchEffect(b); api.launchApp(e.app.id); }
    });
    b.addEventListener('auxclick', (ev) => { if (ev.button === 1 && e.app) api.launchApp(e.app.id); });
    b.addEventListener('contextmenu', (ev) => { ev.preventDefault(); appMenu(ev, e.app, e.wins, e.name, b); });
    b.addEventListener('mousedown', (ev) => ev.preventDefault()); // the search keeps the focus, no ring stays on the icon
    b.addEventListener('mouseenter', () => showTooltip(b, e.name));
    b.addEventListener('mouseleave', hideTooltip);
    cont.appendChild(b);
  }
  dashKeys = keys;
}

// The icon that was launched swells and fades while the overview closes.
function launchEffect(el) {
  const ic = el.querySelector('img, .fallback');
  if (!ic) return;
  ic.classList.remove('launch');
  void ic.offsetWidth;
  ic.classList.add('launch');
}

function showTooltip(anchor, text) {
  if (!$('#ctxmenu').hidden) return; // it would lie over the menu
  const t = $('#tooltip');
  const r = anchor.getBoundingClientRect();
  const pushed = parseFloat(anchor.style.getPropertyValue('--shift')) || 0; // dock wave: icon is displaced
  t.textContent = text;
  t.style.left = r.left + r.width / 2 - pushed + 'px';
  t.style.top = (r.top < 48 ? r.bottom + 10 : r.top - 40) + 'px'; // at the top of the screen it goes below
  t.classList.add('on');
}
function hideTooltip() { $('#tooltip').classList.remove('on'); }

// ================================================================ dock hover wave
// The icon under the cursor swells and rises; the ones next to it follow, less and less with
// distance (a gaussian). Every icon has its own spring, so it all glides with the mouse and
// settles with a small, soft overshoot. As in macOS, swelling icons push their neighbours aside
// and the dock widens (kept centred); icons never overlap.
const WAVE = { peak: 0.5, sigma: 0.97, press: 0.88, stiffness: 330, damping: 0.78 }; // sigma: in icons
let dockIcon = DOCK.medium; // as drawn now (renderDash)
// Windows' "show animations" off, or the shell's own animations switched off in Gnomish Center.
const reduceMotion = { get matches() { return matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('no-motion'); } };
const dock = $('#dash');
const dockSprings = new WeakMap(); // item -> { s, v, sh }  (scale, its velocity, sideways push)
let dockMouseX = null;             // cursor x while over the dock, else null
let dockHover = null;              // item under the cursor
let dockRaf = 0;
let dockLast = 0;

const dockItems = () => dock.querySelectorAll('.dash-item');
function springOf(el) {
  let st = dockSprings.get(el);
  if (!st) { st = { s: 1, v: 0, sh: 0 }; dockSprings.set(el, st); }
  return st;
}
function stepSpring(cur, vel, target, dt) {
  const c = 2 * WAVE.damping * Math.sqrt(WAVE.stiffness);
  vel += (WAVE.stiffness * (target - cur) - c * vel) * dt;
  return [cur + vel * dt, vel];
}

function dockFrame(now) {
  dockRaf = 0;
  const dt = Math.min(0.033, (now - dockLast) / 1000) || 0.016;
  dockLast = now;
  const wave = dockMouseX !== null && !reduceMotion.matches && !(window.PREFS && window.PREFS.dockZoom === false);
  const cell = dockIcon + 14, sigma = WAVE.sigma * cell;
  let moving = false;
  // Items and the separator, in order; the separator is pushed like an icon but never swells.
  const parts = [...dock.querySelectorAll('.dash-item, .dash-sep')];
  const extra = []; // how much wider each part has become
  let total = 0;
  for (const el of parts) {
    const st = springOf(el);
    if (el.classList.contains('dash-sep')) { extra.push(0); continue; }
    let tS = 1;
    if (wave) {
      // Distance to the icon's resting centre (what is measured is displaced by its push).
      const r = el.getBoundingClientRect();
      const d = dockMouseX - (r.left + r.width / 2 - st.sh);
      tS = 1 + WAVE.peak * Math.exp(-(d * d) / (2 * sigma * sigma));
    }
    if (el === dockHover && dockPressed) tS *= WAVE.press;
    [st.s, st.v] = stepSpring(st.s, st.v, tS, dt);
    el.style.setProperty('--mag', st.s.toFixed(4));
    if (Math.abs(st.s - tS) > 0.0008 || Math.abs(st.v) > 0.001) moving = true;
    const e = cell * (st.s - 1);
    extra.push(e);
    total += e;
  }
  // Everything before a part widens the dock to its left; the dock stays centred, so half of the
  // total growth goes to each side.
  let before = 0;
  parts.forEach((el, i) => {
    const st = springOf(el);
    st.sh = before + extra[i] / 2 - total / 2;
    el.style.setProperty('--shift', st.sh.toFixed(2));
    before += extra[i];
  });
  dock.style.setProperty('--spread', (total / 2).toFixed(2));
  if (moving || wave) dockRaf = requestAnimationFrame(dockFrame);
}
function dockKick() {
  if (!dockRaf) { dockLast = performance.now(); dockRaf = requestAnimationFrame(dockFrame); }
}

let dockPressed = false;
dock.addEventListener('pointermove', (e) => {
  dockMouseX = e.clientX;
  dockHover = e.target.closest('.dash-item');
  dockKick();
});
dock.addEventListener('pointerleave', () => { dockMouseX = null; dockHover = null; dockPressed = false; dockKick(); });
dock.addEventListener('pointerdown', () => { dockPressed = true; dockKick(); });
addEventListener('pointerup', () => { if (dockPressed) { dockPressed = false; dockKick(); } });
// Closing or reopening the overview: everything back to rest at once, no leftover wave.
function dockReset() {
  dockMouseX = null; dockHover = null; dockPressed = false;
  cancelAnimationFrame(dockRaf); dockRaf = 0;
  for (const el of dock.querySelectorAll('.dash-item, .dash-sep')) {
    dockSprings.delete(el);
    el.style.removeProperty('--mag');
    el.style.removeProperty('--shift');
  }
  dock.style.removeProperty('--spread');
}

// ================================================================ app grid
function appButton(a, px = GRID_ICON) {
  const b = document.createElement('button');
  b.className = 'app';
  b.dataset.id = a.id;
  b.appendChild(iconSlot(a.id, a.name, null, px));
  const l = document.createElement('span');
  l.className = 'label';
  l.textContent = a.name;
  b.appendChild(l);
  if (removing.has(a.id)) markRemoving(b, true);
  b.addEventListener('click', () => { if (removing.has(a.id)) return; launchEffect(b); api.launchApp(a.id); });
  b.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    appMenu(ev, a, winsForApp(a), a.name);
  });
  return b;
}

function renderGrid() {
  if (!geom) return;
  const size = gridSize(), cellW = size.w, cellH = size.h, px = gridIcon();
  const areaW = geom.W * 0.86;
  const cols = Math.max(3, Math.min(size.cols, Math.floor(areaW / cellW)));
  const rows = geom.rows;
  const per = cols * rows;
  state.cols = cols;
  state.per = per;
  state.pages = [];
  for (let i = 0; i < state.catalog.length; i += per) state.pages.push(state.catalog.slice(i, i + per));
  const pages = $('#pages');
  pages.textContent = '';
  for (const list of state.pages) {
    const p = document.createElement('div');
    p.className = 'page';
    p.style.setProperty('--cell-w', cellW + 'px');
    p.style.setProperty('--cell-h', cellH + 'px');
    p.style.setProperty('--app-icon', size.icon + 'px');
    p.style.gridTemplateColumns = `repeat(${cols}, var(--cell-w))`;
    p.style.gridTemplateRows = `repeat(${rows}, var(--cell-h))`;
    for (let i = 0; i < list.length; i += cols) {
      const row = document.createElement('div');
      row.className = 'row';
      row.append(...list.slice(i, i + cols).map((a) => appButton(a, px)));
      p.appendChild(row);
    }
    pages.appendChild(p);
  }
  const dots = $('#dots');
  dots.textContent = '';
  if (state.pages.length > 1) state.pages.forEach((_, i) => {
    const d = document.createElement('button');
    d.setAttribute('aria-label', tr('page', i + 1));
    d.addEventListener('click', () => goPage(i));
    dots.appendChild(d);
  });
  goPage(Math.min(state.page, Math.max(0, state.pages.length - 1)));
}

function goPage(i) {
  const was = state.page;
  state.page = Math.max(0, Math.min(i, state.pages.length - 1));
  if (state.page !== was) closeMenu();
  $('#pages').style.transform = `translateX(${-state.page * 100}vw)`;
  [...$('#dots').children].forEach((d, k) => d.classList.toggle('on', k === state.page));
  farewellSoon(400);
}

// The rows of the visible page rise one after another. Rows, not icons: each thing that moves is a layer of its own, and
// 32 of them took two thirds of all the work of showing the list.
let rising = [];
function animateGridPage() {
  for (const a of rising) a.cancel();
  const page = $('#pages').children[state.page];
  rising = page ? [...page.children].map((row, i) => comeIn(row, 'translateY(30px)', 420, i * 45)).filter(Boolean) : [];
}
// The icons of a page, in their order.
const appsOn = (page) => (page ? [...page.querySelectorAll('.app')] : []);

let wheelLock = 0;
addEventListener('wheel', (e) => {
  if (state.mode === 'search' || !state.open || Date.now() < wheelLock) return;
  const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (Math.abs(d) < 8) return;
  if (state.mode === 'windows') { if (!drag) stepDesk(d > 0 ? 1 : -1); } else goPage(state.page + (d > 0 ? 1 : -1));
  wheelLock = Date.now() + 420;
}, { passive: true });

// ================================================================ search
// The apps whose name has it, the best first: [how well (0 is best), app]
function matchApps(q) {
  const scored = [];
  for (const a of state.catalog) {
    if (ghosts.has(a.id)) continue;
    const n = a.name.toLowerCase();
    let s = -1;
    if (n.startsWith(q)) s = 0;
    else if (n.split(/[\s\-_.()]+/).some((w) => w.startsWith(q))) s = 1;
    else if (n.includes(q)) s = 2;
    if (s >= 0) scored.push([s, a]);
  }
  return scored.sort((x, y) => x[0] - y[0] || x[1].name.localeCompare(y[1].name, TEXTS.lang));
}
// The consoles are not in the app list, but who types "cmd" wants one: as usual, or as administrator.
const CONSOLES = [
  { id: 'cmd', name: () => tr('cmdName'), words: () => ['cmd', 'command prompt', 'console', tr('cmdName'), tr('aConsole')] },
  { id: 'powershell', name: () => 'Windows PowerShell', words: () => ['powershell', 'powerschell', 'windows powershell', 'console', tr('aConsole')] },
  { id: 'terminal', name: () => tr('sysTerminal'), words: () => ['terminal', 'windows terminal', tr('sysTerminal')] },
];
// -> [{ key, id (of the icon), name, admin, run }], two for each console that fits
function matchConsoles(q) {
  const tight = (s) => s.replace(/[\s.]+/g, '');
  const t = tight(q).replace(/(?<=^(cmd|powershell))exe$/, '');
  if (t.length < 2) return [];
  return CONSOLES.filter((c) => c.words().some((w) => tight(w.toLowerCase()).startsWith(t))).flatMap((c) => [false, true].map((admin) => ({
    key: 'c:' + c.id + (admin ? '-admin' : ''), id: 'console:' + c.id, name: c.name(), admin, run: () => api.system('open:' + c.id + (admin ? '-admin' : '')),
  })));
}
// What fits best goes first: apps that begin with it, then the consoles, then the other apps.
function withConsoles(q, ranked, toItem) {
  const first = ranked.filter((x) => !x[0]), rest = ranked.filter((x) => x[0]);
  return [...first.map(toItem), ...matchConsoles(q), ...rest.map(toItem)];
}
function consoleButton(c) {
  const b = document.createElement('button');
  b.className = 'app' + (c.admin ? ' as-admin' : '');
  b.appendChild(iconSlot(c.id, c.name));
  const l = document.createElement('span');
  l.className = 'label';
  l.textContent = c.admin ? tr('adminOf', c.name) : c.name;
  b.appendChild(l);
  b.addEventListener('click', () => { launchEffect(b); c.run(); });
  return b;
}
function runSearch(raw) {
  closeMenu(); // what it was asked from is not there any more
  const q = raw.trim().toLowerCase();
  if (!q) { prevResultIds = []; setMode(state.modeBeforeSearch === 'apps' ? 'apps' : 'windows'); return; }
  if (state.mode !== 'search') setMode('search');
  if (inWindows) return void searchSystem();
  state.results = withConsoles(q, matchApps(q), (x) => x[1]).slice(0, 16);
  const list = $('#results-list');
  list.textContent = '';
  // Only results that were not shown for the previous keystroke animate in.
  const before = new Set(prevResultIds);
  let n = 0;
  state.results.forEach((a) => {
    const b = a.run ? consoleButton(a) : appButton(a);
    list.appendChild(b);
    if (!before.has(a.key || a.id)) comeIn(b, 'translateY(10px) scale(0.92)', 300, 30 * n++);
  });
  prevResultIds = state.results.map((a) => a.key || a.id);
  $('#results').classList.toggle('empty', !state.results.length);
  state.selected = 0;
  renderSelection();
}
let prevResultIds = [];
$('#search-input').addEventListener('input', (e) => runSearch(e.target.value));

// The magnifier switches between the apps and all of Windows: its settings and the files as well (syssearch.js finds them).
// Each opening starts with the apps.
const searchIcon = $('#search-icon');
searchIcon.innerHTML = ICONS.search + ICONS.searchWindows;
let inWindows = false;
function searchIn(windows) {
  const input = $('#search-input');
  inWindows = windows;
  body.classList.toggle('search-windows', windows);
  for (const box of [foundHere, foundFiles]) { box.replaceChildren(); box.parentElement.hidden = true; }
  $('#no-results').textContent = tr('nothingFound');
  input.dataset.tPlaceholder = windows ? 'searchWindows' : 'typeToSearch';
  input.placeholder = tr(input.dataset.tPlaceholder);
  searchIcon.dataset.tLabel = windows ? 'searchApps' : 'searchWindows'; // what a click does
  searchIcon.setAttribute('aria-label', tr(searchIcon.dataset.tLabel));
}
const typed = () => $('#search-input').value.trim();
const [foundHere, foundFiles] = [...document.querySelectorAll('.found-rows')];
let seeking = false, askAgain = false;
// One question at a time: what was typed while it was on its way is asked as soon as the answer is there.
async function searchSystem() {
  if (seeking) return;
  seeking = true;
  try {
    for (let done = null; inWindows && state.open && typed() && (typed() !== done || askAgain);) {
      const q = done = typed();
      askAgain = false;
      const found = await api.searchSystem(q);
      if (inWindows && state.mode === 'search' && typed() === q) showFound(q, found);
    }
  } finally { seeking = false; }
}
function foundRow(x) {
  const b = document.createElement('button');
  b.className = 'found' + (x.admin ? ' as-admin' : '');
  b.dataset.key = x.key;
  let sign;
  if (x.app || x.run) sign = iconSlot(x.app ? x.app.id : x.id, x.name, null, 32);
  else if (x.icon) { sign = document.createElement('span'); sign.className = 'ic'; setIconImg(sign, x.icon); }
  else { sign = document.createElement('span'); sign.className = 'sign'; sign.textContent = x.glyph || (x.folder ? '\uE8B7' : x.where === undefined ? '\uE713' : '\uE8A5'); } // a folder, a cogwheel, a sheet
  const name = document.createElement('b'), where = document.createElement('small');
  name.textContent = x.name;
  where.textContent = x.about;
  b.append(sign, name, where);
  b.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the focus
  b.addEventListener('click', () => (x.run ? x.run() : x.app ? api.launchApp(x.app.id) : api.openFound(x.key)));
  return b;
}
// The rows that stay are the same elements as before; only new ones come in.
function fillFound(box, items) {
  const had = new Map([...box.children].map((el) => [el.dataset.key, el]));
  let n = 0;
  box.replaceChildren(...items.map((x) => {
    if (had.has(x.key)) return had.get(x.key);
    const el = foundRow(x);
    comeIn(el, 'translateY(8px)', 220, 18 * n++);
    return el;
  }));
  box.parentElement.hidden = !items.length;
}
const FOUND_ROWS = 8;
function showFound(q, { settings, files, reading }) {
  const KIND = { page: 'winSettings', panel: 'winPanel', security: 'winSecurity' };
  const fits = matchApps(q.toLowerCase()).filter((x) => x[0] < 2).slice(0, 3);
  const own = withConsoles(q.toLowerCase(), fits, ([, a]) => ({ key: 'a:' + a.id, app: a, name: a.name })).map((x) => ({ ...x, about: tr(x.admin ? 'asAdmin' : 'anApp') }));
  const names = new Set(own.map((x) => x.name.toLowerCase())); // the Control Panel is an app as well
  const rest = settings.filter((x) => !names.has(x.name.toLowerCase())).map((x) => ({ ...x, about: x.page || tr(KIND[x.kind] || 'winPanel') }));
  fillFound(foundHere, [...own, ...rest].slice(0, FOUND_ROWS));
  fillFound(foundFiles, files.map((x) => ({ ...x, about: x.where })));
  const none = !foundHere.firstChild && !foundFiles.firstChild;
  $('#results').classList.toggle('empty', none);
  if (none) $('#no-results').textContent = tr(reading ? 'searching' : 'nothingFound');
  state.selected = reading && !foundHere.firstChild ? -1 : 0; // settings are still to come: Enter would open a file instead
  renderSelection();
}
api.on('search:ready', () => { askAgain = true; searchSystem(); }); // the names of the settings have been read
searchIcon.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the focus
searchIcon.addEventListener('mouseenter', () => showTooltip(searchIcon, tr(searchIcon.dataset.tLabel)));
searchIcon.addEventListener('mouseleave', hideTooltip);
searchIcon.addEventListener('click', (e) => {
  e.preventDefault();
  hideTooltip();
  searchIn(!inWindows);
  if (inWindows) api.startSearch(); // it wakes up while the first letters are typed
  const input = $('#search-input');
  if (input.value.trim()) runSearch(input.value);
  input.focus();
});

// ================================================================ keyboard selection
function selectable() {
  if (state.mode === 'search') return inWindows ? [...foundHere.children, ...foundFiles.children] : [...$('#results-list').children];
  if (state.mode === 'apps') return appsOn($('#pages').children[state.page]);
  return orderedWindows().map((w) => $('#windows').querySelector(`.win[data-hwnd="${w.hwnd}"]`)).filter(Boolean);
}
function renderSelection() {
  document.querySelectorAll('.selected').forEach((el) => el.classList.remove('selected'));
  const items = selectable();
  if (state.selected >= 0 && items[state.selected]) items[state.selected].classList.add('selected');
}
function moveSelection(dx, dy) {
  const items = selectable();
  if (state.mode === 'apps' && state.selected < 0 && !items.length) return;
  const step = state.mode === 'apps' ? state.cols : state.mode === 'search' ? Math.max(1, Math.floor($('#results-list').clientWidth / 132)) : 1;
  let i = state.selected < 0 ? 0 : state.selected + dx + dy * step;
  if (state.mode === 'search' && inWindows) { // two columns, one list: up and down go through it all
    const left = foundHere.children.length, at = Math.max(0, state.selected);
    i = !dx || !left || left === items.length ? at + dy : dx > 0 ? (at < left ? left + at : at) : (at < left ? at : Math.min(at - left, left - 1));
  }
  if (state.mode === 'apps') {
    if (i >= items.length && state.page < state.pages.length - 1) { goPage(state.page + 1); i = 0; }
    else if (i < 0 && state.page > 0) { goPage(state.page - 1); i = selectable().length - 1; }
  }
  const n = selectable().length;
  if (!n) return;
  state.selected = Math.max(0, Math.min(n - 1, i));
  renderSelection();
}
function activateSelection() {
  const el = selectable()[state.selected];
  if (el) el.click();
}

addEventListener('keydown', (e) => {
  if (!state.open) return;
  const input = $('#search-input');
  if (e.key === 'Escape') {
    e.preventDefault();
    if (!$('#ctxmenu').hidden) return closeMenu();
    if (input.value) { input.value = ''; runSearch(''); return; }
    if (state.mode === 'apps') return setMode('windows');
    return api.hideOverview();
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (state.selected < 0 && state.mode === 'windows') state.selected = 0;
    return activateSelection();
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key] && (state.mode === 'search' || !input.value)) {
    e.preventDefault();
    return moveSelection(...arrows[e.key]);
  }
  if ((e.key === 'PageDown' || e.key === 'PageUp') && state.mode === 'windows') { e.preventDefault(); return stepDesk(e.key === 'PageDown' ? 1 : -1); }
  if (e.key === 'PageDown' && state.mode === 'apps') return goPage(state.page + 1);
  if (e.key === 'PageUp' && state.mode === 'apps') return goPage(state.page - 1);
  if (document.activeElement !== input && (e.key.length === 1 || e.key === 'Backspace') && !e.ctrlKey && !e.altKey) input.focus();
});

// ================================================================ context menu
// icon: the dock's icon it was asked from; without one the menu opens at the pointer.
function appMenu(ev, app, wins, name, icon) {
  const items = [{ head: name }];
  for (const w of wins.slice(0, 8)) items.push({ label: w.title.length > 48 ? w.title.slice(0, 47) + '…' : w.title, run: () => api.activateWindow(w.hwnd) });
  if (wins.length) items.push('sep');
  if (app) items.push({ label: tr(wins.length ? 'newWindow' : 'open'), run: () => api.launchApp(app.id) });
  if (app && app.admin) items.push({ label: tr('openAsAdmin'), run: () => api.launchAsAdmin(app.id) });
  if (app) {
    const fav = state.favorites.includes(app.id);
    items.push({
      label: tr(fav ? 'unpin' : 'pin'),
      run: async () => {
        const next = fav ? state.favorites.filter((x) => x !== app.id) : [...state.favorites, app.id];
        state.favorites = await api.setFavorites(next);
        renderDash();
      },
    });
  }
  if (wins.length) items.push({ label: wins.length > 1 ? tr('closeAll', wins.length) : tr('close'), run: () => wins.forEach((w) => closeWin(w.hwnd)) });
  if (app && !app.id.startsWith('builtin:')) items.push({ label: tr('hideApp'), run: () => api.hideApp(app.id) });
  // Closing asks the program, which may stay (in the tray, or with a question); this ends it.
  const ends = wins.filter((w) => w.canEnd);
  if (ends.length) items.push('sep', { label: tr('endTask'), danger: true, run: () => endTask(ends, name) });
  if (app && !app.id.startsWith('builtin:') && !removing.has(app.id) && !ghosts.has(app.id)) {
    if (!ends.length) items.push('sep');
    items.push({ label: tr('uninstall'), danger: true, run: () => askUninstall(ev.clientX, ev.clientY, app, icon) });
  }
  openMenu(ev.clientX, ev.clientY, items, icon);
}

// ================================================================ removing a program
const removing = new Set(); // ids whose uninstaller works in silence
const ghosts = new Map();   // removed while nobody looked: id -> { app, at }, in the list until the icon has gone before the user's eyes
let crumbling = 0;          // how many are going right now: the list is not drawn anew meanwhile
let reloadLater = false;
let farewellTimer = null;

// Says what is about to be removed by its own name: a shortcut may belong to a bigger program.
async function askUninstall(x, y, app, icon) {
  const turn = menuTurn;
  const u = await api.uninstaller(app.id);
  if (!state.open || turn !== menuTurn) return; // went on to something else meanwhile
  const no = { label: tr('cancel'), run: () => {} };
  openMenu(x, y, u ? [
    { head: tr('uninstallAsk', u.name) }, ...(u.other ? [{ note: tr('uninstallOther', app.name) }] : []), { note: tr(u.quiet ? 'uninstallQuiet' : 'uninstallOpens') },
    { label: tr('uninstallDo'), danger: true, run: () => api.uninstallApp(app.id) }, no,
  ] : [{ head: app.name }, { note: tr('uninstallNone') }, { label: tr('sysApps'), run: () => api.system('open:apps') }, no], icon && icon.isConnected ? icon : null);
}
function markRemoving(el, on) {
  el.classList.toggle('removing', on);
  const l = el.querySelector('.label');
  if (l) l.textContent = on ? tr('uninstalling') : (byId.get(el.dataset.id) || { name: l.textContent }).name;
}
const iconsOf = (id) => [...document.querySelectorAll('.app')].filter((el) => el.dataset.id === id).concat([...$('#dash-apps').children].filter((el) => el.dataset.key === id));
const inSight = (el) => el.closest('#dash') || (state.mode === 'search' ? el.closest('#results-list') : state.mode === 'apps' && el.closest('.page') === $('#pages').children[state.page]);
api.on('apps:removing', ({ id, on }) => {
  if (on) removing.add(id); else removing.delete(id);
  iconsOf(id).forEach((el) => markRemoving(el, on));
});
api.on('apps:removed', (ids) => {
  for (const id of ids) {
    removing.delete(id);
    const at = state.catalog.findIndex((a) => a.id === id);
    if (at >= 0) ghosts.set(id, { app: state.catalog[at], at });
  }
  farewell();
});
function farewellSoon(ms) {
  if (!ghosts.size) return;
  clearTimeout(farewellTimer);
  farewellTimer = setTimeout(farewell, ms);
}
function farewell() {
  if (!state.open || body.classList.contains('pre-open')) return; // it waits for the next opening
  for (const id of [...ghosts.keys()]) {
    const els = iconsOf(id).filter(inSight);
    if (els.length) goodbye(id, els);
  }
}
async function goodbye(id, els) {
  ghosts.delete(id);
  crumbling++;
  try {
    for (const el of els) { markRemoving(el, false); el.classList.add('gone'); el.classList.remove('selected'); }
    if (!reduceMotion.matches) await Promise.all(els.map((el) => el.querySelector('img, .fallback')).filter(Boolean).map((ic) => crumble(ic, () => state.open)));
  } finally {
    crumbling--;
    dropApp(id);
    if (!crumbling && reloadLater) { reloadLater = false; loadApps(); }
  }
}
// Takes one app out of the page as it stands, and the others close the gap: nothing else is drawn anew.
function dropApp(id) {
  const keyOf = (el) => el.dataset.key || el.dataset.id;
  const shown = () => (state.mode === 'windows' ? [] : selectable());
  const animate = state.open && !reduceMotion.matches;
  const placesOf = (els) => new Map(animate ? els.map((el) => [keyOf(el), el.getBoundingClientRect()]) : []);
  const before = placesOf(shown()), dashBefore = placesOf([...$('#dash-apps').children]);

  const app = byId.get(id);
  state.catalog = state.catalog.filter((a) => a.id !== id);
  state.favorites = state.favorites.filter((x) => x !== id);
  state.results = state.results.filter((a) => a.id !== id);
  byId.delete(id);
  if (app && app.exe && byExe.get(app.exe.toLowerCase()) === app) byExe.delete(app.exe.toLowerCase());
  matchers.clear();
  const pages = [...$('#pages').children];
  const rows = [...$('#pages').querySelectorAll('.row')];
  let r = rows.findIndex((row) => [...row.children].some((el) => el.dataset.id === id));
  iconsOf(id).forEach((el) => el.remove());
  if (r >= 0) {
    for (; r < rows.length - 1; r++) rows[r].appendChild(rows[r + 1].firstElementChild); // the first of the next row moves up
    if (!rows.at(-1).children.length) rows.at(-1).remove();
    state.pages = [];
    for (let i = 0; i < state.catalog.length; i += state.per) state.pages.push(state.catalog.slice(i, i + state.per));
    if (pages.length > 1 && state.pages.length < pages.length) {
      pages.at(-1).remove();
      if (state.pages.length > 1) $('#dots').lastElementChild.remove(); else $('#dots').textContent = '';
      goPage(Math.min(state.page, state.pages.length - 1));
    }
  }
  renderDash();
  if (state.mode !== 'windows') { state.selected = state.mode === 'search' ? 0 : -1; renderSelection(); }

  const glide = (els, was) => els.map((el) => [el, was.get(keyOf(el)), el.getBoundingClientRect()]).forEach(([el, a, b], i) => {
    if (!a) { el.animate({ opacity: [0, 1], scale: ['0.8', '1'] }, { duration: 300, easing: 'ease-out' }); return; }
    if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) < 0.5) return;
    el.animate({ translate: [`${a.left - b.left}px ${a.top - b.top}px`, '0px 0px'] }, { duration: 460, easing: 'cubic-bezier(0.25, 1.15, 0.4, 1)', delay: Math.min(i * 8, 120), fill: 'backwards' });
  });
  if (animate) { glide(shown(), before); glide([...$('#dash-apps').children], dashBefore); }
}

// items: { label, run, danger } | { label, sub: items } | { head } | { note } | 'sep'
function fillMenu(m, items) {
  m.textContent = '';
  for (const it of items) {
    const text = it === 'sep' ? 'sep' : it.head ? 'head' : it.note ? 'note' : '';
    if (text) { const d = document.createElement('div'); d.className = text; d.textContent = it[text] || ''; m.appendChild(d); continue; }
    const b = document.createElement('button');
    b.textContent = it.label;
    if (it.danger) b.classList.add('danger');
    b.addEventListener('mousedown', (e) => e.preventDefault());
    if (it.sub) {
      b.classList.add('more');
      b.addEventListener('click', () => openSub(b, it.sub));
    } else b.addEventListener('click', () => { closeMenu(); it.run(); });
    if (m.id === 'ctxmenu') b.addEventListener('mouseenter', () => { if (it.sub) openSub(b, it.sub); else closeSub(); });
    m.appendChild(b);
  }
}
// Beside its row: to the right, or to the left where there is no room.
function openSub(row, items) {
  if (row.classList.contains('open')) return;
  closeSub();
  const m = $('#ctxsub'), main = $('#ctxmenu'), r = row.getBoundingClientRect();
  fillMenu(m, items);
  m.hidden = false;
  row.classList.add('open');
  const w = m.offsetWidth, h = m.offsetHeight, right = main.offsetLeft + main.offsetWidth + 4;
  const fits = right + w + 8 <= innerWidth;
  const left = fits ? right : Math.max(8, main.offsetLeft - w - 4);
  const top = Math.max(8, Math.min(r.top - 6, innerHeight - h - 8));
  m.style.left = Math.round(left) + 'px';
  m.style.top = Math.round(top) + 'px';
  m.style.transformOrigin = `${fits ? 0 : w}px ${Math.round(r.top + r.height / 2 - top)}px`;
}
function closeSub() {
  $('#ctxsub').hidden = true;
  $('#ctxmenu .more.open')?.classList.remove('open');
}

function openMenu(x, y, items, icon) {
  const m = $('#ctxmenu');
  closeMenu();
  hideTooltip();
  fillMenu(m, items);
  m.classList.toggle('long', items.length > 14);
  m.hidden = false;
  // Its layout size: the rectangle on screen is still small at the start of the opening animation.
  const w = m.offsetWidth, h = m.offsetHeight;
  const within = (v, size, room) => Math.max(8, Math.min(v, room - size - 8));
  let left, top, fromX, fromY;
  if (icon) {
    // Over the middle of its icon (where it rests: the wave pushes it aside), just above the dock.
    const r = icon.getBoundingClientRect();
    fromX = r.left + r.width / 2 - (parseFloat(icon.style.getPropertyValue('--shift')) || 0);
    fromY = dock.getBoundingClientRect().top;
    left = within(fromX - w / 2, w, innerWidth);
    top = Math.max(8, fromY - h - 10);
    icon.classList.add('menu-open');
  } else {
    fromX = x;
    fromY = y;
    left = within(x, w, innerWidth);
    top = within(y + h + 8 > innerHeight ? y - h : y, h, innerHeight); // upwards where there is no room below
  }
  m.style.left = Math.round(left) + 'px';
  m.style.top = Math.round(top) + 'px';
  m.style.transformOrigin = `${Math.round(fromX - left)}px ${Math.round(fromY - top)}px`; // grows out of the icon or the click
}
let menuTurn = 0;
function closeMenu() {
  menuTurn++;
  $('#ctxmenu').hidden = true;
  closeSub();
  document.querySelector('.dash-item.menu-open')?.classList.remove('menu-open');
}
addEventListener('mousedown', (e) => { if (!$('#ctxmenu').hidden && !e.target.closest('.ctx')) closeMenu(); }, true);

// ================================================================ clicks on empty space
document.addEventListener('click', (e) => {
  if (e.target.closest('.win, .app, .ws-side, .ws-thumb, #dash, #search, .ctx, #dots, button')) return;
  if (state.mode === 'search') { $('#search-input').value = ''; runSearch(''); return; }
  if (state.mode === 'apps') { setMode('windows'); return; }
  api.hideOverview();
});
$('#show-apps .grid-button').innerHTML = ICONS.grid;
$('#show-apps').addEventListener('click', () => {
  if (state.mode === 'search') $('#search-input').value = '';
  setMode(state.mode === 'apps' ? 'windows' : 'apps');
});
// The menu Windows has on its Start button (Win+X), in the same order.
const LEAVE = { // label, question, what it means
  logout: ['logoutDots', 'logoutAsk', 'willSignOut'], shutdown: ['shutdownDots', 'shutdownAsk', 'appsWillClose'], restart: ['restartDots', 'restartAsk', 'appsWillClose'],
};
function systemMenu(ev) {
  const icon = $('#show-apps');
  const tool = (key, action) => ({ label: tr(key), run: () => api.system(action) });
  const ask = (action) => ({ label: tr(LEAVE[action][0]), run: () => openMenu(0, 0, [
    { head: tr(LEAVE[action][1]) }, { note: tr(LEAVE[action][2]) },
    { label: tr(action), danger: true, run: () => api.system(action) }, { label: tr('cancel'), run: () => {} },
  ], icon) });
  openMenu(ev.clientX, ev.clientY, [
    tool('sysApps', 'open:apps'), tool('sysPower', 'open:power'), tool('sysEvents', 'open:events'), tool('sysAbout', 'open:about'),
    tool('sysDevices', 'open:devices'), tool('sysNetwork', 'open:network'), tool('sysDisks', 'open:disks'), tool('sysComputer', 'open:computer'),
    tool('sysTerminal', 'open:terminal'), tool('sysTerminalAdmin', 'open:terminal-admin'),
    'sep',
    tool('taskManager', 'taskmgr'), tool('settings', 'open:settings'), tool('explorer', 'open:explorer'),
    { label: tr('sysSearch'), run: () => { setMode('windows'); $('#search-input').focus(); pulseSearch(); } },
    tool('sysRun', 'open:run'),
    'sep',
    { label: tr('sysLeave'), sub: [ask('logout'), tool('sleep', 'sleep'), ask('shutdown'), ask('restart')] },
    tool('sysDesktop', 'open:desktop'),
  ], icon);
}
// The field is ready to type in all the time; this shows where it is.
function pulseSearch() {
  if (!reduceMotion.matches) $('#search').animate({ transform: ['scale(1)', 'scale(1.05)', 'scale(1)'] }, { duration: 320, easing: 'ease-out' });
}
$('#show-apps').addEventListener('contextmenu', (ev) => { ev.preventDefault(); systemMenu(ev); });
$('#show-apps').addEventListener('mouseenter', () => showTooltip($('#show-apps'), tr('showApps')));
$('#show-apps').addEventListener('mouseleave', hideTooltip);

// ================================================================ open / close
let wallpaperUrl = null;   // something is set (so the card is never the grey placeholder)
let wallpaperKey = null;   // what is set: kind + url
// The still picture is decoded before it is put on the page, so the workspace never shows the grey
// placeholder first. Loaded at startup and re-checked on each open (the wallpaper may change).
// A video wallpaper (Wallpaper Engine) loads paused behind its preview picture, and plays only
// while the overview is on screen.
let wallpaperLoading = null;
const wpVideo = $('#wallpaper-video');
const wpCanvas = $('#wallpaper-canvas');
// (An opaque context — { alpha: false } — looks natural here but measured several times slower:
// it leaves the GPU path, and most frames of every animation then missed their slot.)
const wpCtx = wpCanvas.getContext('2d');
// The canvas is the screen in device pixels (at most 2560 wide): the biggest the card is ever drawn.
// Each monitor has its own picture, and gets it back when the overview returns to it. Until then, or if it never had
// one, it shows the last one there was: a new one takes a second, and over a game none is taken at all.
let canvasOf = ''; // '': not in use (a still picture)
const otherPictures = new Map(); // monitor and size -> canvas
function sizeWallpaperCanvas() {
  const w = Math.min(2560, Math.round(innerWidth * DPR));
  const h = Math.round(w * innerHeight / innerWidth);
  const here = `${monitorAt.x},${monitorAt.y} ${w}x${h}`;
  if (canvasOf === here) return false;
  let last = null;
  if (wpCanvas.classList.contains('ready')) {
    last = document.createElement('canvas');
    last.width = wpCanvas.width; last.height = wpCanvas.height;
    last.getContext('2d').drawImage(wpCanvas, 0, 0);
    if (otherPictures.size > 3) otherPictures.clear();
    otherPictures.set(canvasOf, last);
  }
  const own = otherPictures.get(here), from = own || last;
  otherPictures.delete(here);
  canvasOf = here;
  wpCanvas.width = w; // (this clears it: the caller draws again, if there is a video to draw)
  wpCanvas.height = h;
  if (from) {
    const k = Math.max(w / from.width, h / from.height);
    wpCtx.drawImage(from, (w - from.width * k) / 2, (h - from.height * k) / 2, from.width * k, from.height * k);
  }
  canvasHasPicture = !!own;
  paintedOver = null;
  return true;
}

// ---- Live wallpaper: Wallpaper Engine scenes and web wallpapers have no picture or video of their
// own to show, so while the overview is open the desktop's host window is captured (Windows
// Graphics Capture, through getDisplayMedia; main.js hands out only that window) into the same
// <video>, and the primary monitor's part of it is drawn like a video frame. It is the wallpaper
// exactly as on the desktop, behind every window. The capture draws the mouse pointer in and cannot
// be told not to, so the area around the pointer keeps the canvas's earlier picture, taken while the
// pointer was somewhere else. ("cursor: 'never'" is accepted and does nothing, Electron 45.) So the page has to
// know where the pointer is, also while it is not over this window but over the bar or the quick settings.
let wpLive = false;
let liveStream = null;
let liveStarting = null;
let liveSeed = false; // started only to put a first picture on the canvas, at load
let liveGeom = null;
let canvasHasPicture = false;
let monitorAt = { x: 0, y: 0 }; // top-left corner of the overview's monitor, screen DIPs
const TRAIL_MS = 300; // a frame may be this much older than what is known of the pointer
const cursorTrail = []; // { x, y, t, by }: pointer in screen DIPs, since when it was there, how far off it may have been meanwhile
function noteCursor(x, y, by = 0) {
  cursorTrail.push({ x, y, t: performance.now(), by });
  trimTrail();
}
// Asked for once a frame only: a quick hand may have been further out in between, and back.
function askedCursor({ x, y }) {
  const last = cursorTrail[cursorTrail.length - 1];
  noteCursor(x, y, last ? Math.min(250, Math.hypot(x - last.x, y - last.y) / 2) : 0);
}
// The point before the last TRAIL_MS stays: that is where the pointer was when they began.
function trimTrail() {
  const since = performance.now() - TRAIL_MS;
  while (cursorTrail.length > 1 && cursorTrail[1].t < since) cursorTrail.shift();
}
let pointerHere = false; // over this window: its moves come to the page
document.addEventListener('mousemove', (e) => { pointerHere = true; noteCursor(e.screenX, e.screenY); }, { passive: true });
document.documentElement.addEventListener('mouseleave', () => { pointerHere = false; });
const cursorPatch = document.createElement('canvas');
const cursorPatchCtx = cursorPatch.getContext('2d');

function startLive(seed = false) {
  liveSeed = seed;
  if (liveStream || liveStarting) return liveStarting;
  liveStarting = (async () => {
    const g = await api.wallpaperGeometry();
    if (!g || !wpLive) return;
    liveGeom = g;
    pointerHere = false; // until it moves
    noteCursor(g.cursor.x, g.cursor.y);
    // Full size (it spans every monitor; the default would shrink it to 1920 wide in all).
    const s = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: {
      frameRate: 30, width: { max: g.host.width }, height: { max: g.host.height } } });
    if (!wpLive || (!state.open && !liveSeed)) { s.getTracks().forEach((t) => t.stop()); return; }
    liveStream = s;
    wpVideo.srcObject = s;
    await wpVideo.play();
  })().catch((e) => console.log('live wallpaper: ' + e.message)).finally(() => { liveStarting = null; });
  return liveStarting;
}
function stopLive() {
  if (liveStream) liveStream.getTracks().forEach((t) => t.stop());
  liveStream = null;
  if (wpVideo.srcObject) wpVideo.srcObject = null;
}
// Canvas pixels of the area around the pointer's recent positions (the frame may lag behind it).
function cursorBox(s) {
  trimTrail();
  const pts = cursorTrail;
  if (!pts.length) return null;
  const ox = screenX - monitorAt.x, oy = screenY - monitorAt.y;
  const X = (p, more) => (p.x - monitorAt.x - ox + more) * s, Y = (p, more) => (p.y - monitorAt.y - oy + more) * s;
  const x = Math.max(0, Math.floor(Math.min(...pts.map((p) => X(p, -16 - p.by))))), y = Math.max(0, Math.floor(Math.min(...pts.map((p) => Y(p, -16 - p.by)))));
  const r = Math.min(wpCanvas.width, Math.ceil(Math.max(...pts.map((p) => X(p, 56 + p.by))))), b = Math.min(wpCanvas.height, Math.ceil(Math.max(...pts.map((p) => Y(p, 56 + p.by)))));
  return r > x && b > y ? { x, y, w: r - x, h: b - y } : null;
}
// Paints the pointer over with what lies left and right of it, mirrored, the one fading into the other; its upper
// and lower edges fade into the picture.
function paintOver({ x, y, w, h }) {
  const c = cursorPatchCtx;
  cursorPatch.width = w; cursorPatch.height = h; // (cleared)
  const left = Math.min(w, x), right = Math.min(w, wpCanvas.width - x - w); // how much there is
  if (left < 1 && right < 1) return;
  const mirrored = (from, width) => {
    c.setTransform(-1, 0, 0, 1, w, 0);
    c.drawImage(wpCanvas, from, y, width, h, 0, 0, w, h);
    c.resetTransform();
  };
  const fade = (x1, y1, ...stops) => {
    const g = c.createLinearGradient(0, 0, x1, y1);
    for (const [at, alpha] of stops) g.addColorStop(at, `rgba(0, 0, 0, ${alpha})`);
    c.globalCompositeOperation = 'destination-in';
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  };
  if (left >= 1) mirrored(x - left, left);
  if (right >= 1) {
    if (left >= 1) fade(w, 0, [0, 1], [1, 0]);
    c.globalCompositeOperation = 'destination-over';
    mirrored(x + w, right);
  }
  const edge = Math.min(0.5, 12 / h);
  fade(0, h, [0, y > 0 ? 0 : 1], [edge, 1], [1 - edge, 1], [1, y + h < wpCanvas.height ? 0 : 1]);
  c.globalCompositeOperation = 'source-over';
  wpCtx.drawImage(cursorPatch, x, y);
}
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
let paintedOver = null; // the part of the canvas that is no real picture yet
function drawLiveFrame() {
  const g = liveGeom;
  const vw = wpVideo.videoWidth;
  if (!g || !vw) return;
  const k = vw / g.host.width; // capture pixels per physical pixel
  const s = wpCanvas.width / innerWidth;
  const ox = screenX - monitorAt.x, oy = screenY - monitorAt.y;
  const box = cursorBox(s);
  const keep = box && canvasHasPicture;
  if (keep) {
    cursorPatch.width = box.w; cursorPatch.height = box.h;
    cursorPatchCtx.drawImage(wpCanvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  }
  wpCtx.drawImage(wpVideo,
    (g.monitor.left - g.host.left) * k, (g.monitor.top - g.host.top) * k, g.monitor.width * k, g.monitor.height * k,
    -ox * s, -oy * s, screen.width * s, screen.height * s);
  if (keep) {
    wpCtx.drawImage(cursorPatch, box.x, box.y);
    if (paintedOver && apart(paintedOver, box)) paintedOver = null;
  } else {
    // A first frame has nothing earlier to cover the pointer with. It stays painted over until the pointer moves away.
    if (box) paintOver(box);
    paintedOver = box;
  }
  canvasHasPicture = true;
  wallpaperArrived();
}
// Where a wallpaper of iw×ih lies on this page, in window CSS pixels. The desktop (Wallpaper Engine,
// or Windows in "fill" mode) covers the whole monitor, top bar strip included, while this window
// starts below the bar. Fitting the picture to the window instead (it used to) drew it 16 px lower
// and cropped differently, so at the full-size ends of every opening and closing the card did not
// line up with the real desktop and the picture visibly jumped into place.
function wallpaperRect(iw, ih) {
  const mw = screen.width, mh = screen.height;
  const ox = screenX - monitorAt.x, oy = screenY - monitorAt.y;
  const k = Math.max(mw / iw, mh / ih);
  const w = iw * k, h = ih * k;
  return { x: (mw - w) / 2 - ox, y: (mh - h) / 2 - oy, w, h };
}
// One video frame onto the canvas, laid out like the desktop does it.
function drawWallpaperFrame() {
  if (wpLive) return drawLiveFrame();
  const vw = wpVideo.videoWidth, vh = wpVideo.videoHeight;
  if (!vw || !vh) return;
  const s = wpCanvas.width / innerWidth; // canvas pixels per window CSS pixel
  const r = wallpaperRect(vw, vh);
  wpCtx.drawImage(wpVideo, r.x * s, r.y * s, r.w * s, r.h * s);
  wallpaperArrived();
}
// The still picture (shown until the video has a frame, or the Windows wallpaper), the same way.
// #wallpaper is laid out at the card's resting size, a fraction of the window.
let wpStill = null; // natural size of the still picture
let nextStill = null; // { url, size, color }: that of a new wallpaper which has no frame yet
function setStill({ url, size, color }) {
  nextStill = null;
  wpStill = size;
  $('#wallpaper').style.backgroundImage = url ? `url("${url.replace(/"/g, '%22')}")` : '';
  $('#wallpaper').style.backgroundColor = color || '';
  layoutStill();
}
// The canvas has a frame of the present wallpaper: it fades in over what was shown until now.
let onArrival = null;
function wallpaperArrived() {
  wpCanvas.classList.add('ready');
  if (nextStill) { const next = nextStill; setTimeout(() => { if (nextStill === next) setStill(next); }, 320); } // under the canvas, once that has faded in
  if (onArrival) onArrival();
}
function layoutStill() {
  const el = $('#wallpaper');
  if (!wpStill || !geom) { el.style.backgroundSize = 'cover'; el.style.backgroundPosition = 'center'; return; }
  const f = geom.big.w / innerWidth;
  const r = wallpaperRect(wpStill.w, wpStill.h);
  el.style.backgroundSize = `${r.w * f}px ${r.h * f}px`;
  el.style.backgroundPosition = `${r.x * f}px ${r.y * f}px`;
}
// A copy per video frame (30 a second), not per screen refresh. Paused video: no callbacks, the
// last frame just stays.
let wpFrameHandle = 0;
let asking = false;
async function wpFrame() {
  wpFrameHandle = wpVideo.requestVideoFrameCallback(wpFrame);
  if (wpLive && !pointerHere) {
    if (asking) return; // the main process is busy: the picture waits, rather than show the pointer
    const stream = liveStream;
    asking = true;
    try { askedCursor(await api.pointer()); } catch { return; } finally { asking = false; }
    if (stream !== liveStream) return;
  }
  drawWallpaperFrame();
  shareFrame();
  // One picture will do, or a few until the pointer has moved off it (sleepSoon ends that).
  if (wpLive && liveSeed && !state.open && canvasHasPicture && !paintedOver) stopLive();
}
wpVideo.addEventListener('loadeddata', () => { sizeWallpaperCanvas(); if (!wpLive) drawWallpaperFrame(); });
wpVideo.addEventListener('error', () => { if (nextStill) { wpCanvas.classList.remove('ready'); setStill(nextStill); } }); // a format that cannot be played
wpVideo.addEventListener('playing', () => {
  if (wpFrameHandle) wpVideo.cancelVideoFrameCallback(wpFrameHandle);
  wpFrameHandle = wpVideo.requestVideoFrameCallback(wpFrame);
});
function refreshWallpaper() {
  if (wallpaperLoading) return wallpaperLoading;
  wallpaperLoading = (async () => {
    let w = await api.wallpaper();
    if (typeof w === 'string') w = { kind: 'image', url: w, poster: null };
    if (!w) return;
    const key = w.kind + '|' + w.url;
    if (key === wallpaperKey) return;
    const color = w.kind === 'color' ? w.url : '';
    const still = w.kind === 'video' ? w.poster : w.kind === 'live' || color ? null : w.url;
    let size = null;
    if (still) {
      const img = new Image();
      img.src = still;
      await img.decode().catch(() => {});
      if (img.naturalWidth) size = { w: img.naturalWidth, h: img.naturalHeight };
    }
    // Changed while the overview is open: loading a video would hold the flight, so it lands first.
    if (wallpaperUrl && state.open) await new Promise((r) => setTimeout(r, 420));
    // What is shown stays until the new video or scene has its first frame, and then turns into it: no small
    // preview picture, and no grey card, in between.
    if (w.kind === 'image' || color || !wallpaperUrl) { wpCanvas.classList.remove('ready'); setStill({ url: still, size, color }); }
    else nextStill = { url: still, size };
    canvasHasPicture = false;
    otherPictures.clear();
    stopLive();
    wpLive = w.kind === 'live';
    wpParked = null;
    if (w.kind === 'video') { wpVideo.src = w.url; wpVideo.load(); } else { wpVideo.removeAttribute('src'); wpVideo.load(); }
    wallpaperKey = key;
    wallpaperUrl = w.url;
    if (state.open) wallpaperPlay();
    else if (!wpLive) sleepSoon(); // closed meanwhile: its video is let go like any other
  })().finally(() => { wallpaperLoading = null; });
  return wallpaperLoading;
}
// While the overview is closed its window is hidden, but Chromium keeps compositing the page of a
// hidden window here (the shell turns off native occlusion tracking, which the top bar needs), and
// the wallpaper card with its video and previews cost several percent of a core for nothing. So the
// page puts itself to sleep once the closing animation is over — nothing is painted at all —
// and wakes at the start of the next opening, before its first frame is laid out.
let wpPauseTimer = null;
// A paused video keeps its decoder and frame pool: with a 4K wallpaper that was ~280 MB in the GPU
// process for as long as the shell ran. Half a minute after closing, the video is let go (the canvas
// keeps its last frame, so the card looks the same); the next opening loads it again where it stopped.
const PARK_AFTER_MS = 30000;
let wpParked = null; // { url, time } while the video is let go
let wpParkTimer = null;
function parkVideo() {
  if (state.open || wpLive || wpParked || !wpVideo.getAttribute('src')) return;
  wpParked = { url: wpVideo.getAttribute('src'), time: wpVideo.currentTime };
  wpVideo.removeAttribute('src');
  wpVideo.load();
}
function unparkVideo() {
  const p = wpParked;
  wpParked = null;
  wpVideo.addEventListener('loadedmetadata', () => { try { wpVideo.currentTime = p.time; } catch { /* past the end */ } }, { once: true });
  wpVideo.src = p.url;
  wpVideo.load();
  wpVideo.play().catch(() => {});
}
// Counted from the key press; the flight lands some 450 ms after it. (At 380 ms the decoder woke up in its last frames.)
const WALLPAPER_AFTER_MS = 950;
function wallpaperPlay() {
  clearTimeout(wpPauseTimer);
  clearTimeout(wpParkTimer);
  // Over a game the wallpaper stands still: its decoder starting up held the overview for up to 60 ms.
  if (state.light && wpCanvas.classList.contains('ready')) return;
  // The capture starts once the opening animation is over (starting it costs frames); until then the
  // card shows the picture it kept from last time. A let-go video is loaded again at the same moment,
  // and a paused one plays on only then too: its decoder waking up and the first frames drawn into
  // the screen-sized canvas held the flight for 100 ms and more while a game had the GPU busy.
  if (wpLive) wpPauseTimer = setTimeout(() => { if (state.open) startLive(); }, WALLPAPER_AFTER_MS);
  else if (wpParked) wpPauseTimer = setTimeout(() => { if (state.open && wpParked) unparkVideo(); }, WALLPAPER_AFTER_MS);
  else if (wpVideo.getAttribute('src')) wpPauseTimer = setTimeout(() => { if (state.open) wpVideo.play().catch(() => {}); }, WALLPAPER_AFTER_MS);
}
let asleepSince = -Infinity;
let cold = true; // nothing was drawn for a while
function wake() {
  if (document.documentElement.classList.contains('asleep')) cold = performance.now() - asleepSince > 15000;
  clearTimeout(wpPauseTimer);
  clearTimeout(wpParkTimer);
  document.documentElement.classList.remove('asleep');
}
function sleepSoon() { // after the closing animation
  clearTimeout(wpPauseTimer);
  wpPauseTimer = setTimeout(() => {
    if (state.open) return;
    if (wpLive) stopLive();
    else { wpVideo.pause(); clearTimeout(wpParkTimer); wpParkTimer = setTimeout(parkVideo, PARK_AFTER_MS); }
    dropShot(true);
    asleepSince = performance.now();
    $('#results-list').textContent = ''; // the next opening begins without them
    document.documentElement.classList.add('asleep');
  }, 700);
}
const upTo = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
// While the overview is closed: the wallpaper is found and its first frame put on the canvas, so the next
// opening has it at once; then the page sleeps. At the start, and when Wallpaper Engine starts or ends.
async function prepareWallpaper() {
  if (state.open) return refreshWallpaper();
  wake();
  const frame = new Promise((r) => { onArrival = r; });
  await refreshWallpaper();
  if (!state.open && wpLive) { canvasHasPicture = false; startLive(true); } // a picture of how it looks now
  if (wpLive || nextStill || (wpVideo.getAttribute('src') && !wpCanvas.classList.contains('ready'))) await upTo(frame, 10000);
  onArrival = null;
  if (!state.open) sleepSoon();
}
prepareWallpaper();
api.on('wallpaper:changed', prepareWallpaper);

// The window in front, as it is on the screen: it comes after the rest (it takes the longest). Its pixels
// come straight from the capture helper, over a port of its own: made into a JPEG, sent by way of the main
// process and decoded here, they held every opening up for 30 ms more.
let frontCame = null, onFront = null;
api.on('overview:front', (f) => { frontCame = f; if (onFront) onFront(); });
let shotWanted = 0, shot = null;
// Begun when Win goes down, it can be here before the overview is told to open; it is not, after Win+<key>.
let earlyShot = null, earlyTimer = null, shotSeen = 0;
addEventListener('message', (e) => {
  if (e.source !== window || e.data !== 'front:port' || !e.ports[0]) return;
  e.ports[0].onmessage = (m) => {
    if (m.data.id !== shotWanted) {
      if (m.data.id <= shotSeen) return; // too late
      earlyShot = m.data;
      clearTimeout(earlyTimer);
      earlyTimer = setTimeout(() => { earlyShot = null; }, 1000);
      return;
    }
    shot = m.data;
    if (onFront) onFront();
  };
});
const frontCanvas = document.createElement('canvas');
frontCanvas.className = 'front';
const frontCtx = frontCanvas.getContext('2d');
function showShot(el, s) {
  frontCanvas.width = s.width;
  frontCanvas.height = s.height;
  frontCtx.putImageData(new ImageData(new Uint8ClampedArray(s.data.buffer || s.data, s.data.byteOffset || 0, s.width * s.height * 4), s.width, s.height), 0, 0);
  el.querySelector('.frame').appendChild(frontCanvas);
}
// The preview proper takes over: made for its size, it is the sharper one there.
function dropShot(atOnce) {
  if (!frontCanvas.isConnected) return;
  const away = () => { frontCanvas.remove(); frontCanvas.width = frontCanvas.height = 1; };
  for (const a of frontCanvas.getAnimations()) a.cancel();
  if (atOnce || reduceMotion.matches) { away(); return; }
  frontCanvas.animate({ opacity: [1, 0] }, { duration: 140, delay: 80, fill: 'forwards' }).onfinish = away;
}
// -> { hwnd, picture } or null; or null with `shot` set
async function frontPicture(token) {
  const came = () => shot || (frontCame && frontCame.token === token);
  if (!came()) await upTo(new Promise((r) => { onFront = () => { if (came()) r(); }; }), 200);
  onFront = null;
  const f = frontCame;
  frontCame = null;
  return f && f.token === token && f.picture ? f : null;
}
api.on('overview:open', async ({ windows, desks, mode, light, thumbs, front, token, resume, place }) => {
  document.querySelectorAll('.launch').forEach((el) => el.classList.remove('launch')); // the icon started last time is there again
  state.open = true;
  state.light = !!light; // over a game: no moving previews, no moving wallpaper
  shotWanted = front || 0;
  shot = front && earlyShot && earlyShot.id === front ? earlyShot : null;
  earlyShot = null;
  if (front) shotSeen = front;
  if (place) {
    monitorAt = { x: place.monitorX, y: place.monitorY };
    // Opened on another monitor than last time: the window's new size has to arrive here first.
    const until = performance.now() + 200;
    while ((Math.abs(innerWidth - place.width) > 1 || Math.abs(innerHeight - place.height) > 1) && performance.now() < until) await new Promise((r) => setTimeout(r, 8));
    if (!state.open) return;
  }
  if (canvasOf && sizeWallpaperCanvas()) drawWallpaperFrame();
  wake();
  unsettle();
  dockReset();
  resumeMoving(resume && body.classList.contains('closing'));
  const relaid = !desks !== !state.desks;
  take({ windows, desks });
  state.thumbs = thumbs || {};
  flightThumbs = null;
  closeMenu();
  hideTooltip();
  // A changed wallpaper gets a moment to decode (normally it is already there).
  const wp = refreshWallpaper();
  if (!wallpaperUrl) await upTo(wp, 150);
  if (!state.open) return;
  wallpaperPlay();
  const input = $('#search-input');
  input.value = '';
  searchIn(false);
  prevResultIds = [];
  applyGeometry();
  if (relaid) renderGrid();
  if (resume && body.classList.contains('closing')) {
    // Reopened while still closing: turn around from wherever the animation is, no jump.
    body.classList.remove('closing');
    setMode(mode === 'apps' ? 'apps' : 'windows');
    renderWindows('layout');
    renderDesks();
    renderDash();
    pendingStart = null;
    settleSoon();
    api.ready(token);
    input.focus();
    return;
  }
  body.classList.remove('closing');
  body.classList.add('pre-open', 'no-anim');
  dropShot(true);
  setMode(mode === 'apps' ? 'apps' : 'windows');
  setWorkspaceTransform('full');
  renderWindows();
  renderDesks();
  paintDesks();
  renderDash();
  void body.offsetWidth;
  body.classList.remove('no-anim');
  pendingStart = startOpening;
  if (front) {
    const f = await frontPicture(token);
    const s = shot;
    shotWanted = 0;
    shot = null;
    if (!state.open || pendingStart !== startOpening) return;
    const el = s && winEl(s.hwnd);
    if (el) {
      showShot(el, s);
      renderWindows();
    }
    if (f) {
      state.thumbs[f.hwnd] = f.picture;
      // Straight into its place, to be waited for below (updateWin would swap it in some time later).
      const frame = winEl(f.hwnd)?.querySelector('.frame'), img = frame?.querySelector('img.thumb');
      if (img) { frame.dataset.src = f.picture.url; img.src = f.picture.url; }
      renderWindows();
    }
  }
  // The pictures are decoded before the window is shown: decoded while the first frames are drawn,
  // they held the flight still for a few frames and then it jumped.
  const imgs = [...document.querySelectorAll('#windows img.thumb')];
  await upTo(Promise.all(imgs.map((i) => i.decode().catch(() => {}))), 120);
  // After a pause the graphics card has to prepare everything anew, and that went on into the flight. The frame after
  // next is not begun before this one is drawn, so then the overview is ready indeed. (Otherwise it is by now, but not
  // over a game: the picture of it was missing from the first frame, which was a dark flash.)
  if (cold || light) await upTo(new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), 40);
  if (!state.open || pendingStart !== startOpening) return;
  // The main process shows the window once this frame is laid out, then sends 'overview:shown'.
  api.ready(token);
});

// Once the previews have landed, they are redrawn crisp at their resting size (see overview.css).
let settleTimer = null;
let liveStart = null;
function unsettle() { clearTimeout(settleTimer); clearTimeout(liveStart); body.classList.remove('settled', 'opening'); }
function settleSoon() {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    if (!state.open || body.classList.contains('closing')) return;
    body.classList.add('settled');
    body.classList.remove('opening');
    applyFlightThumbs();
    dropShot();
    paintDesks(); // the wallpaper may have moved on, or only now have its first frame
    // One thing at a time: previews drawn anew, moving previews, the wallpaper's video (see WALLPAPER_AFTER_MS).
    liveStart = setTimeout(startMoving, 200);
  }, 420);
}

let pendingStart = null;
function startOpening() {
  if (!state.open || !body.classList.contains('pre-open')) return;
  body.classList.remove('pre-open');
  body.classList.add('opening');
  setWorkspaceTransform(state.mode === 'apps' ? 'small' : 'normal');
  placeAll('layout');
  settleSoon();
  if (state.mode === 'apps') animateGridPage();
  $('#search-input').focus();
}
// Debug aid (only visible in the shell's debug log): frame pacing of each animation, and any
// long task that blocked this page's thread.
function sampleFrames(tag, ms = 700) {
  const t0 = performance.now();
  let last = t0;
  const d = [];
  const tick = (t) => {
    d.push(t - last);
    last = t;
    if (t - t0 < ms) return requestAnimationFrame(tick);
    const n = d.length - 1; // the first interval is the wait for the first frame
    const rest = d.slice(1);
    const sorted = [...rest].sort((a, b) => a - b);
    const pct = (p) => (sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] || 0).toFixed(1);
    let at = d[0];
    const slowAt = rest.map((x) => { at += x; return x > 20 ? `${Math.round(x)}@${Math.round(at)}` : null; }).filter(Boolean).join(' ');
    console.log(`frames ${tag}: first=${d[0].toFixed(0)}ms n=${n} avg=${(rest.reduce((a, b) => a + b, 0) / Math.max(1, n)).toFixed(1)}ms p50=${pct(0.5)} p95=${pct(0.95)} p99=${pct(0.99)} max=${Math.max(0, ...rest).toFixed(0)}ms over9=${rest.filter((x) => x > 9).length} slow(>20ms)=${rest.filter((x) => x > 20).length} ${slowAt}`);
  };
  requestAnimationFrame(tick);
}
try { new PerformanceObserver((l) => l.getEntries().forEach((e) => console.log(`longtask ${e.duration.toFixed(0)}ms`))).observe({ type: 'longtask', buffered: false }); } catch { /* not supported */ }

// On screen now: the flight starts with the next frame (its start state was laid out before the
// window was shown, and matches the screen). Waiting two frames, as before, held that state still
// for up to 150 ms when the GPU was busy with a game. Frames can be late right after a show, so a
// timer makes sure the overview never stays stuck in its start state.
// token: the main process waits for the first frame to be on the screen. Nothing says when it is, but with some of them
// not put there yet no more are asked for: the fifth comes only then.
const FRAMES_UNSEEN = 5;
api.on('overview:shown', (token) => {
  if (token) { let n = 0; const next = () => { if (++n < FRAMES_UNSEEN) requestAnimationFrame(next); else api.ready(token); }; requestAnimationFrame(next); }
  sampleFrames('open');
  farewellSoon(750); // of a program on the dock that went while the overview was closed
  const run = pendingStart;
  pendingStart = null;
  if (!run) return;
  let done = false;
  const go = () => { if (!done) { done = true; run(); } };
  requestAnimationFrame(go);
  setTimeout(go, 40);
});

// Fresh pictures that come while the previews are flying wait until they have landed: swapping one
// in mid-flight had a preview that was scaled up to a whole screen drawn again at that size, which
// held the flight for up to 175 ms. Until then the previous picture of that window is shown.
let flightThumbs = null;
function applyFlightThumbs() {
  if (!flightThumbs) return;
  Object.assign(state.thumbs, flightThumbs);
  flightThumbs = null;
  renderWindows();
  renderDesks();
}
api.on('overview:thumbs', (thumbs) => {
  if (state.open && !body.classList.contains('settled')) { flightThumbs = Object.assign(flightThumbs || {}, thumbs); return; }
  Object.assign(state.thumbs, thumbs);
  renderWindows();
  renderDesks();
});

api.on('overview:mode', (mode) => setMode(mode));

api.on('overview:close', ({ target, instant, place } = {}) => {
  if (sliding) sliding.land();
  // The chosen window is on another workspace, which is on screen already: its windows are what flies.
  const chosen = target && !instant && state.desks && state.all.find((w) => w.hwnd === target);
  if (chosen && chosen.desk !== state.desks.current) {
    take(onDesk(chosen.desk));
    body.classList.add('no-anim');
    renderWindows('layout');
    renderDesks();
    void body.offsetWidth;
    body.classList.remove('no-anim');
  }
  state.open = false;
  pendingStart = null;
  endDrag(true);
  freezeMoving();
  unsettle(); // layers are promoted again before the flight back
  dockReset();
  closeMenu();
  hideTooltip();
  sleepSoon();
  if (instant) { body.classList.add('pre-open'); return; } // never shown: stay in the start state
  sampleFrames('close', 400);
  body.classList.remove('pre-open');
  body.classList.add('closing');
  setWorkspaceTransform('full');
  closeFlight(target || 0, place);
});

async function loadApps() {
  if (crumbling) { reloadLater = true; return; }
  const list = await api.listApps();
  if (crumbling) { reloadLater = true; return; }
  for (const [id, g] of ghosts) if (list.some((a) => a.id === id)) ghosts.delete(id); else list.splice(Math.min(g.at, list.length), 0, g.app); // installed again, or still to be seen off
  state.catalog = list;
  state.favorites = await api.getFavorites();
  byId.clear(); byExe.clear(); matchers.clear();
  for (const a of state.catalog) {
    byId.set(a.id, a);
    if (a.exe && !byExe.has(a.exe.toLowerCase())) byExe.set(a.exe.toLowerCase(), a);
  }
  state.favorites.forEach((id) => requestIcon(id, dashIcon()));   // dash first
  state.catalog.forEach((a) => requestIcon(a.id, gridIcon()));
  if (!geom) applyGeometry();
  renderGrid();
  renderDash();
}
api.on('apps:ready', loadApps);
// Programs that were updated: their icons may be new ones.
api.on('apps:icons', (ids) => {
  for (const key of [...iconCache.keys()]) {
    const at = key.lastIndexOf('@'), id = key.slice(0, at);
    if (ids.includes(id)) { iconCache.delete(key); requestIcon(id, Number(key.slice(at + 1))); }
  }
});
api.on('favorites:changed', (ids) => { state.favorites = ids; renderDash(); });

// Another size of the dock or the app icons.
let sizesKey = '';
addEventListener('prefs', () => {
  const key = dockSize() + ' ' + gridSize().icon;
  if (key === sizesKey) return;
  const first = !sizesKey && key === DOCK.medium + ' ' + GRID.medium.icon; // what the page starts with
  sizesKey = key;
  if (first) return;
  applyGeometry();
  setWorkspaceTransform(state.open ? (state.mode === 'apps' ? 'small' : 'normal') : 'full');
  renderWindows();
  renderDesks();
  renderGrid();
  renderDash();
  if (sizeWallpaperCanvas()) drawWallpaperFrame();
});

addEventListener('resize', () => {
  applyGeometry();
  if (!body.classList.contains('closing')) setWorkspaceTransform(state.mode === 'apps' ? 'small' : 'normal');
  renderWindows();
  renderDesks();
  renderGrid();
  renderDash();
  // (Closed, it is on its way to another monitor: see 'overview:open'.)
  if (state.open && canvasOf && sizeWallpaperCanvas()) drawWallpaperFrame();
});

applyGeometry();
setWorkspaceTransform('full'); // the resting state matches the desktop, so a stale frame never shows a card
api.listApps().then((l) => { if (l.length) loadApps(); });
