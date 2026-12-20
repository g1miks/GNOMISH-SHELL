// Microphone and per-program volume, on a thread of its own (see sound-sessions.js).
//   in:  { id, cmd, args } | { watch: bool } | 'stop'      out: { id, result } | { mic } | { error }
const { parentPort } = require('worker_threads');
const sound = require('./sound-sessions');

const LOOK_MS = 2000; // how often to see who uses the microphone (about 1 ms each time)
let timer = null;
let sent = '';
function look() {
  const mic = sound.micState();
  const text = JSON.stringify(mic);
  if (text !== sent) { sent = text; parentPort.postMessage({ mic }); }
}
function watch(on) {
  clearInterval(timer);
  timer = null;
  if (!on) return;
  const step = () => {
    try { look(); } catch (e) { watch(false); parentPort.postMessage({ error: String((e && e.stack) || e) }); }
  };
  timer = setInterval(step, LOOK_MS);
  step();
}

parentPort.on('message', (m) => {
  if (m === 'stop') { watch(false); parentPort.close(); return; }
  if ('watch' in m) { watch(m.watch); return; }
  let result = null;
  try {
    result = sound[m.cmd](...m.args);
    if (/Mic/.test(m.cmd)) look(); // the bar follows at once
  } catch (e) { parentPort.postMessage({ error: m.cmd + ': ' + String((e && e.stack) || e) }); }
  parentPort.postMessage({ id: m.id, result });
});
