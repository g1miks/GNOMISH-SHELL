// The shell's own log, always on and cheap: %APPDATA%\gnomish-shell\shell.log (the previous one is
// kept as shell.log.old once it passes 512 KB).
//
// It holds how the start went (at sign-in the machine is busy and Explorer is still coming up, which
// is where most start-up trouble comes from) and, every 10 minutes, how the shell is doing: memory of
// each of its processes, the longest the main thread was blocked, and counts of what it did. A shell
// that gets slow after hours (a long game session) leaves the trace of what grew in there.
// Writes are queued and asynchronous: logging never blocks the main thread.
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 512 * 1024;
// GNOMISH_HEALTH_MS: another interval, for tests.
const EVERY_MS = Number(process.env.GNOMISH_HEALTH_MS) || 10 * 60 * 1000;
let file = null;
let queue = [];
let writing = false;

function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function init(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'shell.log');
    try { if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.old'); } catch { /* no log yet */ }
  } catch { file = null; }
}

async function flush() {
  if (writing || !file) return;
  writing = true;
  while (queue.length) {
    const text = queue.join('');
    queue = [];
    try { await fs.promises.appendFile(file, text); } catch { /* disk full, file locked: drop it */ }
  }
  writing = false;
}

function log(...parts) {
  if (!file) return;
  queue.push(stamp() + ' ' + parts.join(' ') + '\n');
  flush();
}

// ---- counters, shown (and reset) in each health line
const counts = Object.create(null);
function count(name, n = 1) { counts[name] = (counts[name] || 0) + n; }

// ---- what the shell did lately: a short ring of events (window switches, the bar going away, display
// changes, slow calls), written out only when the main thread stalls, so the log says what led up to it.
const TRACE_MAX = 24;
const traceRing = [];
function trace(...parts) {
  traceRing.push(Date.now() + ' ' + parts.join(' '));
  if (traceRing.length > TRACE_MAX) traceRing.shift();
}
// Shared with stall-worker.js: a beat, and what the main thread is doing right now (a number, see marks).
const shared = new Int32Array(new SharedArrayBuffer(8));
const marks = ['nothing of its own (Electron, Windows)'];
function mark(name) {
  let i = marks.indexOf(name);
  if (i < 0) i = marks.push(name) - 1;
  const was = shared[1];
  shared[1] = i;
  return was;
}
// Runs fn and puts it in the trace if it took longer than `ms`.
function timed(name, fn, ms = 30) {
  const t = Date.now();
  const was = mark(name);
  try { return fn(); } finally {
    shared[1] = was;
    const d = Date.now() - t;
    if (d >= ms) trace('slow', name, d + 'ms');
  }
}

// Names what the main thread is at while it answers a page or moves one of the shell's windows: Windows can keep it
// waiting in either, and the log then said "nothing of its own".
function watchIpc(ipcMain) {
  for (const kind of ['handle', 'on']) {
    const add = ipcMain[kind];
    ipcMain[kind] = (channel, fn) => add.call(ipcMain, channel, (...a) => timed(channel, () => fn(...a)));
  }
}
function watchWindow(name, win) {
  for (const m of ['show', 'showInactive', 'hide', 'focus', 'setBounds', 'setOpacity', 'moveTop', 'destroy']) {
    const f = win[m];
    win[m] = (...a) => timed(name + ' ' + m, () => f.apply(win, a));
  }
  return win;
}

// ---- main-thread stalls: a timer that should tick every 250 ms, and how late it was.
// One that held the thread for a quarter of a second or more is logged right away with the trace.
const STALL_MS = 250;
let worstLag = 0;
let lagOver100 = 0;
let lastStallLog = 0;
function watchLoop() {
  let last = Date.now();
  let cpu = process.cpuUsage();
  setInterval(() => {
    Atomics.add(shared, 0, 1);
    const now = Date.now();
    const lag = now - last - 250;
    last = now;
    const used = process.cpuUsage(cpu);
    cpu = process.cpuUsage();
    if (lag > worstLag) worstLag = lag;
    if (lag > 100) lagOver100++;
    if (lag >= STALL_MS && now - lastStallLog > 2000) {
      lastStallLog = now;
      // Little processor time in a long stall: the shell was waiting (the disk, a game loading, the computer
      // asleep), not working.
      log(`stall ${lag}ms (main thread, processor time ${Math.round((used.user + used.system) / 1000)}ms); before it:`, recentTrace(lag + 3000));
    }
  }, 250).unref();
}
// Looks at the main thread from outside while it hangs (see stall-worker.js). tid: the main thread's.
// The thread keeps the lookout as well (lookout.js): onSeen gets what it tells. -> tell(what), what to look at.
function watchFromOutside(tid, onSeen) {
  const threads = require('./threads');
  let w = null, wanted = null, againIn = 2000;
  const start = () => {
    w = threads.join('watch', 'stall-worker.js', { shared: shared.buffer, tid });
    w.on('message', (m) => {
      if (m.samples) log(`hang seen from outside, in: ${marks[m.mark]};`, m.samples.map((s, i) => `[${i + 1}s] ${s}`).join(' '));
      else if (m.error) log('lookout:', m.error);
      else onSeen(m);
    });
    w.on('error', (e) => log('stall watcher failed:', (e && e.message) || String(e)));
    w.on('exit', () => { // without it the hot corner is dead, and the bar stays under a video
      w = null;
      setTimeout(start, againIn).unref();
      againIn = Math.min(againIn * 2, 5 * 60000);
    });
    if (wanted) w.postMessage(wanted);
  };
  start();
  return (what) => {
    if (what.mons) wanted = what;
    if (w) w.postMessage(what);
  };
}
// The trace of the last `ms`, times relative to now.
function recentTrace(ms) {
  const now = Date.now();
  const lines = traceRing.filter((l) => now - Number(l.slice(0, l.indexOf(' '))) < ms)
    .map((l) => { const i = l.indexOf(' '); return (Number(l.slice(0, i)) - now) + 'ms ' + l.slice(i + 1); });
  return lines.length ? lines.join(' | ') : 'nothing traced';
}

// metrics(): app.getAppMetrics(); extra(): { name: value } of the caller's own state.
function startHealth(metrics, extra) {
  watchLoop();
  const t0 = Date.now();
  const write = () => {
    try {
      const mb = (kb) => Math.round(kb / 1024);
      const procs = metrics().map((m) => {
        const name = m.type === 'Utility' ? (m.serviceName || m.name || 'utility') : m.type;
        // working set / private (committed) memory, CPU
        return `${name.replace(/\s+/g, '_')}=${mb(m.memory.workingSetSize)}/${mb(m.memory.privateBytes || 0)}MB/${Math.round(m.cpu.percentCPUUsage * 10) / 10}%`;
      });
      const heap = process.memoryUsage();
      const own = Object.entries(extra() || {}).map(([k, v]) => `${k}=${v}`);
      const cnt = Object.entries(counts).map(([k, v]) => `${k}=${v}`);
      log('health', `up=${Math.round((Date.now() - t0) / 60000)}min`, `heap=${Math.round(heap.heapUsed / 1048576)}MB`, `ext=${Math.round((heap.external + heap.arrayBuffers) / 1048576)}MB`,
        `lag.worst=${worstLag}ms`, `lag>100ms=${lagOver100}`, ...procs, ...own, ...cnt);
    } catch (e) { log('health failed', e.message); }
    worstLag = 0;
    lagOver100 = 0;
    for (const k of Object.keys(counts)) delete counts[k];
  };
  if (EVERY_MS > 60 * 1000) setTimeout(write, 60 * 1000).unref(); // the first one a minute in: how the start ended up
  setInterval(write, EVERY_MS).unref();
}

module.exports = { init, log, count, trace, timed, recentTrace, startHealth, watchFromOutside, watchIpc, watchWindow };
