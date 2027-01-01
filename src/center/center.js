// Gnomish Center, the page: the installer wizard and the settings pages, in English or Russian
// (i18n.js). The language is the shell's too; switching it redraws
// what is on screen in place.
const api = window.center;
const $ = (s, r = document) => r.querySelector(s);

// ---------------------------------------------------------------- tiny DOM helper
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
const svg = (markup) => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

// ---------------------------------------------------------------- language
const LANGS = [['en', 'English', 'EN'], ['ru', 'Русский', 'RU']];
let LANG = 'en';
function t(key, ...args) {
  const v = (I18N[LANG] && I18N[LANG][key]) ?? I18N.en[key];
  return typeof v === 'function' ? v(...args) : v;
}
// A text with bold parts (B(...) in i18n.js) as nodes.
const rich = (parts) => parts.map((p) => (typeof p === 'object' && p ? h('b', {}, p.bold) : p));
const wantedLang = () => P.language;
const percent = (n) => TEXTS.text(LANG, 'percent', n);

// ---------------------------------------------------------------- icons (16px, Adwaita-like)
const S = (body) => `<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const I = {
  heart: S('<path fill="currentColor" d="M8 13.6C3.9 10.7 1.9 8.5 1.9 6A3.1 3.1 0 0 1 8 4.7 3.1 3.1 0 0 1 14.1 6c0 2.5-2 4.7-6.1 7.6z"/>'),
  ...ICONS,
  palette: S('<path d="M8 1.8a6.2 6.2 0 1 0 0 12.4c1 0 1.5-.6 1.5-1.3 0-1-.9-1.2-.9-2s.6-1.3 1.6-1.3h1.6c1.5 0 2.4-1 2.4-2.4 0-3-2.8-5.4-6.2-5.4z"/><circle cx="5" cy="6.6" r=".9" fill="currentColor" stroke="none"/><circle cx="8" cy="4.6" r=".9" fill="currentColor" stroke="none"/><circle cx="11" cy="6.2" r=".9" fill="currentColor" stroke="none"/>'),
  panel: S('<rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2"/>').replace('</svg>', '<rect x="1.8" y="2.6" width="12.4" height="3.2" rx="1" fill="currentColor"/></svg>'),
  behavior: ICONS.pointer,
  info: S('<circle cx="8" cy="8" r="6.2"/><path d="M8 7.2v4"/>').replace('</svg>', '<circle cx="8" cy="4.9" r=".95" fill="currentColor" stroke="none"/></svg>'),
  sparkle: S('<path d="M8 1.6c.5 3.4 1.9 4.9 5.4 5.4-3.5.5-4.9 2-5.4 5.4C7.5 9 6.1 7.5 2.6 7c3.5-.5 4.9-2 5.4-5.4z"/><path d="M13 11.4v2.6M11.7 12.7h2.6" stroke-width="1.3"/>'),
  island: S('<rect x="1.6" y="5" width="12.8" height="6" rx="3"/>').replace('</svg>', '<circle cx="4.8" cy="8" r="1.3" fill="#ff6b5e" stroke="none"/></svg>'),
  monitor: S('<rect x="1.6" y="2.4" width="12.8" height="8.8" rx="1.6"/><path d="M5.6 14h4.8M8 11.2V14"/>'),
  login: S('<path d="M9.5 2.2h2.8c.8 0 1.4.6 1.4 1.4v8.8c0 .8-.6 1.4-1.4 1.4H9.5"/><path d="M2.2 8h7.6M6.8 5l3 3-3 3"/>'),
  rocket: S('<path d="M9.6 2.2c2-.6 3.6-.6 4.2 0 .6.6.6 2.2 0 4.2l-4.6 4.6-4.2-4.2z"/><path d="M5.6 6.4 3.2 6.6l-1.4 1.6 2.6.8M9.6 10.4l-.2 2.4-1.6 1.4-.8-2.6M3.6 12.4l-1.4 1.4"/><circle cx="10.4" cy="5.6" r="1" fill="currentColor" stroke="none"/>'),
  windows: S('<rect x="1.6" y="3.4" width="8.6" height="7.4" rx="1.4"/><rect x="5.8" y="5.8" width="8.6" height="7.4" rx="1.4"/>'),
};

// The app's logo (build/icon.svg), split into parts so it can assemble itself.
const LOGO = `<svg viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="lg-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3a40"/><stop offset="1" stop-color="#1f1f23"/></linearGradient>
    <linearGradient id="lg-ws" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#62a0ea"/><stop offset="1" stop-color="#1c71d8"/></linearGradient>
    <clipPath id="lg-tile"><rect x="8" y="8" width="240" height="240" rx="56"/></clipPath>
  </defs>
  <g class="p-tile"><g clip-path="url(#lg-tile)">
    <rect x="8" y="8" width="240" height="240" fill="url(#lg-bg)"/>
    <g class="p-bar"><rect x="8" y="8" width="240" height="40" fill="#000"/>
      <rect class="p-pill" x="44" y="23.5" width="34" height="9" rx="4.5" fill="#fff"/>
      <circle cx="210" cy="28" r="5" fill="#fff" opacity=".85"/></g>
  </g></g>
  <g class="p-ws"><rect x="38" y="66" width="180" height="110" rx="16" fill="url(#lg-ws)"/></g>
  <rect class="p-w1" x="54" y="84" width="72" height="52" rx="8" fill="#fff" opacity=".94"/>
  <rect class="p-w2" x="132" y="102" width="72" height="52" rx="8" fill="#fff" opacity=".7"/>
  <g class="p-dash"><rect x="64" y="192" width="128" height="34" rx="17" fill="#fff" opacity=".16"/></g>
  <circle class="p-dot" cx="88" cy="209" r="9" fill="#f6d32d"/>
  <circle class="p-dot" cx="116" cy="209" r="9" fill="#e66100"/>
  <circle class="p-dot" cx="144" cy="209" r="9" fill="#2ec27e"/>
  <circle class="p-dot" cx="172" cy="209" r="9" fill="#fff" opacity=".8"/>
</svg>`;

// ---------------------------------------------------------------- state
let info = null;   // what center:info said
let P = {};        // prefs (shared with the shell)
const binders = new Set(); // refresh functions of the controls on screen
function bind(el, fn) { el._bind = fn; binders.add(fn); fn(); return el; }
function refresh() { for (const fn of [...binders]) fn(); }
// Controls whose page has gone are dropped from the refresh list.
function prune(root) { root.querySelectorAll('*').forEach((el) => { if (el._bind) binders.delete(el._bind); }); }

function applyPrefs(p) {
  if (!p) return;
  P = p;
  const root = document.documentElement;
  root.style.setProperty('--accent', p.accentColor);
  root.style.setProperty('--accent-hover', p.accentHover);
  root.classList.toggle('no-motion', !p.animations);
  root.dataset.bar = p.barStyle; // the preview wears the same looks (center.css)
  root.dataset.menus = p.menuStyle;
  root.dataset.overview = p.overviewStyle;
  if (info && wantedLang() !== LANG) relocalize();
  refresh();
}
let prefTurn = 0;
async function setPrefs(patch) {
  const turn = ++prefTurn;
  applyPrefs({ ...P, ...patch, ...(info.accents[patch.accent] ? { accentColor: info.accents[patch.accent] } : {}) });
  const saved = await api.setPrefs(patch);
  if (turn === prefTurn) applyPrefs(saved); // an older answer must not undo a newer change on screen
}
const setPref = (key, value) => setPrefs({ [key]: value });

// ---------------------------------------------------------------- controls
function switchEl(get) {
  const el = h('button', { class: 'switch', role: 'switch', 'aria-checked': 'false' });
  return bind(el, () => el.setAttribute('aria-checked', String(!!get())));
}
// A list row with a switch; the whole row toggles it.
function switchRow({ icon, title, sub, get, set, key }) {
  get = get || (() => P[key]);
  set = set || ((v) => setPref(key, v));
  const sw = switchEl(get);
  return h('div', { class: 'row clickable', 'data-key': key, onclick: () => set(!get()) },
    icon ? h('span', { class: 'ri', html: icon }) : null,
    h('div', { class: 'rt' }, h('b', {}, title), sub ? h('small', {}, sub) : null),
    sw);
}
function row({ icon, title, sub, end, key }) {
  return h('div', { class: 'row', 'data-key': key },
    icon ? h('span', { class: 'ri', html: icon }) : null,
    h('div', { class: 'rt' }, h('b', {}, title), sub ? (typeof sub === 'string' ? h('small', {}, sub) : sub) : null),
    end || null);
}
function group(title, sub, ...rows) {
  return h('div', { class: 'group' }, title ? h('h3', {}, title) : null, sub ? h('div', { class: 'gsub' }, sub) : null, h('div', { class: 'list' }, ...rows));
}

function swatches() {
  const name = h('small', {});
  const wrap = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('accentAria') });
  for (const [id, color] of Object.entries(info.accents)) {
    const label = t('accents')[id];
    const b = h('button', { class: 'swatch', style: `--c:${color}`, role: 'radio', 'aria-label': label, title: label, onclick: () => setPref('accent', id) },
      svg('<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.4 3 3L12.6 5"/></svg>'));
    bind(b, () => { const on = P.accent === id; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    wrap.append(b);
  }
  wrap.append(customSwatch());
  bind(name, () => { name.textContent = t('accents')[P.accent] || ''; });
  return h('div', { class: 'row accent-row', 'data-key': 'accent' }, h('div', { class: 'rt' }, h('b', {}, t('accentTitle')), name), wrap);
}
// The last swatch: any colour. It is a colour field, so a click opens the picker; the shell follows while
// the colour is being chosen, a few times a second.
function customSwatch() {
  const label = t('accents').custom;
  const input = h('input', { type: 'color', 'aria-label': label });
  let timer = null;
  const save = () => { timer = null; setPrefs({ accent: 'custom', accentCustom: input.value }); };
  input.addEventListener('click', () => { if (P.accent !== 'custom') setPrefs({ accent: 'custom' }); });
  input.addEventListener('input', () => { if (!timer) timer = setTimeout(save, 120); });
  const el = h('label', { class: 'swatch custom', title: label }, input,
    svg('<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.4 3 3L12.6 5"/></svg>'));
  return bind(el, () => {
    const on = P.accent === 'custom';
    el.classList.toggle('on', on);
    el.style.setProperty('--c', on ? P.accentColor : '#888');
    if (!timer && input.value !== P.accentCustom) input.value = P.accentCustom;
  });
}
// A row with a few named values to choose from.
const choiceRow = (key, options, { icon, title, sub }) => row({ icon, title, sub, key, end: segmented(options, () => P[key], (v) => setPref(key, v)) });

// Two or three small pictures to choose from: what the value looks like, its name under it.
function tileRow(key, options, title) {
  const tiles = options.map(([value, label]) => {
    const b = h('button', { class: 'tile', role: 'radio', onclick: () => setPref(key, value) },
      h('span', { class: 'pic', 'data-kind': key, 'data-v': value }, h('i'), h('i'), h('i')), h('span', {}, label));
    return bind(b, () => { const on = P[key] === value; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  });
  return row({ title, key, end: h('div', { class: 'tiles', role: 'radiogroup', 'aria-label': title }, ...tiles) });
}
// The bar's icons in a row, as they stand on the bar; a click hides one or brings it back.
function iconToggles() {
  return h('div', { class: 'toggles', 'data-key': 'icons' }, ...[['showMic', I.mic], ['showMouse', I.mouse], ['showHeadset', I.headphones], ['showLayout', I.keyboard], ['showNetwork', I.wifi], ['showVolume', I.volume]].map(([key, icon]) => {
    const b = h('button', { class: 'toggle', 'data-pref': key, title: key === 'showMic' ? t('showMicSub') : key === 'showLayout' ? t('showLayoutSub') : null, onclick: () => setPref(key, !P[key]) }, h('span', { class: 'ic', html: icon }), h('span', {}, t(key)));
    return bind(b, () => b.setAttribute('aria-pressed', String(!!P[key])));
  }));
}

// Segmented buttons with an indicator that springs to the chosen one.
function segmented(options, get, set, cls = '') {
  const ind = h('span', { class: 'seg-ind' });
  const wrap = h('div', { class: 'seg ' + cls, role: 'radiogroup' }, ind);
  const buttons = options.map(([value, label]) => {
    const b = h('button', { role: 'radio', onclick: (e) => { e.stopPropagation(); set(value); } }, label);
    b._value = value;
    wrap.append(b);
    return b;
  });
  let placed = false;
  const place = () => {
    const on = buttons.find((b) => b._value === get());
    buttons.forEach((b) => { b.classList.toggle('on', b === on); b.setAttribute('aria-checked', String(b === on)); });
    if (!on || !on.offsetWidth) return;
    if (!placed) ind.style.transition = 'none';
    ind.style.width = on.offsetWidth + 'px';
    ind.style.transform = `translateX(${on.offsetLeft}px)`;
    if (!placed) { void ind.offsetWidth; ind.style.transition = ''; placed = true; }
  };
  requestAnimationFrame(place);
  return bind(wrap, place);
}
const langSegmented = (short, cls) => segmented(LANGS.map(([code, name, abbr]) => [code, short ? abbr : name]), () => LANG, (v) => setPref('language', v), cls);

// ---------------------------------------------------------------- the live desktop preview
function clockText(now = new Date()) {
  const fmt = TEXTS.datesIn(LANG); // as on the shell's own clock
  const date = [P.clockWeekday ? fmt.weekdayShort(now) : '', P.clockDate ? fmt.day(now) : ''].filter(Boolean).join(' ');
  return { date, time: P.clockSeconds ? fmt.seconds(now) : fmt.time(now) };
}

// A small picture of the shell that wears the chosen looks. With `links` its parts lead to their settings.
//   default   the overview, with the quick settings open if `menu`: every colour at once
//   barOnly   the top bar at its real size; `island`: the recording island plays in it
// After the size of the app grid's icons changes (or its button in the dock is clicked) it shows the grid.
const GRID_LOOK = { small: [10, 4], medium: [8, 4], large: [7, 3] }; // columns, rows: as on a 1920x1080 screen
const DOTS = ['#f6d32d', '#e66100', '#2ec27e', '#3584e4', '#c0bfbc'];
function preview({ barOnly = false, island = false, menu = true, links = false } = {}) {
  const go = (to, label) => (links ? { 'data-go': to, title: t(label) } : {});
  const clock = h('div', { class: 'pv-clock', ...go('panel:clockPosition', 'goClock') }, h('span', { class: 'd' }), h('span', { class: 't' }));
  const isl = island ? h('div', { class: 'pv-island' }, h('span', { class: 'rd' }), h('span', { class: 'tm' }, '0:00'), h('span', { class: 'sq' })) : null;
  const bar = h('div', { class: 'pv-bar', ...go('appearance:barStyle', 'goBar') },
    h('div', { class: 'pv-act' }, h('i'), h('i')),
    h('div', { class: 'pv-center' }, clock, isl),
    h('div', { class: 'pv-icons', ...go('panel:icons', 'goIcons') },
      ...[['showMic', I.mic], ['showMouse', I.mouse], ['showHeadset', I.headphones], ['showLayout', I.keyboard], ['showNetwork', I.wifi], ['showVolume', I.volume], [null, I.power]].map(([key, icon]) => {
        const i = h('span', { html: icon });
        return key ? bind(i, () => {
          i.classList.toggle('off', !P[key]);
          if (key === 'showLayout' && i.dataset.look !== P.layoutLook + LANG) { i.innerHTML = FLAG.mark(LANG, P.layoutLook); i.dataset.look = P.layoutLook + LANG; }
        }) : i;
      })));
  const el = h('div', { class: 'preview' + (barOnly ? ' bar-only' : ''), 'aria-hidden': 'true' }, bar);
  const grid = h('div', { class: 'pv-grid', ...go('overview:gridSize', 'goGrid') });
  if (!barOnly) {
    if (links) { el.dataset.go = 'appearance:overviewStyle'; el.title = t('goBack'); }
    el.append(
      h('div', { class: 'pv-ws' }, h('div', { class: 'pv-win w1' }, h('span', { class: 'acc' })), h('div', { class: 'pv-win w2' })),
      grid,
      h('div', { class: 'pv-dash', ...go('overview:dockSize', 'goDock') }, ...DOTS.map((c) => h('i', { style: `--c:${c}` })),
        h('b', { html: I.grid, title: links ? t('goGrid') : null, onclick: (e) => { e.stopPropagation(); el.classList.toggle('show-grid'); } })));
    if (menu) el.append(h('div', { class: 'pv-qs', ...go('appearance:menuStyle', 'goMenu') }, h('div', { class: 'sl' }), h('div', { class: 'tg' }, h('i', { class: 'on' }), h('i'), h('i'), h('i', { class: 'on' }))));
    el.append(h('span', { class: 'hot-ping' }));
  }
  if (links) el.addEventListener('click', (e) => { const part = e.target.closest('[data-go]'); if (part) jump(...part.dataset.go.split(':')); });
  let shownGrid = null;
  bind(el, () => {
    const { date, time } = clockText();
    const d = $('.d', clock);
    if (d.textContent !== date) d.textContent = date;
    d.hidden = !date;
    $('.t', clock).textContent = time;
    el.classList.toggle('hot-on', !!P.hotCorner && !menu);
    el.classList.toggle('zooms', !!P.dockZoom);
    el.dataset.clock = P.clockPosition;
    el.dataset.dock = P.dockSize;
    if (barOnly || shownGrid === P.gridSize) return;
    const [cols, rows] = GRID_LOOK[P.gridSize] || GRID_LOOK.medium;
    grid.dataset.size = P.gridSize;
    grid.style.setProperty('--cols', cols);
    grid.replaceChildren(...Array.from({ length: cols * rows }, (_x, k) => h('i', { style: `--c:${DOTS[(k * 3 + Math.floor(k / cols)) % DOTS.length]}` })));
    if (shownGrid) el.classList.add('show-grid'); // just changed: let it be seen
    shownGrid = P.gridSize;
  });
  if (island) islandDemo(el, clock, isl);
  return el;
}
setInterval(refresh, 1000); // the previews' clocks (and seconds) keep time

// The recording island playing in the preview: clock -> island counting -> clock, over and over.
function islandDemo(el, clock, isl) {
  const tm = $('.tm', isl);
  (async () => {
    await sleep(900);
    while (el.isConnected) {
      if (P.island) {
        isl.style.transition = 'none';
        isl.style.setProperty('--iw', clock.offsetWidth + 'px');
        void isl.offsetWidth;
        isl.style.transition = '';
        tm.textContent = '0:00';
        el.classList.add('demo-rec');
        await frame();
        isl.style.setProperty('--iw', '88px');
        for (let s = 1; s <= 3 && el.isConnected; s++) { await sleep(1000); tm.textContent = '0:0' + s; }
        isl.style.setProperty('--iw', clock.offsetWidth + 'px');
        el.classList.remove('demo-rec');
      }
      await sleep(2200);
    }
  })();
}

// ---------------------------------------------------------------- toast + dialog
let toastTimer = null;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}
let dialogBusy = false;
function openDialog(content) {
  const ov = $('#overlay');
  ov.classList.remove('closing');
  ov.innerHTML = '';
  const dlg = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' }, content);
  ov.append(dlg);
  ov.hidden = false;
  ov.onclick = (e) => { if (e.target === ov && !dialogBusy) closeDialog(); };
  return dlg;
}
async function closeDialog() {
  const ov = $('#overlay');
  if (ov.hidden) return;
  ov.classList.add('closing');
  await sleep(200);
  prune(ov);
  ov.hidden = true;
  ov.classList.remove('closing');
  ov.innerHTML = '';
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dialogBusy) closeDialog(); });

// ---------------------------------------------------------------- progress (install / uninstall)
const CHECK = '<svg viewBox="0 0 22 22"><circle cx="11" cy="11" r="11"/><path d="m6.6 11.4 3 3 5.8-6.2"/></svg>';
function progressView(tasks) {
  const fill = h('div', { class: 'fill' });
  const pct = h('span', {}, percent(0));
  const file = h('span', { class: 'file' }, '');
  const items = new Map();
  const list = h('ul', { class: 'tasks' }, ...tasks.map(([id, label]) => {
    const li = h('li', {}, h('span', { class: 'st', html: CHECK }), h('span', {}, label));
    items.set(id, li);
    return li;
  }));
  const el = h('div', { class: 'progress-box' }, h('div', { class: 'bar' }, fill), h('div', { class: 'bar-meta' }, file, pct), list);
  const weights = Object.fromEntries(tasks.map(([id, , w]) => [id, w]));
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const finished = new Set();
  let shown = 0;
  el.update = ({ step, fraction, detail }) => {
    const li = items.get(step);
    if (!li) return;
    for (const [id, other] of items) {
      if (id === step) break;
      if (!finished.has(id)) { finished.add(id); other.className = 'done'; }
    }
    if (fraction >= 1) { finished.add(step); li.className = 'done'; } else li.className = 'active';
    let sum = 0;
    for (const id of finished) sum += weights[id];
    if (!finished.has(step)) sum += weights[step] * fraction;
    shown = Math.max(shown, sum / total);
    fill.style.width = (shown * 100).toFixed(1) + '%';
    pct.textContent = percent(Math.floor(shown * 100));
    if (detail !== undefined) file.textContent = detail;
  };
  el.finish = () => {
    for (const li of items.values()) li.className = 'done';
    fill.style.width = '100%';
    pct.textContent = percent(100);
    file.textContent = '';
  };
  return el;
}
let progressSink = null;
api.on('center:progress', (p) => progressSink && progressSink(p));

function doneMark(fail) {
  const sparks = fail ? [] : Array.from({ length: 14 }, (_, i) => {
    const colors = Object.values(info.accents);
    return h('i', { class: 'spark', style: `--a:${(i * 360) / 14}deg;--c:${colors[i % colors.length]};animation-delay:${260 + (i % 3) * 40}ms` });
  });
  const tick = fail ? '<path class="tick" d="M56 34v26M56 76v.5"/>' : '<path class="tick" d="m36 57 14 14 26-28"/>';
  return h('div', { class: 'done-mark' + (fail ? ' fail' : '') }, ...sparks,
    svg(`<svg viewBox="0 0 112 112"><circle class="halo" cx="56" cy="56" r="52"/><circle class="disc" cx="56" cy="56" r="52"/>${tick}</svg>`));
}

// ---------------------------------------------------------------- installer wizard
const W = {
  steps: ['welcome', 'look', 'options', 'install', 'done'],
  i: -1,
  opts: null,
  result: null,
};

function wizardFooter() {
  const back = $('#wiz-back');
  const next = $('#wiz-next');
  const step = W.steps[W.i];
  back.classList.toggle('gone', !['look', 'options'].includes(step));
  next.classList.toggle('gone', ['install', 'done'].includes(step));
  back.textContent = t('back');
  next.textContent = step === 'welcome' ? t('start') : step === 'options' ? (info.installed ? t('update') : t('install')) : t('next');
  $('#dots').querySelectorAll('i').forEach((d, k) => { d.className = k === W.i ? 'on' : k < W.i ? 'done' : ''; });
}

const STEP = {
  welcome() {
    const v = info.version;
    const inst = info.installed;
    let note = null;
    if (inst) note = h('div', { class: 'note' }, ...rich(inst.version === v ? t('installedSame', v) : t('installedOlder', inst.version || '?', v)));
    const extra = inst ? h('div', { class: 'note' }, h('button', { class: 'btn small flat', onclick: () => enterSettings('appearance') }, t('onlySettings'))) : null;
    return [
      h('div', { class: 'hero', html: LOGO }),
      h('h1', {}, 'Gnomish Shell'),
      h('p', { class: 'lead' }, t('wLead')),
      h('div', { class: 'chips' },
        h('span', { class: 'chip', html: I.windows }, h('span', {}, t('chipOverview'))),
        h('span', { class: 'chip', html: I.island }, h('span', {}, t('chipIsland'))),
        h('span', { class: 'chip', html: I.palette }, h('span', {}, t('chipColors'))),
        h('span', { class: 'chip', html: I.sparkle }, h('span', {}, t('chipAnim')))),
      note || extra ? h('div', {}, note, extra) : h('div', { class: 'note' }, ...rich(t('versionNote', v))),
    ];
  },
  look() {
    return [
      h('h1', {}, t('lookTitle')),
      h('p', { class: 'lead' }, t('lookLead')),
      h('div', { class: 'body' },
        preview(),
        h('div', { style: 'height:16px' }),
        h('div', { class: 'list' }, swatches(), switchRow({ title: t('anim'), sub: t('animSubWizard'), key: 'animations' }))),
    ];
  },
  options() {
    const o = W.opts;
    const opt = (k) => ({ get: () => o[k], set: (v) => { o[k] = v; refresh(); } });
    return [
      h('h1', {}, t('optTitle')),
      h('p', { class: 'lead' }, t('optLead')),
      h('div', { class: 'body' },
        h('div', { class: 'list' },
          switchRow({ icon: I.monitor, title: t('desktopLink'), ...opt('desktop') }),
          switchRow({ icon: I.login, title: t('autostart'), sub: t('autostartSubWizard'), ...opt('autostart') }),
          switchRow({ icon: I.taskbar, title: t('hideTaskbar'), sub: t('hideTaskbarSubWizard'), key: 'hideTaskbar' }),
          switchRow({ icon: I.rocket, title: t('launchAfter'), ...opt('launch') })),
        h('div', { class: 'note', style: 'text-align:left' }, t('folder'), h('span', { class: 'path' }, info.target))),
    ];
  },
  install() {
    const tasks = [
      ['stop', t('tStop'), 4],
      ['copy', t('tCopy'), 80],
      ['shortcuts', t('tShortcuts'), 4],
      ['register', t('tRegister'), 4],
      ['autostart', W.opts.autostart ? t('tAutoOn') : t('tAutoSet'), 4],
    ];
    if (W.opts.launch) tasks.push(['launch', t('tLaunch'), 4]);
    const pv = progressView(tasks);
    progressSink = pv.update;
    (async () => {
      await sleep(450); // let the step slide in first
      const r = await api.install({ ...W.opts, lang: LANG });
      progressSink = null;
      W.result = r;
      if (r.ok) { pv.finish(); await sleep(650); }
      info = await api.info();
      goStep(W.steps.indexOf('done'), 1);
    })();
    return [
      h('div', { class: 'hero', html: LOGO }),
      h('h1', {}, info.installed ? t('updating') : t('installing')),
      h('p', { class: 'lead' }, t('lessMinute')),
      pv,
    ];
  },
  done() {
    const r = W.result || { ok: false, error: t('noResult') };
    if (!r.ok) {
      return [
        doneMark(true),
        h('h1', {}, t('failTitle')),
        h('p', { class: 'lead' }, r.error),
        h('div', { class: 'chips' },
          h('button', { class: 'btn', onclick: () => goStep(W.steps.indexOf('options'), -1) }, t('back')),
          h('button', { class: 'btn primary', onclick: () => goStep(W.steps.indexOf('install'), 1) }, t('retry'))),
      ];
    }
    return [
      doneMark(false),
      h('h1', {}, t('doneTitle')),
      h('p', { class: 'lead' }, W.opts.launch ? t('doneLaunched') : t('doneInstalled')),
      h('div', { class: 'chips' },
        h('button', { class: 'btn', onclick: () => enterSettings('appearance') }, t('openSettings')),
        W.opts.launch ? null : h('button', { class: 'btn', onclick: async () => { await api.launchShell(); toast(t('starting')); } }, t('launch')),
        h('button', { class: 'btn primary', onclick: closeApp }, t('close'))),
    ];
  },
};

// dir: 1 forward (slides left), -1 back (slides right), 0 the same step redrawn (fades through).
let stepEl = null;
function goStep(i, dir) {
  const old = stepEl;
  W.i = i;
  const name = W.steps[i];
  const enter = dir < 0 ? 'enter-l' : dir > 0 ? 'enter-r' : 'enter-f';
  const el = h('div', { class: 'step ' + enter + (dir === 0 ? ' redrawn' : ''), 'data-step': name }, ...STEP[name]());
  stepEl = el;
  $('#stage').append(el);
  document.body.classList.toggle('installing', name === 'install');
  wizardFooter();
  if (old) {
    old.classList.add(dir < 0 ? 'leave-r' : dir > 0 ? 'leave-l' : 'leave-f');
    setTimeout(() => { prune(old); old.remove(); }, 340);
  }
  void el.offsetWidth;
  el.classList.remove(enter);
}

function startWizard(at = 'welcome') {
  document.body.classList.add('wizard-mode');
  $('#settings').hidden = true;
  $('#wizard').hidden = false;
  W.opts = W.opts || { desktop: info.installed ? info.desktopShortcut : true, autostart: info.installed ? info.autostart : true, launch: true };
  $('#dots').innerHTML = W.steps.map(() => '<i></i>').join('');
  $('#stage').innerHTML = '';
  stepEl = null;
  goStep(W.steps.indexOf(at), 1);
}
$('#wiz-next').onclick = () => {
  const step = W.steps[W.i];
  if (step === 'options') return goStep(W.steps.indexOf('install'), 1);
  if (W.i < W.steps.length - 1) goStep(W.i + 1, 1);
};
$('#wiz-back').onclick = () => { if (W.i > 0) goStep(W.i - 1, -1); };

// ---------------------------------------------------------------- settings
const PAGES = [
  { id: 'appearance', title: 'pAppearance', icon: I.palette },
  { id: 'panel', title: 'pPanel', icon: I.panel },
  { id: 'overview', title: 'pOverview', icon: I.windows },
  { id: 'behavior', title: 'pBehavior', icon: I.behavior },
  { id: 'recording', title: 'pRecording', icon: I.record },
  { id: 'system', title: 'pSystem', icon: I.info },
];

// What a page shows: `top` stays in sight under its title, `body` scrolls.
const PAGE = {
  appearance: () => ({
    top: preview({ links: true }),
    body: [
      group(t('colors'), null,
        swatches(),
        tileRow('barStyle', [['black', t('black')], ['gray', t('gray')], ['accent', t('tinted')]], t('barStyle')),
        tileRow('menuStyle', [['gray', t('grayPl')], ['black', t('blackPl')]], t('menuStyle')),
        tileRow('overviewStyle', [['gray', t('grayM')], ['black', t('blackM')], ['accent', t('tintedM')]], t('overviewStyle'))),
      group(null, null,
        switchRow({ title: t('anim'), sub: t('animSub'), key: 'animations' }),
        windowsMotionRow()),
    ],
  }),
  panel: () => ({
    top: preview({ barOnly: true, links: true }),
    body: [
      group(t('onBar'), t('onBarSub'), iconToggles(),
        choiceRow('layoutLook', [['flag', t('asFlag')], ['letters', t('asLetters')]], { title: t('layoutLook'), sub: t('layoutLookSub') })),
      group(t('clock'), null,
        tileRow('clockPosition', [['left', t('left')], ['center', t('center')], ['right', t('right')]], t('clockPlace')),
        switchRow({ title: t('weekday'), key: 'clockWeekday' }),
        switchRow({ title: t('date'), key: 'clockDate' }),
        switchRow({ title: t('seconds'), key: 'clockSeconds' })),
      group(t('charge'), null,
        choiceRow('lowCharge', [[0, t('never')], ...[10, 15, 20, 30].map((n) => [n, percent(n)])], { title: t('lowCharge'), sub: t('lowChargeSub') })),
    ],
  }),
  overview: () => ({
    top: preview({ menu: false, links: true }),
    body: [
      group(t('opening'), null,
        switchRow({ title: t('winKey'), sub: t('winKeySub'), key: 'winKey' }),
        switchRow({ title: t('hotCorner'), sub: t('hotCornerSub'), key: 'hotCorner' })),
      group(t('workspacesHead'), null,
        switchRow({ title: t('workspaces'), sub: t('workspacesSub'), key: 'workspaces' })),
      group(t('previews'), null,
        switchRow({ title: t('livePreviews'), sub: t('livePreviewsSub'), key: 'livePreviews' }),
        switchRow({ title: t('altTab'), sub: t('altTabSub'), key: 'altTab' })),
      group(t('dock'), null,
        choiceRow('dockSize', [['small', t('small')], ['medium', t('medium')], ['large', t('large')]], { title: t('dockSize') }),
        switchRow({ title: t('dockZoom'), key: 'dockZoom' })),
      group(t('grid'), null,
        choiceRow('gridSize', [['small', t('smallPl')], ['medium', t('mediumPl')], ['large', t('largePl')]], { title: t('gridSize'), sub: t('gridSizeSub') })),
    ],
  }),
  behavior: () => ({
    body: [
      group(null, null,
        switchRow({ title: t('hideTaskbar'), sub: t('hideTaskbarSub'), key: 'hideTaskbar' }),
        switchRow({ title: t('focusHover'), sub: t('focusHoverSub'), key: 'focusOnHover' }),
        info.installed ? autostartRow() : null),
    ],
  }),
  recording: () => ({
    top: preview({ barOnly: true, island: true, links: true }),
    body: [
      group(null, null,
        row({ title: t('startStop'), sub: t('startStopSub'), end: h('kbd', {}, 'Ctrl+Shift+Alt+R') }),
        switchRow({ title: t('islandRow'), sub: t('islandSub'), key: 'island' })),
      group(t('video'), null,
        row({ title: t('fps'), sub: t('fpsSub'), key: 'recordFps', end: segmented([[24, '24'], [30, '30'], [60, '60']], () => P.recordFps, (v) => setPref('recordFps', v)) }),
        switchRow({ title: t('sound'), sub: t('soundSub'), key: 'recordAudio' }),
        row({ title: t('recFolder'), sub: h('small', { class: 'path' }, info.recordings), end: h('button', { class: 'btn small', onclick: () => api.open('recordings') }, t('open')) })),
    ],
  }),
  system: () => {
    const inst = info.installed;
    const rows = [];
    if (info.setupMode) {
      const newer = !inst || inst.version !== info.version;
      rows.push(row({ title: inst ? (newer ? t('available', info.version) : t('reinstall')) : t('installVersion', info.version), sub: t('fromFolder'),
        end: h('button', { class: 'btn small primary', onclick: () => startWizard('options') }, inst ? (newer ? t('update') : t('reinstall')) : t('install')) }));
    }
    if (inst) rows.push(row({ title: t('appFolder'), sub: h('small', { class: 'path' }, inst.dir), end: h('button', { class: 'btn small', onclick: () => api.open('install') }, t('open')) }));
    const win = h('kbd', {}, 'Win');
    bind(win, () => { win.hidden = !P.winKey; }); // it opens Windows' Start when that is switched off
    return {
      body: [
        productCard(),
        info.updates ? updatesGroup() : null,
        rows.length ? group(null, null, ...rows) : null,
        group(null, null,
          row({ title: t('languageRow'), sub: t('languageSub'), end: langSegmented(false) }),
          row({ title: t('resetTitle'), sub: t('resetSub'), end: h('button', { class: 'btn small', onclick: confirmReset }, t('reset')) })),
        group(t('shortcuts'), null,
          row({ title: t('kOverview'), end: h('span', { class: 'keys' }, win, h('kbd', {}, 'Alt+F1')) }),
          row({ title: t('kRecord'), end: h('kbd', {}, 'Ctrl+Shift+Alt+R') }),
          row({ title: t('kSearch'), end: h('span', { class: 'rv' }, t('kSearchSub')) }),
          row({ title: t('kClose'), end: h('span', { class: 'rv' }, t('kCloseSub')) })),
        inst ? group(null, null, row({ title: t('removeShell'), sub: t('removeSub'),
          end: h('button', { class: 'btn small danger', onclick: confirmUninstall }, t('removeBtn')) })) : null,
      ],
    };
  },
};

// The program itself: what it is, its version, whether it runs, and the restart button.
function productCard() {
  const inst = info.installed;
  const state = h('small', {});
  bind(state, () => { state.textContent = !inst ? t('notInstalledSub') : t('version', inst.version || info.version) + ', ' + (info.shellRunning ? t('running') : t('notRunning')); });
  let btn = null;
  if (inst) {
    btn = h('button', { class: 'btn', title: t('restartSub'), onclick: restartShell });
    bind(btn, () => { btn.textContent = info.shellRunning ? t('restart') : t('launch'); });
  }
  return h('div', { class: 'group product' }, h('span', { class: 'p-logo', html: LOGO }),
    h('div', { class: 'rt' }, h('b', {}, inst ? 'Gnomish Shell' : t('notInstalled')), state), btn);
}

// Updates: what is known, and the one button that takes it a step further (look, download, restart).
let upStep = null;      // 'check' | 'get' | 'apply' while that runs
let upFraction = 0;
api.on('center:update-progress', (f) => { upFraction = f; refresh(); });
async function updateStep() {
  const u = info.updates;
  if (upStep) return;
  upStep = u.ready ? 'apply' : u.available ? 'get' : 'check';
  upFraction = 0;
  refresh();
  const r = await (upStep === 'apply' ? api.updateApply() : upStep === 'get' ? api.updateGet() : api.updateCheck());
  if (r.ok && upStep === 'apply') return; // this window closes now
  if (!r.ok) toast(r.busy ? t('upBusy') : upStep === 'check' ? t('upOffline') : upStep === 'get' ? t('upFailed') : r.error);
  upStep = null;
  if (r.view) info.updates = r.view;
  refresh();
}
setInterval(async () => { // the shell may have fetched one meanwhile
  if (!info || !info.updates || upStep || currentPage !== 'system') return;
  const v = await api.updateView();
  if (v && !upStep) { info.updates = v; refresh(); }
}, 5000);
function updatesGroup() {
  const title = h('b', {});
  const sub = h('small', {});
  const btn = h('button', { class: 'btn small', onclick: updateStep });
  const status = h('div', { class: 'row' }, h('div', { class: 'rt' }, title, sub), btn);
  bind(status, () => {
    const u = info.updates;
    const v = u.ready || (u.available && u.available.version);
    title.textContent = u.ready ? t('upReady', v) : v ? t('available', v) : u.checked ? t('upLatest') : t('version', u.current);
    sub.textContent = upStep === 'get' ? (upFraction >= 1 ? t('upUnpacking') : t('upGetting', percent(Math.floor(upFraction * 100))))
      : u.ready ? (P.autoUpdate ? t('upReadySub') : t('upReadyManual')) : v ? t('upSize', Math.round(u.available.size / 1e6))
        : u.checked ? t('upChecked', new Date(u.checked).toLocaleString(LANG, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })) : t('upNever');
    btn.textContent = upStep === 'check' ? t('upChecking') : upStep === 'apply' ? t('upApplying') : u.ready ? t('upApply') : v ? t('upGet') : t('upCheck');
    btn.classList.toggle('primary', !!v);
    btn.disabled = !!upStep;
  });
  const newsTitle = h('b', {});
  const list = h('ul', { class: 'news' });
  const news = h('div', { class: 'row' }, h('div', { class: 'rt' }, newsTitle, list),
    h('button', { class: 'btn small', onclick: () => api.updateNotes(news.dataset.version) }, t('open')));
  bind(news, () => {
    const u = info.updates;
    const v = u.ready || (u.available && u.available.version);
    const shown = v || u.current;
    const items = ((u.available ? u.available.notes : u.news) || {})[LANG] || [];
    if (news.dataset.version === shown && list.childElementCount === items.length) return;
    news.dataset.version = shown;
    newsTitle.textContent = t('upNews', shown);
    list.replaceChildren(...items.map((x) => h('li', {}, x)));
  });
  return group(t('updates'), null, status, news, switchRow({ title: t('autoUpdate'), sub: t('autoUpdateSub'), key: 'autoUpdate' }));
}

// Windows' own switch turns every animation off, whatever is chosen here: said only when it is so.
const windowsStill = matchMedia('(prefers-reduced-motion: reduce)');
windowsStill.addEventListener('change', () => refresh());
function windowsMotionRow() {
  const el = row({ title: t('winAnim'), sub: t('winAnimSub'), end: h('button', { class: 'btn small', onclick: () => api.open('windows-animations') }, t('open')) });
  return bind(el, () => { el.hidden = !windowsStill.matches; });
}

function autostartRow() {
  let pending = false;
  return switchRow({
    title: t('autostart'), sub: t('autostartSub'),
    get: () => info.autostart,
    set: async (v) => {
      if (pending) return;
      pending = true;
      info.autostart = v;
      refresh();
      const r = await api.setAutostart(v);
      pending = false;
      if (r.ok) info.autostart = r.result; else { info.autostart = !v; toast(r.error); }
      refresh();
    },
  });
}

let currentPage = null;
// redraw: the same page again (language changed): the old one fades, the new one keeps its scroll.
function showPage(id, redraw = false) {
  if (id === currentPage && !redraw) return;
  currentPage = id;
  const host = $('#pages');
  const old = host.querySelector('.page:not(.out)');
  const scroll = old ? $('.page-body', old).scrollTop : 0;
  if (old) {
    old.classList.add('out');
    old.inert = true;
    if (redraw) old.classList.add('redrawn');
    setTimeout(() => { prune(old); old.remove(); }, 220);
  }
  const { top, body } = PAGE[id]();
  const scroller = h('div', { class: 'page-body' }, h('div', { class: 'col' }, ...body));
  const page = h('div', { class: 'page' + (redraw ? ' redraw' : ''), 'data-page': id },
    h('header', { class: 'page-head' }, h('div', { class: 'col' }, h('h1', {}, t(PAGES.find((p) => p.id === id).title)), top)), scroller);
  scroller.addEventListener('scroll', () => page.classList.toggle('scrolled', scroller.scrollTop > 2));
  host.append(page);
  if (redraw) scroller.scrollTop = scroll;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('on', b.dataset.page === id));
  const item = document.querySelector(`.nav-item[data-page="${id}"]`);
  if (item) $('#nav-ind').style.transform = `translateY(${item.offsetTop}px)`;
}
// To one setting, from the preview: its page, scrolled to it, and the row lights up for a moment.
function jump(page, key) {
  showPage(page);
  const el = document.querySelector(`.page:not(.out) [data-key="${key}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: P.animations && !windowsStill.matches ? 'smooth' : 'auto' });
  el.classList.remove('lit');
  void el.offsetWidth;
  el.classList.add('lit');
  setTimeout(() => el.classList.remove('lit'), 1400);
}

function buildNav() {
  const nav = $('#nav');
  nav.querySelectorAll('.nav-item, #donate').forEach((n) => n.remove());
  for (const p of PAGES) {
    nav.append(h('button', { class: 'nav-item' + (p.id === currentPage ? ' on' : ''), 'data-page': p.id, onclick: () => showPage(p.id), html: p.icon }, h('span', {}, t(p.title))));
  }
  nav.append(h('button', { id: 'donate', title: t('donateTip'), onclick: () => api.open('donate'), html: I.heart }, h('span', {}, t('donate'))));
}

function enterSettings(page = 'appearance') {
  const fromWizard = !$('#wizard').hidden;
  const go = () => {
    document.body.classList.remove('wizard-mode', 'installing');
    $('#wizard').hidden = true;
    $('#stage').innerHTML = '';
    $('#settings').hidden = false;
    currentPage = null;
    buildNav();
    $('#brand .logo-sm').innerHTML = LOGO;
    $('#brand-ver').textContent = 'Gnomish Shell ' + info.version;
    $('#nav-ind').style.transition = 'none';
    showPage(page);
    void $('#nav-ind').offsetWidth;
    $('#nav-ind').style.transition = '';
    renderShellState();
  };
  if (!fromWizard) return go();
  // wizard -> settings: the wizard sinks away, the settings rise in
  const app = $('#app');
  app.classList.add('leaving');
  setTimeout(() => { go(); app.classList.remove('leaving'); }, 200);
}

function renderShellState() {
  const banner = $('#banner');
  const show = !!info.installed && !info.shellRunning && !$('#settings').hidden;
  if (banner.hidden === show) banner.hidden = !show;
  const foot = $('#side-foot');
  foot.innerHTML = '';
  if (info.installed) foot.append(h('span', { class: 'pill' + (info.shellRunning ? '' : ' off') }, h('i'), info.shellRunning ? t('shellRunning') : t('shellStopped')));
  if (info.sandbox) foot.append(h('div', {}, t('sandbox')));
  refresh();
}
api.on('center:shell', (running) => {
  if (!info) return;
  info.shellRunning = running;
  renderShellState();
});
$('#banner-run').onclick = async () => { await api.launchShell(); toast(t('starting')); };

async function restartShell() {
  toast(info.shellRunning ? t('restarting') : t('starting'));
  const r = await api.restartShell();
  if (!r.ok) toast(r.error);
}

// ---------------------------------------------------------------- language switch
// Texts that are not part of a page or a step.
function localizeChrome() {
  document.documentElement.lang = LANG;
  document.title = t('appName');
  $('#wc-min').setAttribute('aria-label', t('minimize'));
  $('#wc-max').setAttribute('aria-label', t('maximize'));
  $('#wc-close').setAttribute('aria-label', t('close'));
  $('#brand b').textContent = t('appName');
  $('#banner .b-text').textContent = t('banner');
  $('#banner-run').textContent = t('launch');
}
// The language changed: everything on screen is drawn again in the new one, in place.
function relocalize() {
  LANG = wantedLang();
  localizeChrome();
  if (!$('#wizard').hidden && W.i >= 0) {
    if (W.steps[W.i] !== 'install') goStep(W.i, 0); // never restarts an installation
    else wizardFooter();
  }
  if (!$('#settings').hidden && currentPage) {
    buildNav();
    showPage(currentPage, true);
    renderShellState();
  }
  if (!$('#overlay').hidden && !dialogBusy && $('#overlay [data-dialog="uninstall"]')) {
    prune($('#overlay'));
    $('#overlay .dialog').replaceChildren(uninstallContent());
  }
}

// ---------------------------------------------------------------- back to the default look
const LOOKS = ['accent', 'barStyle', 'menuStyle', 'overviewStyle', 'animations', 'clockWeekday', 'clockDate', 'clockSeconds', 'clockPosition',
  'showMouse', 'showHeadset', 'showMic', 'showLayout', 'layoutLook', 'showNetwork', 'showVolume', 'workspaces', 'livePreviews', 'altTab', 'dockSize', 'dockZoom', 'gridSize', 'winKey', 'hotCorner'];
function confirmReset() {
  openDialog(h('div', { 'data-dialog': 'reset' },
    h('h2', {}, t('resetAsk')),
    h('p', {}, t('resetText')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: closeDialog }, t('cancel')),
      h('button', { class: 'btn primary', onclick: async () => {
        await setPrefs(Object.fromEntries(LOOKS.map((k) => [k, info.defaults[k]])));
        closeDialog();
        toast(t('resetDone'));
      } }, t('resetDo')))));
}

// ---------------------------------------------------------------- uninstall
let keepSettings = true;
function uninstallContent() {
  return h('div', { 'data-dialog': 'uninstall' },
    h('h2', {}, t('unTitle')),
    h('p', {}, t('unText')),
    h('div', { class: 'list', style: 'margin-top:18px;text-align:left' }, switchRow({ title: t('keep'), sub: t('keepSub'), get: () => keepSettings, set: (v) => { keepSettings = v; refresh(); } })),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: closeDialog }, t('cancel')),
      h('button', { class: 'btn danger solid', onclick: () => runUninstall(keepSettings) }, t('remove'))));
}
function confirmUninstall() {
  keepSettings = true;
  openDialog(uninstallContent());
}
async function runUninstall(keep) {
  const dlg = $('#overlay .dialog');
  prune(dlg);
  dialogBusy = true;
  const pv = progressView([
    ['stop', t('uStop'), 30],
    ['autostart', t('uAuto'), 10],
    ['shortcuts', t('uShortcuts'), 20],
    ['files', t('uFiles'), 40],
  ]);
  dlg.innerHTML = '';
  dlg.append(h('h2', {}, t('removing')), pv);
  progressSink = pv.update;
  const r = await api.uninstall({ keepSettings: keep });
  progressSink = null;
  if (r.ok) pv.finish();
  await sleep(500);
  dialogBusy = false;
  dlg.innerHTML = '';
  dlg.style.animation = 'none';
  void dlg.offsetWidth;
  dlg.style.animation = '';
  if (!r.ok) {
    dlg.append(doneMark(true), h('h2', {}, t('unFail')), h('p', {}, r.error),
      h('div', { class: 'actions one' }, h('button', { class: 'btn', onclick: closeDialog }, t('close'))));
    return;
  }
  const deferred = r.result && r.result.deferred;
  dlg.append(doneMark(false), h('h2', {}, t('unDone')),
    h('p', {}, deferred ? t('unDeferred') : t('thanks')),
    h('div', { class: 'actions one' }, h('button', { class: 'btn primary', onclick: async () => {
      if (deferred) return closeApp();
      await closeDialog();
      info = await api.info();
      startWizard('welcome');
    } }, deferred ? t('close') : t('done'))));
}

// ---------------------------------------------------------------- window
async function closeApp() {
  if (dialogBusy || W.steps[W.i] === 'install' && !$('#wizard').hidden) return;
  $('#app').classList.add('leaving');
  await sleep(170);
  api.win('close');
}
$('#wc-close').onclick = closeApp;
$('#wc-min').onclick = () => api.win('minimize');
$('#wc-max').onclick = () => api.win('maximize');
api.on('center:maximized', (m) => {
  $('#wc-max').innerHTML = m
    ? '<svg viewBox="0 0 16 16"><rect x="4.5" y="6" width="6" height="6" rx="1.3"/><path d="M6.5 4.2h4c.7 0 1.3.6 1.3 1.3v4"/></svg>'
    : '<svg viewBox="0 0 16 16"><rect x="4.5" y="4.5" width="7" height="7" rx="1.5"/></svg>';
});
addEventListener('resize', () => {
  const item = document.querySelector('.nav-item.on');
  if (item) $('#nav-ind').style.transform = `translateY(${item.offsetTop}px)`;
  refresh();
});
api.on('prefs:changed', applyPrefs);
// Not in the middle of something; before the page is ready, its start asks (info.uninstallRequested).
api.on('center:uninstall', () => {
  if (!info || !info.installed || dialogBusy || $('#settings').hidden || $('#app').classList.contains('booting')) return;
  showPage('system');
  confirmUninstall();
});

// ---------------------------------------------------------------- start
(async () => {
  [info, P] = await Promise.all([api.info(), api.getPrefs()]);
  LANG = wantedLang();
  localizeChrome();
  // The installer's own language switch, top left (the settings have theirs on "System").
  $('#lang-switch').append(langSegmented(true, 'mini'));
  applyPrefs(P);
  if (info.setupMode && !info.uninstallRequested) startWizard();
  else enterSettings(info.uninstallRequested || info.justUpdated ? 'system' : 'appearance');
  if (info.justUpdated) toast(t('upDone', info.version));
  await frame();
  $('#app').classList.remove('booting');
  if (info.uninstallRequested && info.installed) setTimeout(confirmUninstall, 450);
})();
