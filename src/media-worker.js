// Asks Windows what is playing, not on the main thread (see media-sessions.js, threads.js), only while the calendar is open.
//   in:  { watch: bool } | { id, cmd } | 'stop'
//   out: { state } when it has changed, and at once after watch | { id, state } | { error }
const { parentPort } = require('./guest');
const sessions = require('./media-sessions');

const LOOK_MS = 400;
const HURRY_MS = 80;    // after "next" and "previous"
const HURRY_FOR_MS = 2500;
const GONE_MS = 1500;   // between two videos there is nothing for a moment: the player does not fold for that
let watching = false;
let timer = null;
let hurryUntil = 0;
let stick = '';
let sent;               // text of what the shell has
let last = null;
let goneAt = 0;
let lastError = '';
let line = Promise.resolve(); // one thing at a time
const inLine = (fn) => (line = line.then(fn, fn));

const textOf = (s) => JSON.stringify(s && { ...s, art: undefined });
async function look() {
  let s = null;
  try { s = await sessions.state(stick); lastError = ''; } catch (e) {
    sessions.forget(); // Windows' service may have been restarted
    const text = String((e && e.stack) || e);
    if (text !== lastError) { lastError = text; parentPort.postMessage({ error: text }); }
  }
  const whole = s && s.status !== 'changing' && (s.title || s.artist);
  if (!whole && last) {
    goneAt = goneAt || Date.now();
    if (Date.now() - goneAt < GONE_MS) return last;
  }
  goneAt = 0;
  if (s && s.status === 'changing') s = null;
  // Plays something without a name: the program's own is shown (see main.js).
  if (s && !whole && s.status !== 'playing') s = null;
  // Never told when the position was taken: from now on.
  if (s && s.status === 'playing' && !s.updated) {
    const same = last && last.title === s.title && last.position === s.position && last.status === s.status;
    s.updated = same ? last.updated : Date.now();
  }
  return (last = s);
}
async function round(force) {
  clearTimeout(timer);
  const s = await look();
  const text = textOf(s);
  if (watching && (force || text !== sent)) { sent = text; parentPort.postMessage({ state: s }); }
  again();
}
function again() {
  clearTimeout(timer);
  if (watching) timer = setTimeout(() => inLine(() => round(false)), Date.now() < hurryUntil ? HURRY_MS : LOOK_MS);
}

parentPort.on('message', (m) => {
  if (m === 'stop') { watching = false; clearTimeout(timer); parentPort.close(); return; }
  if ('watch' in m) {
    watching = m.watch;
    clearTimeout(timer);
    stick = '';
    if (watching) { last = null; goneAt = 0; sessions.lookAtCoverAgain(); inLine(() => round(true)); }
    return;
  }
  inLine(async () => {
    let s = null;
    try {
      stick = (await sessions.control(m.cmd, stick)) || '';
      if (m.cmd === 'toggle') { s = await look(); sent = textOf(s); } else hurryUntil = Date.now() + HURRY_FOR_MS;
    } catch (e) { parentPort.postMessage({ error: String((e && e.stack) || e) }); }
    parentPort.postMessage({ id: m.id, state: s });
    again();
  });
});
