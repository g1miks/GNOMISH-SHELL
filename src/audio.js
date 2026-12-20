// The microphone and the volume of each program, for the bar and quick settings. audio-worker.js does the
// work. (The system volume and the choice of speakers are in volume.js, on the main thread.)
const path = require('path');
const { Worker } = require('worker_threads');

const ANSWER_MS = 5000;
const NO_MIC = { available: false, muted: false, users: [] };
let worker = null;
let mic = NO_MIC;
let watching = false;
let seq = 0;
let onMic = () => {};
let log = () => {};
const pending = new Map(); // id -> { resolve, timer }

function start() {
  if (worker) return;
  const w = worker = new Worker(path.join(__dirname, 'audio-worker.js'));
  w.on('message', (m) => {
    if (m.error) { log('audio worker:', m.error); return; }
    if (m.mic) { mic = m.mic; onMic(mic); return; }
    settle(m.id, m.result);
  });
  w.on('error', (e) => log('audio worker failed:', (e && e.stack) || String(e)));
  w.on('exit', () => {
    if (worker === w) worker = null; // started again by the next request
    for (const id of [...pending.keys()]) settle(id, null);
  });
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

// onMic({ available, muted, users }) whenever that changes, while watched.
function init(listener, logFn) { onMic = listener; log = logFn; watch(true); }
// Nobody sees the bar while games or videos cover every monitor: nothing is looked up then.
function watch(on) {
  if (on === watching) return;
  watching = on;
  if (worker) worker.postMessage({ watch: on }); else if (on) start();
}
function stop() { watching = false; if (worker) worker.postMessage('stop'); }

module.exports = {
  init, watch, stop,
  mic: () => mic,
  micState: () => call('micState'),
  setMicMuted: (muted) => call('setMicMuted', !!muted),
  mics: () => call('listMics'),
  selectMic: (id) => call('selectMic', String(id)),
  programs: () => call('listPrograms'),
  setProgram: (key, what) => call('setProgram', String(key), what),
};
