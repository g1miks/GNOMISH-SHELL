// Wi-Fi for quick settings. wifi-worker.js does the work; its thread is there only while the menu is used.
const path = require('path');
const { Worker } = require('worker_threads');

const ANSWER_MS = 8000;
const JOIN_MS = 45000;
const IDLE_MS = 60000;
let worker = null;
let seq = 0;
let idleTimer = null;
let log = () => {};
const pending = new Map(); // id -> { resolve, timer }

function start() {
  if (worker) return;
  const w = worker = new Worker(path.join(__dirname, 'wifi-worker.js'));
  w.on('message', (m) => { if (m.error) log('wifi:', m.error); else settle(m.id, m.result); });
  w.on('error', (e) => log('wifi worker failed:', (e && e.stack) || String(e)));
  w.on('exit', () => { // started again by the next request
    if (worker !== w) return;
    worker = null;
    for (const id of [...pending.keys()]) settle(id, null);
  });
}
function settle(id, result) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  if (!pending.size) idleTimer = setTimeout(stop, IDLE_MS).unref();
  p.resolve(result);
}
function stop() {
  clearTimeout(idleTimer);
  const w = worker;
  if (!w) return;
  worker = null;
  for (const id of [...pending.keys()]) { const p = pending.get(id); pending.delete(id); clearTimeout(p.timer); p.resolve(null); }
  w.postMessage('stop');
}
// -> what the command of wifi-worker.js returns; null when it failed
function call(ms, cmd, ...args) {
  clearTimeout(idleTimer);
  start();
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, { resolve, timer: setTimeout(() => settle(id, null), ms) });
    worker.postMessage({ id, cmd, args });
  });
}

module.exports = {
  init: (logFn) => { log = logFn; },
  stop,
  state: (o) => call(ANSWER_MS, 'state', { list: !!(o && o.list), scan: !!(o && o.scan) }),
  join: (id, password) => call(JOIN_MS, 'join', String(id), password === undefined || password === null ? undefined : String(password)),
  leave: () => call(ANSWER_MS, 'leave'),
  forget: (id) => call(ANSWER_MS, 'forget', String(id)),
  radio: (on) => call(ANSWER_MS, 'radio', !!on),
};
