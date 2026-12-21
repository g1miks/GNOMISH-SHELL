// The shell's side of workspaces: asks the helper process (desktops-worker.js), keeps what it knows, and tells
// when something has changed. Windows does not tell others about its desktops, so they are looked at when
// something happened that comes with every switch: another window in front, a window uncloaked.
const { utilityProcess } = require('electron');
const path = require('path');

module.exports = function makeDesktops({ onChange, log }) {
  let worker = null, on = false, seq = 0;
  let state = null; // { ids, current, others }; null: switched off, or this Windows does not let us
  let key = '';
  const waits = new Map();
  let soon = null, later = null, starts = [];

  function begin() {
    const now = Date.now();
    starts = starts.filter((t) => now - t < 60000);
    if (starts.length >= 4) return null; // it keeps dying: not on this Windows, then
    starts.push(now);
    const w = utilityProcess.fork(path.join(__dirname, 'desktops-worker.js'), [], { serviceName: 'Gnomish workspaces' });
    w.on('message', (m) => {
      const p = waits.get(m.id);
      if (!p) return;
      waits.delete(m.id);
      clearTimeout(p.timer);
      if (m.failed) log('workspaces: ' + m.failed);
      p.resolve(m.failed ? null : m);
    });
    w.on('exit', () => {
      if (worker === w) worker = null;
      for (const [id, p] of waits) if (p.w === w) { waits.delete(id); clearTimeout(p.timer); p.resolve(null); }
    });
    return w;
  }
  function ask(cmd, more, ms = 2500) {
    if (!on && cmd !== 'retire') return Promise.resolve(null);
    if (!worker) worker = begin();
    if (!worker) { take(null); return Promise.resolve(null); }
    const id = ++seq, w = worker;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waits.delete(id);
        log('workspaces: no answer to ' + cmd);
        if (worker === w) { worker = null; w.kill(); } // waiting for Explorer for good
        resolve(null);
      }, ms);
      waits.set(id, { resolve, timer, w });
      w.postMessage({ id, cmd, ...more });
    }).then((m) => { if (m && on) take(m.state); return m; });
  }
  function take(next) {
    state = next;
    const k = next ? JSON.stringify([next.ids, next.current, next.others.map((w) => [w.hwnd, w.desk])]) : '';
    if (k === key) return;
    key = k;
    onChange();
  }

  return {
    get state() { return state; },
    indexOf: (id) => (state ? state.ids.indexOf(id) : -1),
    start() { if (on) return; on = true; starts = []; ask('state', { tidy: true }, 8000); },
    async stop(quitting) {
      if (!on) return;
      on = false;
      clearTimeout(soon);
      clearTimeout(later);
      if (!quitting) await ask('retire');
      if (worker) worker.kill();
      worker = null;
      take(null);
    },
    refresh: (tidy = false) => ask('state', { tidy }),
    // Something happened: looked at soon, and tidied up once it has settled.
    stir() {
      if (!on) return;
      clearTimeout(soon);
      clearTimeout(later);
      soon = setTimeout(() => ask('state', { tidy: false }), 40);
      later = setTimeout(() => ask('state', { tidy: true }), 700);
    },
    go: (desk, animate) => ask('go', { desk, animate, tidy: !animate }),
    move: (hwnd, desk) => ask('move', { hwnd, desk, tidy: true }),
  };
};
