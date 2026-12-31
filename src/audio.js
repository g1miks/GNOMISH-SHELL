// The microphone, the volume of each program and the state of the speaker icon, for the bar and quick settings.
// audio-worker.js does the work. (The system volume and the choice of speakers are in volume.js, on the main thread.)
const path = require('path');
const { Worker } = require('worker_threads');

const ANSWER_MS = 5000;
const NO_MIC = { available: false, muted: false, users: [] };
let worker = null;
let mic = NO_MIC;
let watching = false;
let seq = 0;
let onMic = () => {};
let onVol = () => {};
let onLevel = () => {};
let metering = false;
// Every step of the level is a frame of the bar, and those are not free: 15 a second look smooth, and beside a
// game, where nobody looks at the bar, a few will do.
const METER_MS = 66, METER_CALM_MS = 200;
let calm = false;
let vol;                  // undefined: not known yet; null: no device; { on }
let lookTimer = null;
let restartIn = 2000;
let log = () => {};
const pending = new Map(); // id -> { resolve, timer }

function start() {
  if (worker) return;
  const w = worker = new Worker(path.join(__dirname, 'audio-worker.js'));
  w.on('message', (m) => {
    if (m.error) { log('audio worker:', m.error); return; }
    if (m.mic) { mic = m.mic; restartIn = 2000; onMic(mic); return; }
    if ('level' in m) { onLevel(m.level); return; }
    if ('vol' in m) { vol = m.vol; onVol(vol); return; }
    settle(m.id, m.result);
  });
  w.on('error', (e) => log('audio worker failed:', (e && e.stack) || String(e)));
  w.on('exit', () => {
    if (worker === w) worker = null; // started again by the next request
    onLevel(null);
    for (const id of [...pending.keys()]) settle(id, null);
    if (!watching) return; // stopped
    // Ended by itself: the bar would show the microphone as it was then, for good.
    setTimeout(() => { if (watching) start(); }, restartIn).unref();
    restartIn = Math.min(restartIn * 2, 10 * 60000);
  });
  w.postMessage({ every: calm ? METER_CALM_MS : METER_MS });
  w.postMessage({ meter: metering });
  if (watching) w.postMessage({ watch: true });
}
function settle(id, result) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  p.resolve(result);
}
// -> what the function of sound-sessions.js returns; null when it failed
function call(cmd, ...args) {
  start();
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, { resolve, timer: setTimeout(() => settle(id, null), ANSWER_MS) });
    worker.postMessage({ id, cmd, args });
  });
}

// onMic({ available, muted, users }) and onVol(null | { on }) whenever that changes, while watched.
// onLevel(0..1), many times a second while a program listens and meter(true) is set; null: not measured.
function init(listener, logFn, volListener, levelListener) { onMic = listener; log = logFn; onVol = volListener; onLevel = levelListener; watch(true); }
function meter(on) {
  if (on === metering) return;
  metering = on;
  if (worker) worker.postMessage({ meter: on });
}
// on: a game or a film has the user's attention.
function beCalm(on) {
  if (on === calm) return;
  calm = on;
  if (worker) worker.postMessage({ every: calm ? METER_CALM_MS : METER_MS });
}
// The shell itself has just changed the volume: the bar follows without waiting for the next look.
function lookSoon() {
  if (!lookTimer) lookTimer = setTimeout(() => { lookTimer = null; if (worker && watching) worker.postMessage({ look: true }); }, 60);
}
// Nobody sees the bar while games or videos cover every monitor: nothing is looked up then.
function watch(on) {
  if (on === watching) return;
  watching = on;
  if (worker) worker.postMessage({ watch: on }); else if (on) start();
}
function stop() { watching = false; if (worker) worker.postMessage('stop'); }

module.exports = {
  init, watch, stop, lookSoon, meter, beCalm,
  vol: () => vol,
  mic: () => mic,
  micState: () => call('micState'),
  setMicMuted: (muted) => call('setMicMuted', !!muted),
  mics: () => call('listMics'),
  selectMic: (id) => call('selectMic', String(id)),
  programs: () => call('listPrograms'),
  setProgram: (key, what) => call('setProgram', String(key), what),
};
