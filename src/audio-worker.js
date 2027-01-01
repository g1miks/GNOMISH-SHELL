// Microphone, per-program volume and what the bar's speaker icon shows, not on the main thread (see sound-sessions.js, threads.js).
//   in:  { id, cmd, args } | { watch: bool } | { look: true } | 'stop'
//   out: { id, result } | { mic } | { vol } | { error }
const { parentPort } = require('./guest');
const sound = require('./sound-sessions');
const volume = require('./volume');

const LOOK_MS = 1500;  // how often to see who uses the microphone, and whether the sound is on (some ms each time)
const AGAIN_MS = 30000; // after a failure: Windows' sound service may be restarting
let timer = null;
let sent = '';
let sentVol = '';
let lastError = '';

function look() {
  const mic = sound.micState();
  const text = JSON.stringify(mic);
  if (text !== sent) { sent = text; parentPort.postMessage({ mic }); }
  // The icon tells apart no device, silent and on; the level itself would be a message for every step.
  const v = volume.getVolume();
  const vol = v && { on: !v.muted && v.level > 0 };
  if (JSON.stringify(vol) !== sentVol) { sentVol = JSON.stringify(vol); parentPort.postMessage({ vol }); }
}
function watch(on) {
  clearTimeout(timer);
  timer = null;
  if (!on) return;
  let next = LOOK_MS;
  try { look(); } catch (e) {
    next = AGAIN_MS;
    const text = String((e && e.stack) || e);
    if (text !== lastError) { lastError = text; parentPort.postMessage({ error: text }); }
  }
  timer = setTimeout(watch, next, true);
}

parentPort.on('message', (m) => {
  if (m === 'stop') { watch(false); parentPort.close(); return; }
  if ('watch' in m) { watch(m.watch); return; }
  if (m.look) { if (timer) watch(true); return; }
  let result = null;
  try {
    result = sound[m.cmd](...m.args);
    if (/Mic/.test(m.cmd)) look(); // the bar follows at once
  } catch (e) { parentPort.postMessage({ error: m.cmd + ': ' + String((e && e.stack) || e) }); }
  parentPort.postMessage({ id: m.id, result });
});
