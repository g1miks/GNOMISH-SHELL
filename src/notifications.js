// Windows' notifications (the list of its notification centre): notifications-worker.js asks Windows, one request at a
// time, with one answer for each. Nothing is asked while the calendar is closed.
const threads = require('./threads');

const TIMEOUT_MS = 8000; // Windows can ask the user first
let worker = null;
let seq = 0;
let log = () => {};
const pending = new Map(); // id -> { resolve, timer }

function start() {
  if (worker) return;
  const w = worker = threads.join('sound', 'notifications-worker.js');
  w.on('message', (m) => (m.error ? log('notifications:', m.error) : settle(m.id, m.state)));
  w.on('error', (e) => log('notifications worker failed:', (e && e.stack) || String(e)));
  w.on('exit', () => {
    if (worker === w) worker = null; // started again with the next request
    for (const id of [...pending.keys()]) settle(id, null);
  });
}
function settle(id, state) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  p.resolve(state);
}
// -> { access, items: [{ id, app, aumid, time, title, body }] } or null
function send(cmd, which) {
  start();
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, { resolve, timer: setTimeout(() => settle(id, null), TIMEOUT_MS) });
    worker.postMessage({ id, cmd, which });
  });
}

module.exports = {
  init: (logFn) => { log = logFn; },
  list: () => send('list'),
  dismiss: (id) => (/^\d+$/.test(String(id)) ? send('dismiss', Number(id)) : send('list')),
  clear: () => send('clear'),
  stop: () => { if (worker) worker.postMessage('stop'); },
};
