const api = window.shellApi;
const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------- calendar
let shown = new Date();

$('#bell').innerHTML = ICONS.bell;

// ---------------------------------------------------------------- media player
// Under the month. Shown while something plays or is paused: there already when the calendar opens, unfolding
// when something starts later. Every change (track, cover, play state) has its own little animation.
// Windows' "show animations" off, or the shell's own animations switched off in Gnomish Center.
const reduceMotion = { get matches() { return matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('no-motion'); } };
const mediaWrap = $('#media-wrap');
const mediaCard = $('#media');
$('#media-prev').innerHTML = ICONS.skipPrev;
$('#media-next').innerHTML = ICONS.skipNext;
$('#media-toggle .ic-play').innerHTML = ICONS.play;
$('#media-toggle .ic-pause').innerHTML = ICONS.pause;
$('#media-art').innerHTML = ICONS.music;

let media = null;        // what is shown
let mediaLive = false;   // the calendar is on screen, or about to be
let mediaArtKey = null;
let mediaTextKey = null;
let swapDir = 1;         // track change slides left (next) or right (previous)
let foldTimer = null;

function animate(el, frames, opts) {
  if (reduceMotion.matches) return null;
  return el.animate(frames, opts);
}

// Unfold / fold. The window grows first (its extra area is transparent) so nothing gets cut off,
// and is fitted to the card once the movement is over.
function setMediaOpen(open) {
  if (mediaWrap.classList.contains('open') === open) return;
  clearTimeout(foldTimer);
  if (open) {
    const card = $('#calendar-panel');
    api.resizePopover(card.offsetHeight + mediaCard.offsetHeight + 12 + 6 + 14);
  }
  mediaWrap.classList.toggle('open', open);
  foldTimer = setTimeout(fitWindow, 560);
}

// Folded at once, with no animation (each time the calendar opens).
function resetMedia() {
  mediaLive = false;
  media = null;
  mediaWrap.classList.add('instant');
  mediaWrap.classList.remove('open', 'there');
  void mediaWrap.offsetWidth;
  mediaWrap.classList.remove('instant');
  mediaArtKey = null;
  mediaTextKey = null;
  for (const l of document.querySelectorAll('#media-art .layer, #media-bg .layer')) l.remove();
  stopMotion();
}

// The cover arrives as large as the program gave it (often 1280 x 720). It is decoded off the page's thread and
// made small once: one picture for the frame, and a tiny blurred one that is stretched into the backdrop.
// (A CSS blur is worked out again for every frame that moves, some 200 times a second on a fast monitor.)
const COVER = 58, BACK_W = 88, BACK_H = 64;
let covers = { key: null, ready: null }; // the last one is kept: the calendar opens with it
function coverCanvas(bitmap, w, h, bleed, filter) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true }); // tiny: not worth waking the graphics card for
  if (filter) ctx.filter = filter;
  const k = Math.max((w + 2 * bleed) / bitmap.width, (h + 2 * bleed) / bitmap.height);
  ctx.drawImage(bitmap, (w - bitmap.width * k) / 2, (h - bitmap.height * k) / 2, bitmap.width * k, bitmap.height * k);
  return c;
}
function loadCover(key, url) {
  if (covers.key === key) return covers.ready;
  const ready = (async () => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const px = Math.round(COVER * (window.devicePixelRatio || 1));
    const k = Math.max(px / img.naturalWidth, px / img.naturalHeight);
    const small = await createImageBitmap(img, { resizeWidth: Math.max(1, Math.round(img.naturalWidth * k)), resizeHeight: Math.max(1, Math.round(img.naturalHeight * k)), resizeQuality: 'high' });
    const made = { cover: coverCanvas(small, px, px, 0), back: coverCanvas(small, BACK_W, BACK_H, 10, 'blur(6px) saturate(1.9)') };
    small.close();
    return made;
  })().catch(() => null); // not a picture
  covers = { key, ready };
  return ready;
}
// The new cover and backdrop come in over the old ones, which then go. at once: with the calendar itself.
async function setArt(key, url, atOnce) {
  const made = key ? await loadCover(key, url) : null;
  if (mediaArtKey !== key) return; // overtaken by a newer one
  const art = $('#media-art'), bg = $('#media-bg');
  for (const old of art.querySelectorAll('.layer:not(.out)')) {
    old.classList.remove('in');
    old.classList.add('out');
    setTimeout(() => old.remove(), 300);
  }
  for (const old of bg.querySelectorAll('.layer')) {
    old.classList.remove('on');
    setTimeout(() => old.remove(), 750);
  }
  if (!made) return;
  made.cover.className = atOnce ? 'layer' : 'layer in';
  art.appendChild(made.cover);
  made.back.className = atOnce ? 'layer on' : 'layer';
  bg.appendChild(made.back);
  moveBackdrop();
  if (!atOnce) requestAnimationFrame(() => requestAnimationFrame(() => made.back.classList.add('on')));
}

// The equalizer and the drifting backdrop, moved together a fixed number of times a second and not with
// every frame of the monitor: the whole see-through window is put together anew each time.
const MOTION_MS = 40;
const DRIFT_S = 16;
const BARS = [...document.querySelectorAll('.eq i')].map((el, i) => ({ el, period: [820, 620, 980, 720][i], ahead: [0, 300, 120, 480][i] }));
let motionTimer = null;
const swing = (t, period) => 0.5 - 0.5 * Math.cos(Math.PI * t / period); // 0 -> 1 -> 0, eased
function moveBackdrop() {
  const p = reduceMotion.matches ? 0 : swing(performance.now() / 1000, DRIFT_S);
  for (const l of document.querySelectorAll('#media-bg .layer')) l.style.transform = `scale(${1.05 + 0.25 * p}) rotate(${10 * p}deg) translate(${12 * p}px, ${-8 * p}px)`;
}
function motion() {
  const now = performance.now();
  for (const b of BARS) b.el.style.transform = `scaleY(${(0.2 + 0.8 * swing(now + b.ahead, b.period)).toFixed(3)})`;
  moveBackdrop();
}
function syncMotion() {
  const on = !!media && media.status === 'playing' && mediaLive && !reduceMotion.matches;
  if (on === !!motionTimer) return;
  clearInterval(motionTimer);
  motionTimer = on ? setInterval(motion, MOTION_MS) : null;
  if (!on) for (const b of BARS) b.el.style.transform = '';
}
function stopMotion() {
  mediaLive = false;
  clearTimeout(progressTimer);
  progressTimer = null;
  syncMotion();
}

// Title and artist: the old ones slide out, the new ones slide in from the other side.
function setText(title, artist, animated) {
  const key = title + '\n' + artist;
  if (key === mediaTextKey) return;
  mediaTextKey = key;
  const el = $('#media-text');
  const apply = () => {
    $('#media-title').textContent = title;
    $('#media-title').title = title;
    $('#media-artist').textContent = artist;
  };
  el.getAnimations().forEach((a) => a.cancel());
  const d = swapDir;
  swapDir = 1;
  const out = animated && animate(el, [
    { opacity: 1, transform: 'none', filter: 'blur(0)' },
    { opacity: 0, transform: `translateX(${-30 * d}px)`, filter: 'blur(4px)' },
  ], { duration: 170, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' });
  if (!out) { apply(); return; }
  out.finished.then(() => {
    if (mediaTextKey !== key) return; // overtaken by a newer change
    apply();
    animate(el, [
      { opacity: 0, transform: `translateX(${30 * d}px)`, filter: 'blur(4px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0)' },
    ], { duration: 460, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)', fill: 'forwards' });
  }).catch(() => { /* cancelled */ });
}

// Progress: apps report the position only when something happens, so it is moved on here, as often as the
// bar gets half a pixel longer or the time changes. Big jumps (new track, seek) glide instead of snapping.
let progressTimer = null;
let lastFrac = 0;
const fmtTime = (s) => { s = Math.floor(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function mediaPosition(m) {
  const moving = m.status === 'playing' && m.updated ? (Date.now() - m.updated) / 1000 * (m.rate || 1) : 0;
  return Math.min(m.duration, Math.max(0, m.position + moving));
}
function tickProgress() {
  clearTimeout(progressTimer);
  progressTimer = null;
  if (!media || !media.duration) return;
  const at = mediaPosition(media);
  const frac = at / media.duration;
  const fill = $('#media-fill');
  if (Math.abs(frac - lastFrac) > 0.03) {
    fill.style.transition = reduceMotion.matches || !mediaWrap.classList.contains('open') ? 'none' : 'transform 450ms cubic-bezier(0.2, 0.9, 0.25, 1)';
    setTimeout(() => { fill.style.transition = 'none'; }, 460);
  }
  fill.style.transform = `scaleX(${frac})`;
  lastFrac = frac;
  const pos = fmtTime(at);
  if ($('#media-pos').textContent !== pos) $('#media-pos').textContent = pos;
  if (media.status !== 'playing' || !mediaLive) return;
  const rate = media.rate || 1;
  const second = (1 - at % 1) / rate * 1000 + 5;
  const halfPixel = media.duration / rate / (244 * 2 * (window.devicePixelRatio || 1)) * 1000;
  progressTimer = setTimeout(tickProgress, Math.max(MOTION_MS, Math.min(second, halfPixel)));
}

// atOnce: the calendar is just opening, and the player is a part of it. -> when its cover is ready
function renderMedia(s, atOnce = false) {
  if (!mediaLive) return null;
  const next = s && (s.status === 'playing' || s.status === 'paused') && (s.title || s.artist) ? s : null;
  const wasOpen = mediaWrap.classList.contains('open');
  media = next;
  if (!media) { syncMotion(); setMediaOpen(false); return null; }

  $('#media-app').textContent = media.app || '';
  setText(media.title || media.artist, media.title ? media.artist : '', wasOpen);
  // (The picture itself comes only with the first state that has it.)
  const artKey = media.artKey || '';
  let cover = null;
  if (artKey !== mediaArtKey) { mediaArtKey = artKey; cover = setArt(artKey, media.art, atOnce); }

  const playing = media.status === 'playing';
  mediaCard.classList.toggle('paused', !playing);
  const toggle = $('#media-toggle');
  toggle.setAttribute('aria-label', tr(playing ? 'pause' : 'play'));
  toggle.disabled = !media.canPlayPause;
  $('#media-prev').disabled = !media.canPrev;
  $('#media-next').disabled = !media.canNext;

  $('#media-progress').hidden = !media.duration;
  if (media.duration) {
    $('#media-dur').textContent = fmtTime(media.duration);
    tickProgress();
  }
  syncMotion();
  if (atOnce) {
    mediaWrap.classList.add('instant');
    mediaWrap.classList.add('open', 'there');
    void mediaWrap.offsetWidth;
    mediaWrap.classList.remove('instant');
  } else setMediaOpen(true);
  return cover;
}

async function mediaCommand(cmd) {
  const s = await api.mediaControl(cmd);
  if (s) renderMedia(s);
}
$('#media-toggle').onclick = (e) => {
  const btn = e.currentTarget;
  btn.classList.remove('ring');
  void btn.offsetWidth;
  btn.classList.add('ring');
  // Flip at once (keeping the position where it is); the real state follows from the app.
  if (media) {
    const pos = media.duration ? mediaPosition(media) : media.position;
    renderMedia({ ...media, status: media.status === 'playing' ? 'paused' : 'playing', position: pos, updated: Date.now() });
  }
  mediaCommand('toggle');
};
function nudge(btn, dir) {
  animate(btn.firstElementChild, [
    { transform: 'translateX(0)' }, { transform: `translateX(${dir * 6}px)` }, { transform: 'translateX(0)' },
  ], { duration: 360, easing: 'cubic-bezier(0.3, 1.5, 0.5, 1)' });
}
$('#media-prev').onclick = (e) => {
  nudge(e.currentTarget, -1);
  swapDir = -1;
  setTimeout(() => { swapDir = 1; }, 3000); // a later, natural track change goes the usual way
  mediaCommand('prev');
};
$('#media-next').onclick = (e) => { nudge(e.currentTarget, 1); swapDir = 1; mediaCommand('next'); };
api.on('media:state', (s) => renderMedia(s));
$('#prev').innerHTML = ICONS.back;
$('#next').innerHTML = ICONS.next;
$('#prev').onclick = () => { shown = new Date(shown.getFullYear(), shown.getMonth() - 1, 1); renderCalendar('prev'); };
$('#next').onclick = () => { shown = new Date(shown.getFullYear(), shown.getMonth() + 1, 1); renderCalendar('next'); };
$('.today-head').onclick = () => {
  const now = new Date();
  const dir = now < shown ? 'prev' : now.getMonth() !== shown.getMonth() || now.getFullYear() !== shown.getFullYear() ? 'next' : null;
  shown = now;
  renderCalendar(dir);
};
// Wheel over the calendar flips months too.
$('.cal').addEventListener('wheel', (e) => {
  const d = e.deltaY > 0 ? 1 : -1;
  shown = new Date(shown.getFullYear(), shown.getMonth() + d, 1);
  renderCalendar(d > 0 ? 'next' : 'prev');
}, { passive: true });

// The month grid and title slide in from the side we are moving towards.
function slide(el, dir) {
  el.classList.remove('slide-next', 'slide-prev');
  if (!dir) return;
  void el.offsetWidth;
  el.classList.add('slide-' + dir);
}

function renderCalendar(dir) {
  const today = new Date();
  const fmt = TEXTS.dates;
  $('#wd').textContent = fmt.weekday(today);
  $('#full').textContent = fmt.full(today);
  const y = shown.getFullYear(), m = shown.getMonth();
  $('#month').textContent = fmt.month(shown) + (y !== today.getFullYear() ? ' ' + y : '');

  const grid = $('#grid');
  grid.innerHTML = fmt.weekHeads.map((d) => `<div class="h">${d}</div>`).join('');
  const first = new Date(y, m, 1);
  const offset = (first.getDay() + 6) % 7; // Monday-first
  const start = new Date(y, m, 1 - offset);
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const el = document.createElement('div');
    el.className = 'd';
    if (d.getMonth() !== m) el.classList.add('other');
    if (i % 7 >= 5) el.classList.add('weekend');
    if (d.toDateString() === today.toDateString()) el.classList.add('today');
    el.textContent = d.getDate();
    grid.appendChild(el);
  }
  slide(grid, dir);
  slide($('#month'), dir);
}

// ---------------------------------------------------------------- quick settings
let state = { taskbarHidden: false, darkStyle: true };

$('#qs-center').innerHTML = ICONS.palette;
// ---- screen recording: one button; the main process closes this menu before recording starts.
let recordState = null;
function renderRecord(st) {
  recordState = st;
  const b = $('#qs-rec');
  const status = (st && st.status) || 'idle';
  const recording = status === 'recording';
  b.classList.toggle('recording', recording);
  b.classList.toggle('busy', status === 'starting' || status === 'stopping');
  b.innerHTML = recording ? ICONS.stop : ICONS.record;
  b.title = tr(recording ? 'recStopKeys' : 'recStartKeys');
}
renderRecord(null);
api.recordState().then(renderRecord).catch(() => {});
api.on('rec:state', renderRecord);
$('#qs-rec').onclick = () => api.recordToggle();
$('#qs-lock').innerHTML = ICONS.lock;
$('#qs-power').innerHTML = ICONS.power;
$('#pm-ico').innerHTML = ICONS.power;
$('#t-taskbar .ico').innerHTML = ICONS.taskbar;
$('#t-dark .ico').innerHTML = ICONS.darkStyle;
$('#t-hover .ico').innerHTML = ICONS.pointer;
$('#t-taskmgr .ico').innerHTML = ICONS.taskmgr;
const itemIcons = { sleep: ICONS.moon, restart: ICONS.restart, shutdown: ICONS.power, logout: ICONS.logout, quit: ICONS.exit };
document.querySelectorAll('#power-menu .item').forEach((b) => { b.querySelector('.i').innerHTML = itemIcons[b.dataset.act]; });

$('#qs-center').onclick = () => api.system('center'); // the shell's own settings
$('#qs-lock').onclick = () => api.system('lock');
$('#qs-power').onclick = () => showView($('#power-menu').hidden ? 'power' : 'toggles');

function flip(el) { el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip'); }
$('#t-taskbar').onclick = async () => { flip($('#t-taskbar')); state.taskbarHidden = await api.system('toggle-taskbar'); renderToggles(); };
$('#t-dark').onclick = async () => { flip($('#t-dark')); state.darkStyle = await api.system('toggle-dark'); renderToggles(); };
$('#t-taskmgr').onclick = () => api.system('taskmgr'); // an action, not a switch: it stays gray
$('#t-hover').onclick = async () => { flip($('#t-hover')); state.focusOnHover = await api.system('toggle-hover-focus'); renderToggles(); };

// ---- volume: the slider sets the system volume as it moves; the speaker button opens the list of
// playback devices (a right click on it mutes, as does the last item of that list)
const slider = $('#vol-slider');
function renderVolume() {
  const v = state.volume;
  $('#volume-row').hidden = !v; // no audio device
  if (!v) return;
  const pct = Math.round(v.level * 100);
  slider.value = pct;
  slider.style.setProperty('--v', pct + '%');
  slider.classList.toggle('muted', v.muted);
  $('#qs-vol').classList.toggle('muted', v.muted);
  $('#qs-vol').innerHTML = v.muted || pct === 0 ? ICONS.volumeMute : ICONS.volume;
  $('#qs-vol').title = tr('soundOutputHint', v.muted);
  $('#am-mute .i').innerHTML = v.muted ? ICONS.volume : ICONS.volumeMute;
  $('#am-mute .label').textContent = tr(v.muted ? 'unmute' : 'mute');
}
// Turned elsewhere (the knob of a keyboard, another program): the slider goes along. Not under the user's own hand, where
// what comes back is a moment old.
const OWN_MS = 400;
let touchedAt = -Infinity, heardTimer = null;
function volumeHeard(v) {
  clearTimeout(heardTimer);
  const wait = slider.matches(':active') ? OWN_MS : touchedAt + OWN_MS - performance.now();
  if (wait > 0) { heardTimer = setTimeout(volumeHeard, wait, v); return; }
  state.volume = v;
  renderVolume();
}
api.on('popover:volume', volumeHeard);
// At most one update per frame while dragging.
let volQueued = false;
slider.addEventListener('input', () => {
  touchedAt = performance.now();
  const pct = Number(slider.value);
  state.volume = { ...state.volume, level: pct / 100 };
  if (state.volume.muted && pct > 0) { state.volume.muted = false; api.setMuted(false); } // moving it unmutes
  renderVolume();
  if (volQueued) return;
  volQueued = true;
  requestAnimationFrame(() => { volQueued = false; api.setVolume(state.volume.level); });
});
slider.addEventListener('change', () => { touchedAt = performance.now(); api.setVolume(Number(slider.value) / 100); });
async function toggleMute() {
  if (!state.volume) return;
  const v = await api.setMuted(!state.volume.muted);
  if (v) { state.volume = v; renderVolume(); }
}
$('#qs-vol').oncontextmenu = (e) => { e.preventDefault(); toggleMute(); };
$('#am-mute').onclick = toggleMute;

// ---- playback devices: all that are plugged in now, the one in use ticked. A click moves the sound
// there; the list stays open, so another one can be tried right away.
let devicesTimer = null;
let selecting = 0;
function renderDevices(list, box = $('#audio-list'), select = selectDevice) {
  const key = JSON.stringify(list.map((d) => [d.id, d.name, d.detail, d.kind]));
  if (key !== box.dataset.key) {
    const before = view === 'audio' && box.offsetParent ? new Set([...box.children].map((b) => b.dataset.id)) : null;
    box.dataset.key = key;
    box.textContent = '';
    for (const d of list) {
      const b = document.createElement('button');
      b.className = 'item device';
      b.dataset.id = d.id;
      b.setAttribute('role', 'radio');
      b.innerHTML = '<span class="i"></span><span class="names"><div class="n"></div><div class="d"></div></span><span class="mark"></span>';
      b.querySelector('.i').innerHTML = ICONS[d.kind] || ICONS.speakers;
      b.querySelector('.n').textContent = d.name;
      b.querySelector('.d').textContent = d.detail;
      b.querySelector('.d').hidden = !d.detail;
      b.querySelector('.mark').innerHTML = ICONS.check;
      b.onclick = () => select(d.id);
      box.appendChild(b);
    }
    if (!list.length) {
      const none = document.createElement('div');
      none.className = 'none';
      none.dataset.t = 'noDevices';
      none.textContent = tr('noDevices');
      box.appendChild(none);
    }
    if (before) {
      fitWindow();
      for (const b of box.children) if (!before.has(b.dataset.id)) dropIn(b, 0); // just plugged in
    }
  }
  markDevice((list.find((d) => d.current) || {}).id, box);
}
function markDevice(id, box = $('#audio-list')) {
  for (const b of box.querySelectorAll('.device')) {
    b.classList.toggle('current', b.dataset.id === id);
    b.setAttribute('aria-checked', String(b.dataset.id === id));
  }
}
async function selectDevice(id) {
  const turn = ++selecting;
  markDevice(id); // at once; what Windows says follows
  const r = await api.selectAudioDevice(id);
  if (turn !== selecting) return; // another one was picked meanwhile
  selecting = 0;
  renderDevices(r.devices);
  if (r.volume) { state.volume = r.volume; renderVolume(); } // each device has its own volume
}
// Headphones plugged in or pulled out while the list is open show up in it.
async function refreshDevices() {
  const list = await api.audioDevices();
  if (!selecting) renderDevices(list);
}
function watchDevices(on) {
  clearInterval(devicesTimer);
  devicesTimer = on ? setInterval(() => TABS[tab](), 1500) : null;
}

// ---- microphones: the same list; the switch under it mutes the one programs listen to
let micMuted = false;
let micTurn = 0;
function renderMic(devices, mic) {
  if (devices) renderDevices(devices, $('#mic-list'), selectMic);
  if (!mic) return;
  micMuted = mic.muted;
  $('#mic-mute').hidden = $('#pane-mic .sep').hidden = !mic.available;
  $('#mic-mute .i').innerHTML = mic.muted ? ICONS.mic : ICONS.micOff;
  $('#mic-mute .label').textContent = tr(mic.muted ? 'micOn' : 'micOff');
  const text = !mic.available ? '' : (mic.muted ? tr('micIsOff') : '') + (mic.users.length ? tr('micUsedBy', mic.users.join(', ')) : tr('micUnused'));
  const el = $('#mic-users');
  if (el.textContent === text) return;
  el.textContent = text;
  el.hidden = !text;
  if (view === 'audio' && tab === 'mic') fitWindow();
}
async function refreshMic() {
  const turn = micTurn;
  const r = await api.microphones();
  if (r && turn === micTurn) renderMic(r.devices, r.mic);
}
async function selectMic(id) {
  const turn = ++micTurn;
  markDevice(id, $('#mic-list'));
  const r = await api.selectMicrophone(id);
  if (r && turn === micTurn) renderMic(r.devices, r.mic);
}
$('#mic-mute').onclick = async () => {
  const turn = ++micTurn;
  const mic = await api.setMicMuted(!micMuted);
  if (turn === micTurn) renderMic(null, mic);
};

// ---- volume of each program that has sound: its icon mutes it, as the speaker button does for everything
const programIcons = new Map(); // key -> image address, so a menu opened again has them at once
const programs = new Map(); // key -> { el, level, muted, touched, queued }
const PROGRAM_ICON = Math.round(24 * (window.devicePixelRatio || 1));
function drawProgram(p) {
  const pct = Math.round(p.level * 100);
  const s = p.el.querySelector('.slider');
  if (Number(s.value) !== pct) s.value = pct;
  s.style.setProperty('--v', pct + '%');
  s.classList.toggle('muted', p.muted);
  p.el.classList.toggle('muted', p.muted);
  p.el.querySelector('.pct').textContent = p.muted ? tr('muted') : tr('percent', pct);
  p.el.querySelector('.p-ico').title = tr(p.muted ? 'unmute' : 'mute');
}
function addProgram(d) {
  const el = document.createElement('div');
  el.className = 'program';
  el.innerHTML = '<button class="p-ico"><span class="i"></span><span class="off"></span></button><div class="p-main"><div class="p-top"><span class="n"></span><span class="pct"></span></div><input type="range" class="slider" min="0" max="100" step="1"></div>';
  const holder = el.querySelector('.i');
  const letter = document.createElement('span');
  letter.className = 'letter';
  if (d.key === 'system') letter.innerHTML = ICONS.bell; else letter.textContent = d.name.charAt(0).toUpperCase();
  holder.appendChild(letter);
  el.querySelector('.off').innerHTML = ICONS.volumeMute;
  el.querySelector('.n').textContent = d.name;
  const s = el.querySelector('.slider');
  s.setAttribute('aria-label', tr('volumeOf', d.name));
  const p = { el, level: d.level, muted: d.muted, touched: 0, queued: false };
  s.addEventListener('input', () => {
    p.touched = Date.now();
    p.level = Number(s.value) / 100;
    const unmute = p.muted && p.level > 0; // moving it unmutes
    if (unmute) p.muted = false;
    drawProgram(p);
    if (unmute) api.setProgramVolume(d.key, { muted: false });
    if (p.queued) return; // at most one a frame
    p.queued = true;
    requestAnimationFrame(() => { p.queued = false; api.setProgramVolume(d.key, { level: p.level }); });
  });
  el.querySelector('.p-ico').onclick = () => {
    p.touched = Date.now();
    p.muted = !p.muted;
    drawProgram(p);
    api.setProgramVolume(d.key, { muted: p.muted });
  };
  const showIcon = (url) => {
    const img = new Image();
    img.draggable = false;
    img.onload = () => holder.replaceChildren(img);
    img.src = url;
  };
  if (programIcons.has(d.key)) showIcon(programIcons.get(d.key));
  else if (d.key !== 'system') {
    api.programIcon(d.key, PROGRAM_ICON).then((url) => { if (url) { programIcons.set(d.key, url); showIcon(url); } }).catch(() => {});
  }
  programs.set(d.key, p);
  return p;
}
// Rows keep their places while the list is open: nothing moves away under the pointer.
function renderPrograms(list) {
  const box = $('#program-list');
  const open = view === 'audio' && tab === 'programs';
  const had = box.childElementCount;
  for (const [key, p] of programs) if (!list.some((d) => d.key === key)) { p.el.remove(); programs.delete(key); }
  for (const d of list) {
    let p = programs.get(d.key);
    if (!p) {
      p = addProgram(d);
      box.appendChild(p.el);
      if (open && had) dropIn(p.el, 0);
    } else if (Date.now() - p.touched > 1000) { p.level = d.level; p.muted = d.muted; } // not under the user's hand
    drawProgram(p);
  }
  let none = box.querySelector('.none');
  if (!list.length && !none) {
    none = document.createElement('div');
    none.className = 'none';
    none.dataset.t = 'noPrograms';
    none.textContent = tr('noPrograms');
    box.appendChild(none);
  } else if (list.length && none) none.remove();
  if (open && box.childElementCount !== had) fitWindow();
}
async function refreshPrograms() {
  const list = await api.programVolumes();
  if (list) renderPrograms(list);
}

// ---- the three parts of the sound menu
const TABS = { out: refreshDevices, programs: refreshPrograms, mic: refreshMic };
const FIRST_TAB = 'programs';
let tab = FIRST_TAB;
let tabWanted = FIRST_TAB;
function setTab(t) {
  tab = tabWanted = t;
  for (const b of document.querySelectorAll('.tab')) {
    b.classList.toggle('on', b.dataset.tab === t);
    b.setAttribute('aria-selected', String(b.dataset.tab === t));
  }
  for (const name of Object.keys(TABS)) $('#pane-' + name).hidden = name !== t;
}
const tabRows = () => [...$('#pane-' + tab).children].flatMap((el) => (el.id.endsWith('-list') ? [...el.children] : [el])).filter((el) => !el.hidden);
// Fills a tab before it is shown; a slow answer does not hold it back, the rows come in later then.
function loadTab(t) {
  if (t === 'programs') { programs.clear(); $('#program-list').textContent = ''; } // anew, those playing first
  return Promise.race([TABS[t]().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
}
async function openTab(t) {
  if (tabWanted === t) return;
  tabWanted = t;
  await loadTab(t); // first, so the menu takes its full height at once
  if (view !== 'audio' || tabWanted !== t) return;
  const card = $('#quick-panel');
  const start = card.offsetHeight;
  if (morph) morph.end();
  setTab(t);
  tabRows().forEach((el, i) => dropIn(el, Math.min(i, 8) * 26));
  glideHeight(start);
}
// The menu's contents have changed: from the height it had to the one it needs.
function glideHeight(start) {
  const card = $('#quick-panel');
  const target = card.offsetHeight;
  if (reduceMotion.matches || start === target || !card.classList.contains('shown')) { fitWindow(); return; }
  api.resizePopover(Math.max(start, target) + 6 + 14);
  card.classList.add('morphing');
  const grow = card.animate([{ height: start + 'px' }, { height: target + 'px' }], { duration: 300, easing: GLIDE });
  const now = morph = { end() {
    if (morph !== now) return;
    morph = null;
    grow.cancel();
    card.classList.remove('morphing');
  } };
  grow.onfinish = () => { now.end(); fitWindow(); };
}
for (const b of document.querySelectorAll('.tab')) b.onclick = () => openTab(b.dataset.tab);
setTab(FIRST_TAB);

$('#qs-vol').onclick = async () => {
  if (view === 'audio') { showView('toggles'); return; }
  const from = view;
  setTab(FIRST_TAB);
  await loadTab(FIRST_TAB); // first, so the menu opens at its full height
  if (view === from) showView('audio');
};

// ---- the list unfolds from the speaker button: the card grows to its new height while the devices
// drop in one after another, and the tick of the one in use is drawn last.
const SPRING = 'cubic-bezier(0.34, 1.5, 0.5, 1)';
const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)';
function dropIn(el, delay) {
  animate(el, [{ opacity: 0, transform: 'translateY(-12px) scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: 350, delay, easing: GLIDE, fill: 'backwards' });
  const icon = el.querySelector('.i svg');
  if (icon) animate(icon, [{ transform: 'scale(0.3)' }, { transform: 'none' }], { duration: 460, delay: delay + 40, easing: SPRING, fill: 'backwards' });
}
function unfoldDevices() {
  const menu = $('#audio-menu');
  animate(menu, [{ opacity: 0, transform: 'translateY(-14px) scale(0.92)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: GLIDE });
  const rows = [menu.querySelector('.tabs'), ...tabRows()];
  // Once the old view has faded, so their texts never mix; a long list does not take longer.
  rows.forEach((el, i) => dropIn(el, 80 + Math.min(i, 8) * 34));
  const tick = menu.querySelector('.device.current .mark path');
  if (tick) {
    const n = Math.ceil(tick.getTotalLength()) + 1;
    animate(tick, [{ strokeDasharray: n, strokeDashoffset: n }, { strokeDasharray: n, strokeDashoffset: 0 }], { duration: 300, delay: 300, easing: GLIDE, fill: 'backwards' });
  }
  animate($('#qs-vol svg'), [{ transform: 'scale(0.78)' }, { transform: 'none' }], { duration: 480, easing: SPRING });
}

let morph = null; // the change of view under way: { grow, end }
function changeView(from, to, apply) {
  const card = $('#quick-panel');
  const start = card.offsetHeight; // also right in the middle of the previous change
  if (morph) morph.end();
  const top = from.offsetTop - parseFloat(getComputedStyle(from).marginTop);
  apply();
  const target = card.offsetHeight;
  api.resizePopover(Math.max(start, target) + 6 + 14); // grows first (the extra part is transparent)
  from.hidden = false;
  from.classList.add('leaving-view');
  from.style.top = top + 'px';
  card.classList.add('morphing');
  const grow = animate(card, [{ height: start + 'px' }, { height: target + 'px' }], { duration: to.id === 'audio-menu' || to.id === 'wifi-menu' ? 420 : 320, easing: GLIDE });
  const fade = animate(from, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.96)' }], { duration: 90, easing: 'ease-out', fill: 'forwards' });
  const now = morph = { grow, end() {
    if (morph !== now) return;
    morph = null;
    grow.cancel();
    fade.cancel();
    from.classList.remove('leaving-view');
    from.style.top = '';
    from.hidden = true;
    card.classList.remove('morphing');
  } };
  grow.onfinish = () => { now.end(); fitWindow(); };
}

function renderToggles() {
  renderVolume();
  $('#t-taskbar').classList.toggle('on', !state.taskbarHidden);
  $('#t-taskbar .s').textContent = tr(state.taskbarHidden ? 'taskbarHidden' : 'taskbarShown');
  $('#t-dark').classList.toggle('on', state.darkStyle);
  $('#t-dark .s').textContent = tr(state.darkStyle ? 'on' : 'off');
  $('#t-hover').classList.toggle('on', state.focusOnHover);
  $('#t-hover .s').textContent = tr(state.focusOnHover ? 'on' : 'off');
}

// ---- Wi-Fi: a button with the network in use, there only with an adapter; it opens the networks in reach.
// A click joins one that is open or saved; the others ask for their password in place.
let net = null;          // the last answer: { on, state, name, networks, denied, joining }
let netTimer = null;
let netTurn = 0;
let netOpen = null;      // the id whose buttons or password field are unfolded
let netJoining = null;   // being joined from here
let netFailed = null;    // { id, text }
const netRows = new Map(); // id -> { el, key, moreKey }
$('#t-wifi .go').innerHTML = ICONS.next;
$('#wifi-back').innerHTML = ICONS.back;
$('#wifi-settings .i').innerHTML = ICONS.wifi;
const barsOf = (signal) => (signal >= 67 ? 3 : signal >= 34 ? 2 : 1);

function wifiOpened(there) {
  netFailed = null;
  $('#t-wifi').hidden = !there;
  if (!there) return;
  renderWifi();
  refreshWifi();
}
function renderWifi() {
  const on = !!net && net.on, joined = on && net.state === 'connected';
  $('#t-wifi').classList.toggle('on', joined);
  $('#t-wifi .ico').innerHTML = joined || !on ? (on ? ICONS.wifi : ICONS.wifiOff) : ICONS.wifiBars(0);
  $('#t-wifi .s').textContent = !net ? '' : !on ? tr('wifiOff') : netJoining || net.state === 'joining' ? tr('wifiJoining') : joined ? net.name || tr('wifiOn') : tr('wifiNot');
  $('#wifi-switch').setAttribute('aria-checked', String(!net || on));
  if (view === 'wifi') renderNetworks();
}
async function refreshWifi(list = false) {
  const turn = ++netTurn;
  const s = await api.wifiState({ list, scan: list }).catch(() => null);
  if (turn !== netTurn) return;
  if (s && s.gone) { $('#t-wifi').hidden = true; if (view === 'wifi') showView('toggles'); else fitWindow(); return; } // pulled out
  // Not asked for the networks: those known from before stay.
  net = s ? { ...s, networks: s.networks || (list || !net ? null : net.networks) } : { on: true, state: 'idle', name: '', networks: null, broken: true };
  renderWifi();
}
function watchNetworks(on) {
  clearInterval(netTimer);
  netTimer = on ? setInterval(() => refreshWifi(true), 1800) : null;
}

function netStatus(n) {
  if (netFailed && netFailed.id === n.id) return netFailed.text;
  if (netJoining === n.id || (net.joining === n.id)) return tr('wifiJoining');
  if (n.connected) return tr('wifiOn');
  return n.saved ? tr('wifiSaved') : n.kind === 'open' ? tr('wifiOpen') : n.kind === 'settings' ? tr('wifiByWindows') : '';
}
function addNetwork(n) {
  const el = document.createElement('div');
  el.className = 'net';
  el.innerHTML = '<button class="item device"><span class="i"></span><span class="names"><div class="n"></div><div class="d"></div></span><span class="lock"></span><span class="mark"></span></button>';
  el.querySelector('.n').textContent = n.name;
  el.querySelector('.mark').innerHTML = ICONS.check;
  el.querySelector('.item').onclick = () => pickNetwork(n.id);
  const r = { el, key: '', n };
  netRows.set(n.id, r);
  return r;
}
function drawNetwork(r, n) {
  r.n = n;
  const joining = netJoining === n.id || net.joining === n.id;
  const status = netStatus(n);
  const key = [barsOf(n.signal), n.connected, n.secured, joining, status, netOpen === n.id].join();
  if (key === r.key) return;
  r.key = key;
  r.el.classList.toggle('joining', joining);
  r.el.classList.toggle('failed', !!netFailed && netFailed.id === n.id);
  r.el.classList.toggle('open', netOpen === n.id);
  r.el.querySelector('.device').classList.toggle('current', n.connected && !joining);
  r.el.querySelector('.i').innerHTML = ICONS.wifiBars(barsOf(n.signal));
  r.el.querySelector('.lock').innerHTML = n.secured && !n.connected && !joining ? ICONS.lock : '';
  r.el.querySelector('.d').textContent = status;
  r.el.querySelector('.d').hidden = !status;
}
// Rows keep their places while the list is open: nothing moves away under the pointer.
function renderNetworks() {
  const box = $('#wifi-list');
  const start = $('#quick-panel').offsetHeight;
  const list = (net && net.on && net.networks) || [];
  const had = netRows.size;
  let changed = false;
  for (const [id, r] of netRows) {
    if (list.some((n) => n.id === id) || (list.length && (netOpen === id || netJoining === id))) continue; // (missing from one scan while in use)
    r.el.remove();
    netRows.delete(id);
    if (netOpen === id) netOpen = null;
    changed = true;
  }
  for (const n of list) {
    let r = netRows.get(n.id);
    if (!r) {
      r = addNetwork(n);
      box.appendChild(r.el);
      changed = true;
      if (had) dropIn(r.el, 0);
    }
    drawNetwork(r, n);
  }
  const text = !net ? tr('wifiLooking') : net.broken ? tr('wifiNothing') : !net.on ? tr('wifiIsOff') : net.denied ? tr('wifiDenied') : list.length ? '' : tr('wifiLooking');
  const note = $('#wifi-note');
  if (note.hidden === !!text || note.firstElementChild.textContent !== text) changed = true;
  note.hidden = !text;
  note.firstElementChild.textContent = text;
  note.lastElementChild.hidden = !(net && net.on && net.denied);
  box.hidden = !list.length;
  if (changed && view === 'wifi' && !morph) glideHeight(start);
}
// Anew, in Windows' order: the one in use, the saved ones, then by strength.
function clearNetworks() {
  netOpen = null;
  netRows.clear();
  $('#wifi-list').textContent = '';
}

function closeNetwork() {
  const r = netOpen && netRows.get(netOpen);
  netOpen = null;
  if (!r) return;
  const more = r.el.querySelector('.more');
  if (more) more.remove(); // the password typed goes with it
  drawNetwork(r, r.n);
}
function openNetwork(id, content) {
  const start = $('#quick-panel').offsetHeight;
  if (morph) morph.end();
  closeNetwork();
  const r = netRows.get(id);
  netOpen = id;
  const more = document.createElement('div');
  more.className = 'more';
  more.append(...content);
  r.el.append(more);
  drawNetwork(r, r.n);
  animate(more, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: GLIDE });
  glideHeight(start);
  r.el.scrollIntoView({ block: 'nearest' });
}
function foldNetwork() {
  const start = $('#quick-panel').offsetHeight;
  if (morph) morph.end();
  closeNetwork();
  glideHeight(start);
}
function act(text, fn, go) {
  const b = document.createElement('button');
  b.className = go ? 'act go' : 'act';
  b.textContent = text;
  b.onclick = fn;
  return b;
}
function pickNetwork(id) {
  const n = netRows.get(id).n;
  if (netJoining) return;
  if (netOpen === id) { foldNetwork(); return; }
  if (netFailed) { netFailed = null; for (const r of netRows.values()) drawNetwork(r, r.n); }
  if (n.connected) {
    openNetwork(id, [act(tr('wifiLeave'), () => networkDone(() => api.wifiLeave())), ...(n.saved ? [act(tr('wifiForget'), () => networkDone(() => api.wifiForget(id)))] : [])]);
  } else if (n.saved || n.kind === 'open') joinNetwork(id);
  else if (n.kind === 'password') askPassword(id);
  else api.system('wifi-settings');
}
async function networkDone(fn) {
  foldNetwork();
  await fn();
  refreshWifi(true);
}
function askPassword(id) {
  const field = document.createElement('div');
  field.className = 'field';
  const input = document.createElement('input');
  Object.assign(input, { type: 'password', maxLength: 64, placeholder: tr('wifiPassword'), autocomplete: 'off', spellcheck: false });
  const eye = document.createElement('button');
  eye.innerHTML = ICONS.eye;
  eye.setAttribute('aria-label', tr('wifiShow'));
  eye.onclick = () => { const show = input.type === 'password'; input.type = show ? 'text' : 'password'; eye.classList.toggle('on', show); input.focus(); };
  field.append(input, eye);
  const send = () => { if (input.value.length >= 8) joinNetwork(id, input.value); };
  const go = act(tr('wifiJoin'), send, true);
  go.disabled = true;
  input.oninput = () => { go.disabled = input.value.length < 8; };
  input.onkeydown = (e) => { if (e.key === 'Enter') send(); };
  openNetwork(id, [field, go]);
  input.focus({ preventScroll: true });
}
async function joinNetwork(id, password) {
  if (netJoining) return;
  netFailed = null;
  netJoining = id;
  foldNetwork();
  renderWifi();
  const r = await api.wifiJoin(id, password).catch(() => null);
  netJoining = null;
  const ok = !!r && r.ok;
  if (!ok) netFailed = { id, text: tr(r && r.password ? 'wifiWrong' : 'wifiFailed') };
  await refreshWifi(true);
  renderWifi();
  if (!ok && r && r.password && view === 'wifi' && !netOpen && netRows.has(id) && $('#quick-panel').classList.contains('shown')) askPassword(id);
}

$('#t-wifi').onclick = async () => {
  clearNetworks();
  await Promise.race([refreshWifi(true), new Promise((r) => setTimeout(r, 250))]); // so the menu opens at its full height
  if (view !== 'toggles') return;
  renderNetworks();
  showView('wifi');
};
function unfoldNetworks() {
  const menu = $('#wifi-menu');
  animate(menu, [{ opacity: 0, transform: 'translateY(-14px) scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: GLIDE });
  [menu.querySelector('.head'), ...$('#wifi-list').children].forEach((el, i) => dropIn(el, 80 + Math.min(i, 8) * 34));
}
$('#wifi-back').onclick = () => showView('toggles');
$('#wifi-settings').onclick = () => api.system('wifi-settings');
$('#wifi-note button').onclick = () => api.system('location-settings');
$('#wifi-switch').onclick = async () => {
  const b = $('#wifi-switch');
  const on = b.getAttribute('aria-checked') !== 'true';
  b.setAttribute('aria-checked', String(on));
  b.classList.add('busy');
  netTurn++;
  const ok = await api.wifiRadio(on).catch(() => false);
  b.classList.remove('busy');
  if (!ok) api.system('wifi-settings'); // a switch on the case, or Windows keeps it to itself
  refreshWifi(true);
};

const CONFIRM = { // question, what it means, button
  restart: ['restartAsk', 'appsWillClose', 'restart'],
  shutdown: ['shutdownAsk', 'appsWillClose', 'shutdown'],
  logout: ['logoutAsk', 'willSignOut', 'logout'],
};
let pending = null;

document.querySelectorAll('#power-menu .item').forEach((b) => {
  b.onclick = () => {
    const act = b.dataset.act;
    if (b.hasAttribute('data-confirm')) {
      pending = act;
      const [q, sub, go] = CONFIRM[act];
      $('#cf-q').textContent = tr(q);
      $('#cf-sub').textContent = tr(sub);
      $('#cf-go').textContent = tr(go);
      showView('confirm');
    } else {
      api.system(act);
    }
  };
});
$('#cf-cancel').onclick = () => { pending = null; showView('power'); };
$('#cf-go').onclick = () => { if (pending) api.system(pending); pending = null; };

const VIEWS = { toggles: '#toggles', power: '#power-menu', confirm: '#confirm', audio: '#audio-menu', wifi: '#wifi-menu' };
const UNFOLDS = { audio: unfoldDevices, wifi: unfoldNetworks }; // the views that come and go with motion
let view = 'toggles';
function showView(v) {
  const was = view;
  view = v;
  // Into and out of the device list with motion, when the menu is on screen; everything else at once.
  if (was !== v && (UNFOLDS[was] || UNFOLDS[v]) && !reduceMotion.matches && $('#quick-panel').classList.contains('shown')) {
    changeView($(VIEWS[was]), $(VIEWS[v]), () => setView(v));
    if (UNFOLDS[v]) UNFOLDS[v]();
    return;
  }
  if (morph) morph.end();
  setView(v);
  fitWindow();
}
function setView(v) {
  $('#toggles').hidden = v !== 'toggles';
  $('#power-menu').hidden = v !== 'power';
  $('#confirm').hidden = v !== 'confirm';
  $('#audio-menu').hidden = v !== 'audio';
  $('#wifi-menu').hidden = v !== 'wifi';
  $('#qs-power').classList.toggle('on', v === 'power' || v === 'confirm');
  $('#qs-vol').classList.toggle('on', v === 'audio');
  $('#qs-vol').setAttribute('aria-expanded', String(v === 'audio'));
  watchDevices(v === 'audio');
  watchNetworks(v === 'wifi');
}

function fitWindow() {
  if (morph) return; // on its way to another height; fitted at the end
  const card = document.querySelector('.card:not([hidden])');
  if (card) api.resizePopover(card.offsetHeight + 6 + 14);
}

// ---------------------------------------------------------------- notifications
// Windows' notification centre, newest first. A click opens the app it came from and removes it;
// the cross (or a middle click) only removes it; "Clear" removes them all.
const notifList = $('#notif-list');
const notifIconCache = new Map(); // appId or aumid -> data URL
let notifKey = '';
const NOTIF_ICON = Math.round(32 * (window.devicePixelRatio || 1));

function timeAgo(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return tr('now');
  if (s < 3600) return tr('minutesAgo', Math.floor(s / 60));
  const d = new Date(ms), now = new Date();
  const hm = TEXTS.dates.time(d);
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return tr('yesterdayAt', hm);
  return TEXTS.dates.day(d) + ', ' + hm;
}

async function notifIcon(n, holder) {
  const key = n.appId || n.aumid;
  if (!key) return;
  let url = notifIconCache.get(key);
  if (url === undefined) {
    try { url = n.appId ? await api.appIcon(n.appId, NOTIF_ICON) : await api.notificationIcon(n.aumid, NOTIF_ICON); } catch { url = null; }
    if (url) notifIconCache.set(key, url); // one that could not be read is asked for again the next time
  }
  if (!url) return;
  const img = new Image();
  img.src = url;
  img.draggable = false;
  img.onload = () => { holder.textContent = ''; holder.appendChild(img); };
}

// Notifications from Windows itself (Windows Security, Windows Update, system services) have no app
// icon of their own: they get the Windows logo.
function fromWindows(n) {
  const aumid = n.aumid || '';
  if (/^(Windows\.|Microsoft\.Windows\.)/i.test(aumid) && !/!/.test(aumid)) return true;
  return !n.appId && /^(Безопасность Windows|Windows Security|Центр обновления Windows|Windows Update)$/i.test(n.app || '');
}

function notifItem(n) {
  const el = document.createElement('div');
  el.className = 'notif';
  el.dataset.id = n.id;
  const ico = document.createElement('span');
  ico.className = 'n-ico';
  if (fromWindows(n)) {
    ico.classList.add('win-logo');
    ico.innerHTML = ICONS.windowsLogo;
  } else {
    const letter = document.createElement('span');
    letter.className = 'letter';
    letter.textContent = (n.app || '?').trim().charAt(0).toUpperCase();
    ico.appendChild(letter);
    notifIcon(n, ico);
  }
  const head = document.createElement('div');
  head.className = 'n-head';
  const app = document.createElement('span'); app.className = 'n-app'; app.textContent = n.app || tr('notification');
  const time = document.createElement('span'); time.className = 'n-time'; time.textContent = timeAgo(n.time); time.dataset.time = n.time;
  head.append(app, time);
  const title = document.createElement('div'); title.className = 'n-title'; title.textContent = n.title || n.app || '';
  const body = document.createElement('div'); body.className = 'n-body'; body.textContent = n.body || '';
  const close = document.createElement('button');
  close.className = 'n-close';
  close.dataset.tTitle = 'dismiss';
  close.title = tr('dismiss');
  close.innerHTML = ICONS.close;
  close.onclick = (e) => { e.stopPropagation(); dismissNotif(el, n.id); };
  el.append(ico, head, title);
  if (n.body) el.appendChild(body);
  el.appendChild(close);
  el.onclick = () => api.openNotification(n.id);
  el.onauxclick = (e) => { if (e.button === 1) dismissNotif(el, n.id); };
  return el;
}

// Leaves with a short slide, then the list is redrawn from Windows' answer.
const GONE_MS = 1500; // Windows' answer is long there by then
function goes(el) { el.classList.add('gone'); el.goneAt = Date.now(); }
function dismissNotif(el, id) {
  goes(el);
  setTimeout(async () => renderNotifications(await api.dismissNotification(id)), 180);
}

let notifShown = null;
function renderNotifications(s) {
  notifShown = s;
  const items = (s && s.items) || [];
  const key = items.map((n) => n.id).join(',');
  const empty = !items.length;
  $('#notif-empty').hidden = !empty;
  notifList.hidden = empty;
  $('#notif-foot').hidden = empty;
  $('#notif-empty-text').textContent = !s ? '' // not read yet (the helper is starting)
    : s.access && s.access !== 'Allowed' && s.access !== 'Unknown'
    ? tr('noNotifAccess')
    : tr('noNotifications');
  if (key === notifKey) { // same list: only the times move on
    for (const t of notifList.querySelectorAll('.n-time')) t.textContent = timeAgo(Number(t.dataset.time));
    // One that Windows did not remove is there again, and not an empty place.
    for (const el of notifList.querySelectorAll('.gone')) if (Date.now() - el.goneAt > GONE_MS) el.classList.remove('gone');
    return;
  }
  const before = new Set([...notifList.children].map((c) => c.dataset.id));
  const firstFill = !notifKey;
  notifKey = key;
  notifList.textContent = '';
  for (const n of items) {
    const el = notifItem(n);
    // Only new arrivals animate in; the rest stay put when the list is redrawn.
    if (!firstFill && before.has(n.id)) el.style.animation = 'none';
    notifList.appendChild(el);
  }
}
$('#notif-clear').onclick = async () => {
  for (const el of notifList.children) goes(el);
  setTimeout(async () => renderNotifications(await api.clearNotifications()), 200);
};
api.on('notifications:state', renderNotifications);

// Another language: what is marked in the page has it already (texts.js), the rest is drawn again.
addEventListener('language', () => {
  renderCalendar();
  renderRecord(recordState);
  renderToggles();
  renderWifi();
  renderNotifications(notifShown);
});

// ---------------------------------------------------------------- show / hide
// The hidden window's page is still composited (see sleepSoon in overview.js): the player's endless
// animations and its progress loop would keep the GPU busy. After the closing fade the page
// puts itself to sleep — nothing painted, nothing running — and wakes with the next card.
let sleepTimer = null;
function wake() {
  clearTimeout(sleepTimer);
  document.documentElement.classList.remove('asleep');
}
function sleepSoon() {
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => {
    document.documentElement.classList.add('asleep');
    resetMedia();
  }, 400);
}

const COVER_WAIT_MS = 80;
api.on('popover:show', ({ kind, taskbarHidden, darkStyle, focusOnHover, volume, wifi, media: mediaNow, notifications: notifNow, token }) => {
  wake();
  resetMedia();
  if (kind === 'calendar') { notifKey = ''; renderNotifications(notifNow); }
  state = { taskbarHidden, darkStyle, focusOnHover, volume };
  for (const id of ['calendar-panel', 'quick-panel']) {
    const card = document.getElementById(id);
    card.classList.remove('shown');
    card.hidden = true;
  }
  const card = $(kind === 'calendar' ? '#calendar-panel' : '#quick-panel');
  card.classList.remove('leaving');
  if (kind === 'calendar') { shown = new Date(); renderCalendar(); } else { showView('toggles'); renderToggles(); wifiOpened(wifi); }
  card.hidden = false;
  let cover = null;
  if (kind === 'calendar') { mediaLive = true; cover = renderMedia(mediaNow, true); }
  fitWindow();
  // The window is shown only after this: its first frame is the hidden card, never the old one.
  void card.offsetWidth;
  if (cover) Promise.race([cover, new Promise((r) => setTimeout(r, COVER_WAIT_MS))]).then(() => api.ready(token));
  else api.ready(token);
});

// Now on screen: the card eases in (two frames, so the hidden state is painted first).
api.on('popover:shown', () => {
  const card = document.querySelector('.card:not([hidden])');
  if (card) requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('shown')));
});

// Closing: the card fades up and out; the main process hides the window right after.
api.on('popover:hide', () => {
  hideTip();
  const card = document.querySelector('.card:not([hidden])');
  if (!card) return;
  card.classList.add('leaving');
  card.classList.remove('shown');
  stopMotion();
  clearTimeout(heardTimer);
  watchDevices(false);
  watchNetworks(false);
  closeNetwork();
  sleepSoon();
});

addEventListener('keydown', (e) => { if (e.key === 'Escape') api.closePopover(); });
