// The Alt+Tab panel. What is chosen is kept by the main process (switcher.js there): this page shows it, and
// tells it what the mouse points at.
const api = window.shellApi;
const panel = document.getElementById('panel'), ring = document.getElementById('ring');
const itemsEl = document.getElementById('items'), title = document.getElementById('title');
const body = document.body;

const SIDE = 30, TOP = 30, BOTTOM = 72, GAP_X = 30, GAP_Y = 50; // around and between the previews
const HALO = 12;      // how far the frame reaches around the chosen one
const HALO_ICON = 26; // and below it, where the app's icon hangs over the edge

let items = []; // { hwnd, title, minimized, el, x, y, w, h, row }
let index = 0;
let turn = 0;   // each opening has its own: whatever belongs to an earlier one gives up
let live = null;
let screenSize = { w: 0, h: 0 };

// Rows of equal height, evenly filled: as few as leave the previews a good size, else as large as they fit.
// keep: the height they have already (one was closed): they only move together, in as few rows as fit.
function layout(list, W, H, keep) {
  const aspect = (it) => Math.max(0.6, Math.min(2.2, it.aspect || 1.6));
  const gaps = (r) => (r.length - 1) * GAP_X;
  let best = null;
  for (let n = 1; n <= list.length; n++) {
    const per = Math.ceil(list.length / n);
    const rows = [];
    for (let i = 0; i < list.length; i += per) rows.push(list.slice(i, i + per));
    const h = Math.floor(Math.min(210, H * 0.24, (H * 0.88 - TOP - BOTTOM - (rows.length - 1) * GAP_Y) / rows.length,
      ...rows.map((r) => (W * 0.9 - 2 * SIDE - gaps(r)) / r.reduce((s, it) => s + aspect(it), 0))));
    if (keep) {
      if (h < keep && n < list.length) continue;
      best = { h: keep, rows };
      break;
    }
    if (!best || h > best.h) best = { h, rows };
    if (h >= 150) break;
  }
  const { h, rows } = best;
  const widths = rows.map((r) => r.reduce((s, it) => s + Math.round(aspect(it) * h), gaps(r)));
  const width = Math.max(260, ...widths);
  rows.forEach((r, n) => {
    let x = SIDE + (width - widths[n]) / 2;
    for (const it of r) {
      Object.assign(it, { x, y: TOP + n * (h + GAP_Y), w: Math.round(aspect(it) * h), h, row: n });
      x += it.w + GAP_X;
    }
  });
  return { width: width + 2 * SIDE, height: TOP + BOTTOM + rows.length * h + (rows.length - 1) * GAP_Y };
}

function picture(it, url) {
  const old = it.el.querySelector('img.thumb');
  if (old) { old.src = url; return; }
  const img = document.createElement('img');
  img.className = 'thumb';
  img.src = url;
  it.el.querySelector('.frame').prepend(img);
}

// The frame glides from where it is seen now, by transform alone: animating its size would have the page laid
// out and painted anew for every frame.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let box = { w: 1, h: 1 };
function moveRing(x, y, w, h) {
  const m = new DOMMatrix(getComputedStyle(ring).transform);
  const from = `translate(${m.e}px, ${m.f}px) scale(${box.w * m.a / w}, ${box.h * m.d / h})`;
  const to = `translate(${x}px, ${y}px)`;
  for (const a of ring.getAnimations()) a.cancel();
  box = { w, h };
  Object.assign(ring.style, { width: w + 'px', height: h + 'px', transform: to });
  if (body.classList.contains('still') || reduceMotion.matches || document.documentElement.classList.contains('no-motion')) return;
  ring.animate({ transform: [from, to + ' scale(1, 1)'] }, { duration: 170, easing: 'cubic-bezier(0.25, 0.6, 0.3, 1)' });
}

function select(i) {
  if (!items[i]) return;
  items.forEach((it, n) => it.el.classList.toggle('selected', n === i));
  const it = items[i];
  moveRing(it.x - HALO, it.y - HALO, it.w + 2 * HALO, it.h + HALO + HALO_ICON);
  if (title.textContent !== it.title) {
    title.textContent = it.title;
    title.classList.remove('fresh');
    void title.offsetWidth;
    title.classList.add('fresh');
  }
  index = i;
}
// Chosen on this page (the mouse, the arrows up and down).
function choose(i) {
  if (i === index || !items[i]) return;
  select(i);
  api.switcherPoint(items[i].hwnd);
}

function clear() {
  turn++;
  if (live) live.stop();
  live = null;
  itemsEl.replaceChildren();
  items = [];
}
function put(size) {
  panel.style.width = size.width + 'px';
  panel.style.height = size.height + 'px';
  for (const it of items) Object.assign(it.el.style, { left: it.x + 'px', top: it.y + 'px', width: it.w + 'px', height: it.h + 'px' });
}

api.on('switcher:open', async (d) => {
  clear();
  const mine = turn;
  body.classList.remove('shown');
  body.classList.add('still');
  items = d.windows;
  for (const it of items) {
    it.el = document.createElement('div');
    it.el.className = 'item' + (it.minimized ? ' minimized' : '');
    it.el.innerHTML = '<div class="frame"></div><div class="shut">' + ICONS.close + '</div>';
    if (it.thumb) picture(it, it.thumb);
    if (it.icon) {
      const icon = document.createElement('img');
      icon.className = 'appicon';
      icon.draggable = false;
      icon.src = it.icon;
      it.el.appendChild(icon);
    }
  }
  screenSize = { w: d.width, h: d.height };
  put(layout(items, d.width, d.height));
  itemsEl.append(...items.map((it) => it.el));
  select(d.index);
  await Promise.race([
    Promise.all([...itemsEl.querySelectorAll('img')].map((i) => i.decode().catch(() => {}))),
    new Promise((r) => setTimeout(r, 200)),
  ]);
  if (mine === turn) api.ready(d.token);
});

let pointer = null; // where it was when the panel came up: lying there, it chooses nothing
api.on('switcher:shown', async () => {
  const mine = turn;
  pointer = null;
  void panel.offsetWidth;
  body.classList.add('shown');
  requestAnimationFrame(() => body.classList.remove('still'));
  // Alive once the panel has come up: starting the capture must not hold up the animation, and a quick Alt+Tab is
  // over before it would be worth it.
  await new Promise((r) => setTimeout(r, 220));
  if (mine !== turn || !window.PREFS || window.PREFS.livePreviews === false) return;
  try {
    const all = await api.switcherLive(Object.fromEntries(items.filter((it) => !it.minimized).map((it) => [it.hwnd, Math.round(it.w * devicePixelRatio)])));
    if (!all || mine !== turn) return;
    const got = await showLive(all, (hwnd) => {
      const it = items.find((i) => String(i.hwnd) === hwnd);
      return it && { frame: it.el.querySelector('.frame'), w: it.w, h: it.h };
    }, () => mine === turn);
    if (mine === turn) live = got; else if (got) got.stop();
  } catch (e) { api.liveFailed('Alt+Tab, ' + e.message); }
});
api.on('switcher:select', select);
api.on('switcher:thumb', ({ hwnd, url }) => { const it = items.find((i) => i.hwnd === hwnd); if (it) picture(it, url); });
// Told to close: faded while it does; one that asks something first comes back.
api.on('switcher:shutting', ({ hwnd, on }) => { const it = items.find((i) => i.hwnd === hwnd); if (it) it.el.classList.toggle('shutting', on); });
// Closed: it shrinks away, and the others move together.
api.on('switcher:remove', ({ hwnd, index: next }) => {
  const gone = items.find((i) => i.hwnd === hwnd);
  if (!gone) return;
  const still = reduceMotion.matches || document.documentElement.classList.contains('no-motion');
  const was = new Map(items.map((it) => [it, it.el.getBoundingClientRect()]));
  const before = { width: panel.offsetWidth, height: panel.offsetHeight };
  for (const it of items) for (const a of it.el.getAnimations()) a.cancel();
  for (const a of panel.getAnimations()) if (!a.transitionProperty) a.cancel();
  items = items.filter((it) => it !== gone);
  put(layout(items, screenSize.w, screenSize.h, gone.h));
  pointer = null; // what comes to lie under a resting mouse is not chosen by it
  select(next);
  if (still) { gone.el.remove(); return; }
  const o = { duration: 220, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' };
  const after = { width: panel.offsetWidth, height: panel.offsetHeight };
  const base = panel.getBoundingClientRect();
  // The panel shrinks about its middle: what lies on it starts as far off as its corner has to go.
  const shift = { x: (before.width - after.width) / 2, y: (before.height - after.height) / 2 };
  for (const it of items) {
    const r = was.get(it);
    const x = r.left - (base.left + it.x) + shift.x, y = r.top - (base.top + it.y) + shift.y;
    if (x || y) it.el.animate({ transform: [`translate(${x}px, ${y}px)`, 'none'] }, o);
  }
  panel.animate({ width: [before.width + 'px', after.width + 'px'], height: [before.height + 'px', after.height + 'px'] }, o);
  gone.el.classList.add('gone');
  gone.el.animate({ opacity: [1, 0], transform: ['none', 'scale(0.8)'] }, { duration: 130, easing: 'ease-in', fill: 'forwards' }).onfinish = () => gone.el.remove();
});
// Up and down: the nearest one in the next row.
api.on('switcher:row', (dir) => {
  const from = items[index];
  if (!from) return;
  const middle = from.x + from.w / 2;
  const row = items.filter((it) => it.row === from.row + dir);
  if (row.length) choose(items.indexOf(row.sort((a, b) => Math.abs(a.x + a.w / 2 - middle) - Math.abs(b.x + b.w / 2 - middle))[0]));
});
api.on('switcher:close', () => {
  const mine = ++turn;
  if (live) live.freeze();
  body.classList.remove('shown');
  setTimeout(() => { if (mine === turn) clear(); }, 160); // hidden by now: no pictures kept, and no capture
});

const under = (e) => { const el = e.target.closest('.item'); return el ? items.findIndex((it) => it.el === el) : -1; };
addEventListener('mousemove', (e) => {
  if (!body.classList.contains('shown')) return;
  if (!pointer) { pointer = { x: e.screenX, y: e.screenY }; return; }
  if (Math.hypot(e.screenX - pointer.x, e.screenY - pointer.y) < 4) return;
  const i = under(e);
  if (i >= 0) choose(i);
});
addEventListener('mousedown', (e) => {
  if (!body.classList.contains('shown') || e.button > 1) return;
  const i = under(e);
  if (i >= 0 && (e.button === 1 || e.target.closest('.shut'))) { e.preventDefault(); api.switcherShut(items[i].hwnd); return; }
  if (e.button !== 0) return;
  if (i >= 0) api.switcherPick(items[i].hwnd);
  else if (!e.target.closest('#panel')) api.switcherCancel();
});
