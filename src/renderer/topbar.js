const api = window.shellApi;
const $ = (s) => document.querySelector(s);

// ---- clock
// What it shows is set in Gnomish Center: weekday, date, seconds.
// The DOM is touched only when the text changes (once a minute without seconds), and a new minute
// eases in; checked each second so sleep/resume and clock changes are picked up.
let shownTime = '';
let shownMinute = '';
let shownDate = null;
let tickTimer = null;
function tick() {
  clearTimeout(tickTimer);
  const now = new Date();
  const p = window.PREFS || {};
  const fmt = TEXTS.dates;
  const minute = fmt.time(now);
  const time = p.clockSeconds ? fmt.seconds(now) : minute;
  const date = [p.clockWeekday ? fmt.weekdayShort(now) : '', p.clockDate === false ? '' : fmt.day(now)].filter(Boolean).join(' ');
  if (time !== shownTime || date !== shownDate) {
    const el = $('#clock .time');
    const d = $('#clock .date');
    d.textContent = date;
    d.hidden = !date;
    el.textContent = time;
    if (shownMinute && minute !== shownMinute) { el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick'); }
    shownTime = time;
    shownMinute = minute;
    shownDate = date;
  }
  tickTimer = setTimeout(tick, 1000 - now.getMilliseconds() + 5);
}
tick();
addEventListener('prefs', tick);

// ---- hot corner (Gnomish Center): watched by the main process. Here only a click right in it is
// swallowed: it would press the workspace button and undo what the corner has just done.
const hot = $('#hot-corner');
const syncHot = () => { hot.hidden = !(window.PREFS && window.PREFS.hotCorner); };
hot.addEventListener('click', (e) => e.stopPropagation());
addEventListener('prefs', syncHot);
syncHot();

// ---- status icons
// The icon shows how the machine reaches the internet: an Ethernet port for a cable, the Wi-Fi
// fan for wireless (and anything else), crossed out when there is no connection. Windows says
// which (main process: network.js, looked at every few seconds) and tells when that changes; asked on
// connect/disconnect events as well. The DOM is touched only when the answer changes.
let netKey = null;
let netTitle = null;
async function askNet() {
  let c = { kind: 'none', name: '' };
  try { c = await api.getNetwork(); } catch { /* keep "none" */ }
  renderNet(c);
}
function renderNet(c) {
  const key = navigator.onLine === false && c.kind !== 'ethernet' ? 'none' : c.kind;
  const title = key === 'none' ? tr('netNone') : key === 'ethernet' ? tr('netCable', c.name) : key === 'wifi' ? tr('netWifi', c.name) : c.name;
  if (title !== netTitle) {
    $('#net').tipView = { icon: key === 'ethernet' ? ICONS.ethernet : key === 'none' ? ICONS.wifiOff : ICONS.wifi, kind: key === 'none' ? 'off' : '',
      name: key === 'none' ? title : c.name || title, sub: key === 'ethernet' ? tr('tipCable') : key === 'wifi' ? tr('tipWifi') : '' };
    $('#net').title = netTitle = title;
  }
  if (key === netKey) return;
  netKey = key;
  $('#net').innerHTML = key === 'ethernet' ? ICONS.ethernet : key === 'none' ? ICONS.wifiOff : ICONS.wifi;
}
// While a game or video covers the screen the bar is away (off screen): nobody sees these icons,
// so nothing is polled (each poll is a call into Windows on the shell's main thread). They are
// brought up to date the moment the bar comes back.
let barAway = false;
// The bars of the other monitors are opened by this page, so that one process draws them all (see openBar in main.js).
api.on('bar:open', (id) => window.open('topbar.html', 'bar ' + id));
api.on('bar:away', (away) => {
  barAway = away;
  if (away) hideTip();
  if (!away) askNet();
});
// Diagnostics: for a few seconds after another app comes forward (a game starting, when the shell
// used to stutter), the bar is asked for a frame four times a second; one that comes a quarter second or
// more late goes to the shell's log. (Asked for one after the other they kept the page and the graphics
// card drawing at the monitor's full rate for 8 s after every switch of windows.)
let frameWatchUntil = 0, frameWatch = null;
api.on('frames:watch', (ms) => {
  frameWatchUntil = performance.now() + ms;
  if (frameWatch || barAway) return;
  const EVERY = 250;
  let due = performance.now() + EVERY, worst = 0, over = 0;
  frameWatch = setInterval(() => {
    const asked = due;
    due = performance.now() + EVERY;
    if (asked > frameWatchUntil || barAway) {
      clearInterval(frameWatch);
      frameWatch = null;
      console.log('frames watched: worst delay ' + Math.round(worst) + 'ms'); // the debug log only
      if (worst >= 250) api.framesStalled({ worst: Math.round(worst), over });
      return;
    }
    requestAnimationFrame((now) => {
      if (document.hidden || barAway) return;
      const late = now - asked;
      if (late > worst) worst = late;
      if (late >= 250) over++;
    });
  }, EVERY);
});
api.on('net:state', renderNet);
addEventListener('online', askNet);
addEventListener('offline', askNet);
addEventListener('language', askNet);
askNet();
// Icons can be switched off one by one in Gnomish Center.
const shown = (pref) => !window.PREFS || window.PREFS[pref] !== false;
const syncNet = () => { $('#net').hidden = !shown('showNetwork'); };
addEventListener('prefs', syncNet);
$('#pwr').innerHTML = ICONS.power;

// Volume icon follows the system: crossed out when muted or at zero, hidden with no audio device.
// The main process (audio.js) tells when that changes, wherever it was changed.
let volIcon = null;
function renderVol(v) {
  const key = !v ? 'none' : v.on ? 'on' : 'mute';
  if (key === volIcon) return;
  volIcon = key;
  syncVol();
  $('#vol').innerHTML = key === 'mute' ? ICONS.volumeMute : ICONS.volume;
}
function syncVol() { $('#vol').hidden = volIcon === 'none' || !shown('showVolume'); }
addEventListener('prefs', syncVol);
api.on('vol:state', renderVol);
api.getVolume().then(renderVol).catch(() => {});

// Charge of the wireless mouse and headset (main process: battery.js). A sleeping mouse keeps the last
// level; a headset that is switched off is not shown. Red from the warning level down, unless it is charging.
function renderCharge(el, icon, what, d) {
  const show = !!d && !(d.off && icon === 'headphones') && shown(icon === 'mouse' ? 'showMouse' : 'showHeadset');
  el.hidden = !show;
  if (!show) return;
  if (!el.firstChild) {
    el.innerHTML = ICONS[icon] + '<span class="n"></span><span class="bolt">' + ICONS.bolt + '</span>';
  }
  el.querySelector('.n').textContent = d.level + '%';
  el.classList.toggle('charging', d.charging && !d.off);
  el.classList.toggle('low', d.level <= ((window.PREFS && window.PREFS.lowCharge) || 15) && !d.charging);
  const low = el.classList.contains('low'), charging = d.charging && !d.off;
  el.tipView = { icon: ICONS[icon], name: d.name, level: d.level, kind: d.off ? 'off' : charging ? 'good' : low ? 'low' : '',
    sub: tr(what) + (d.off ? ' · ' + tr('tipAsleep') : charging ? ' · ' + tr('tipCharging') : low ? ' · ' + tr('tipLow') : '') };
  el.title = tr('chargeTitle', tr(what), d.name, d.level, d.off ? 'off' : d.charging ? 'charging' : '');
}
let charges = { mouse: null, headset: null };
function renderCharges(st) {
  charges = st;
  renderCharge($('#charge-mouse'), 'mouse', 'mouse', st.mouse);
  renderCharge($('#charge-headset'), 'headphones', 'headset', st.headset);
}
addEventListener('prefs', () => renderCharges(charges));
// The microphone, while a program listens to it (main process: audio.js). A click mutes it and back.
// While it is listened to, the capsule's fill jumps with the sound; full when that is not measured
// (animations switched off, or a microphone that does not tell).
const MIC_H = 9.6; // the capsule's height in the icon
let mic = null;
let micLevel = null;
function fillMic() {
  const fill = $('#mic .fill');
  if (fill) fill.setAttribute('transform', 'translate(0 ' + (micLevel === null ? 0 : (1 - micLevel) * MIC_H).toFixed(2) + ')');
}
api.on('mic:level', (level) => { micLevel = level; fillMic(); });
function renderMic(st) {
  mic = st;
  const el = $('#mic');
  el.hidden = !st || !st.users.length || !shown('showMic');
  if (el.hidden) return;
  if (el.dataset.muted !== String(st.muted)) { el.dataset.muted = st.muted; el.innerHTML = st.muted ? ICONS.micOff : ICONS.micLive; fillMic(); }
  el.classList.toggle('muted', st.muted);
  const words = tr('micTitle', st.muted, st.users.join(', '));
  el.tipView = { icon: st.muted ? ICONS.micOff : ICONS.mic, kind: st.muted ? 'off' : 'live', name: tr('tipMic', st.muted), sub: st.users.join(', ') + ' · ' + tr('tipMicClick', st.muted) };
  el.title = words;
  el.setAttribute('aria-label', words);
}
$('#mic').addEventListener('click', async () => { const st = await api.setMicMuted(!mic.muted); if (st) renderMic(st); });
api.on('mic:state', renderMic);
addEventListener('prefs', () => renderMic(mic));
api.getMic().then(renderMic).catch(() => {});
api.on('battery:state', renderCharges);
api.getBatteries().then(renderCharges).catch(() => {});

// The keyboard layout (main process: layout.js) as a flag or as letters, with two of them or more.
let layout = null, layoutShown = null;
const languageName = (locale) => {
  const word = new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }).of(locale.split('-')[0]) || locale;
  return word[0].toUpperCase() + word.slice(1);
};
function renderLayout(st) {
  layout = st;
  const el = $('#layout');
  el.hidden = !st || !shown('showLayout');
  if (el.hidden) { layoutShown = null; return; }
  const now = st.list[st.at], next = st.list[(st.at + 1) % st.list.length];
  const mark = FLAG.mark(now, PREFS.layoutLook);
  if (mark !== layoutShown) {
    el.innerHTML = '<span class="wave' + (layoutShown ? ' swap' : '') + '">' + mark + '</span>';
    layoutShown = mark;
  }
  const name = languageName(now);
  el.tipView = { icon: mark, name, sub: tr('tipLayoutClick', languageName(next)) };
  el.title = tr('layoutTitle', name);
  el.setAttribute('aria-label', el.title);
}
$('#layout').addEventListener('click', () => api.nextLayout());
api.on('layout:state', renderLayout);
addEventListener('prefs', () => renderLayout(layout));
addEventListener('language', () => renderLayout(layout));
api.getLayout().then(renderLayout).catch(() => {});

if (navigator.getBattery) {
  navigator.getBattery().then((b) => {
    const render = () => {
      // Desktops report a permanently full, charging "battery"; don't show it there.
      const desktop = b.charging && b.level === 1 && b.chargingTime === 0 && b.dischargingTime === Infinity;
      $('#bat').hidden = desktop;
      $('#bat').innerHTML = ICONS.battery(b.level, b.charging);
      const pct = Math.round(b.level * 100);
      const low = pct <= 15 && !b.charging;
      $('#bat').tipView = { icon: ICONS.battery(b.level, b.charging), name: tr('battery'), level: pct, kind: b.charging ? 'good' : low ? 'low' : '', sub: b.charging ? tr('tipCharging') : low ? tr('tipLow') : '' };
      $('#bat').title = tr('battery') + ': ' + tr('percent', pct);
    };
    addEventListener('language', render);
    ['levelchange', 'chargingchange', 'chargingtimechange', 'dischargingtimechange'].forEach((e) => b.addEventListener(e, render));
    render();
  });
}

// ---- buttons
const centerOf = (el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
$('#activities').addEventListener('click', () => api.toggleOverview());
// A dot per workspace, once there are any (desktops.js); without them the button stays as it is.
const plainDots = $('#activities').innerHTML;
function showDesks(d) {
  const el = $('#activities');
  if (!d) { if (el.querySelector('.ws')) el.innerHTML = plainDots; return; }
  const first = !el.querySelector('.ws');
  if (first) el.textContent = '';
  while (el.children.length > d.n) el.lastChild.remove();
  while (el.children.length < d.n) {
    const dot = document.createElement('span');
    dot.className = first ? 'ws' : 'ws new';
    el.appendChild(dot);
  }
  [...el.children].forEach((dot, i) => dot.classList.toggle('on', i === d.at));
}
api.on('desks:state', showDesks);
api.desks().then(showDesks).catch(() => {});
let deskWheelAt = 0;
$('#activities').addEventListener('wheel', (e) => {
  if (Date.now() - deskWheelAt < 250 || Math.abs(e.deltaY) < 8) return;
  deskWheelAt = Date.now();
  api.stepDesk(e.deltaY > 0 ? 1 : -1);
}, { passive: true });
$('#clock').addEventListener('click', () => api.openPopover('calendar', centerOf($('#clock'))));
$('#status').addEventListener('click', () => api.openPopover('quick', centerOf($('#status'))));

api.on('overview:state', (open) => $('#activities').classList.toggle('active', open));
api.on('popover:state', (kind) => {
  $('#clock').classList.toggle('active', kind === 'calendar');
  $('#status').classList.toggle('active', kind === 'quick');
});

// ---- recording island
// While the screen is recorded, the clock turns into a pill like the iPhone's Dynamic Island: a
// pulsing red dot, the running time and a stop button. When the file is saved it says so for a
// moment (click: show it in Explorer), then shrinks back into the clock.
const island = $('#island');
const islandContent = island.querySelector('.ic');
let islandStatus = 'idle';
let recStartedAt = 0;
let recTimer = null;
let leavingTimer = null;

function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
}

// The island is as wide as what it shows; the width change is the springy animation.
function fitIsland() { island.style.setProperty('--iw', Math.ceil(islandContent.offsetWidth) + 'px'); }

function islandView(status, st) {
  const lbl = (key, cls = 'lbl') => `<span class="${cls}" data-t="${key}">${tr(key)}</span>`;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  switch (status) {
    case 'starting': return { html: '<span class="dot wait"></span>' + lbl('recStarting') };
    case 'recording': return { html: '<span class="dot"></span><span class="t">0:00</span><button class="stop" data-t-title="recStopKeys" title="' + tr('recStopKeys') + '" data-t-label="recStop" aria-label="' + tr('recStop') + '">' + ICONS.stop + '</button>', button: true };
    case 'stopping': return { html: '<span class="spin"></span>' + lbl('recSaving') };
    case 'saved': return { html: '<span class="ok">' + ICONS.check + '</span>' + lbl('recSaved') + lbl('recShow', 'sub') };
    case 'error': return { html: '<span class="err">' + ICONS.alert + '</span><span class="lbl">' + esc(st.message || tr('recError')) + '</span>' };
    default: return null;
  }
}

let lastRecState = null;
function renderIsland(st) {
  lastRecState = st;
  // "Island" off in Gnomish Center: the clock stays (quick settings still shows the recording).
  const status = window.PREFS && window.PREFS.island === false ? 'idle' : (st && st.status) || 'idle';
  if (status === islandStatus) return;
  const was = islandStatus;
  islandStatus = status;
  clearInterval(recTimer);
  recTimer = null;
  island.className = status;

  const view = islandView(status, st || {});
  if (!view) {
    // Back into the clock: shrink to its size while fading out.
    island.style.setProperty('--iw', $('#clock').offsetWidth + 'px');
    document.body.classList.add('island-leaving');
    document.body.classList.remove('island');
    clearTimeout(leavingTimer);
    leavingTimer = setTimeout(() => document.body.classList.remove('island-leaving'), 700);
    return;
  }
  if (was === 'idle') {
    // Grow out of the clock: start exactly at its size, then spring to the content's.
    island.classList.add('instant');
    island.style.setProperty('--iw', $('#clock').offsetWidth + 'px');
    void island.offsetWidth;
    island.classList.remove('instant');
  }
  islandContent.className = 'ic' + (view.button ? ' with-button' : '');
  islandContent.innerHTML = view.html;
  void islandContent.offsetWidth;
  islandContent.classList.add(was === 'idle' ? 'enter' : 'swap');
  clearTimeout(leavingTimer);
  document.body.classList.remove('island-leaving');
  document.body.classList.add('island');

  if (status === 'recording') {
    recStartedAt = st.startedAt || Date.now();
    const t = islandContent.querySelector('.t');
    let last = '';
    const update = () => {
      const text = fmtElapsed(Date.now() - recStartedAt);
      if (text === last) return;
      const grew = text.length !== last.length;
      last = text;
      t.textContent = text;
      if (grew) fitIsland();
    };
    update();
    recTimer = setInterval(update, 250);
    islandContent.querySelector('.stop').addEventListener('click', (e) => { e.stopPropagation(); api.recordToggle(); });
  }
  fitIsland();
}

island.addEventListener('click', () => {
  if (islandStatus === 'saved') api.revealRecording();
  else if (islandStatus === 'recording') api.openPopover('calendar', centerOf(island)); // still a clock underneath
});

api.on('rec:state', renderIsland);
addEventListener('prefs', () => renderIsland(lastRecState));
api.recordState().then(renderIsland).catch(() => {});
