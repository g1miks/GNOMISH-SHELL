// What is playing, for the player in the calendar: media-worker.js asks Windows. Nothing is asked while the
// calendar is closed; the thread stays, so that the player is there at once when it opens.
const path = require('path');
const { Worker } = require('worker_threads');

const ANSWER_MS = 5000;
let worker = null;
let watching = false;
let seq = 0;
let onState = () => {};
let log = () => {};
const pending = new Map(); // id -> { resolve, timer }

function prepare() {
  if (worker) return;
  const w = worker = new Worker(path.join(__dirname, 'media-worker.js'));
  w.on('message', (m) => {
    if (m.error) log('media worker:', m.error);
    else if (m.id) settle(m.id, m.state);
    else if (watching) onState(m.state);
  });
  w.on('error', (e) => log('media worker failed:', (e && e.stack) || String(e)));
  w.on('exit', () => {
    if (worker === w) worker = null; // started again the next time the calendar opens
    for (const id of [...pending.keys()]) settle(id, null);
  });
  w.unref();
}
function settle(id, state) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  p.resolve(state);
}
// listener(state or null): at once when watching begins, then whenever it changes
function init(listener, logFn) { onState = listener; log = logFn; }
function watch(on) {
  if (on === watching) return;
  watching = on;
  if (on) prepare();
  if (worker) worker.postMessage({ watch: on });
}
// 'toggle' -> the new state; 'next' | 'prev' -> null, the new track comes to the listener
function control(cmd) {
  if (!['toggle', 'next', 'prev'].includes(cmd)) return Promise.resolve(null);
  prepare();
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, { resolve, timer: setTimeout(() => settle(id, null), ANSWER_MS) });
    worker.postMessage({ id, cmd });
  });
}
function stop() { watching = false; if (worker) worker.postMessage('stop'); }

module.exports = { init, prepare, watch, control, stop };
