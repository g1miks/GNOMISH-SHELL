// Microphone, per-program volume and what the bar's speaker icon shows, not on the main thread (see sound-sessions.js, threads.js).
//   in:  { id, cmd, args } | { watch: bool } | { meter: bool } | { every: ms } | { look: true } | 'stop'
//   out: { id, result } | { mic } | { level } | { vol } | { error }
const { parentPort } = require('./guest');
const sound = require('./sound-sessions');
const volume = require('./volume');
const { levelOf, fall } = require('./mic-level');

const LOOK_MS = 1500;  // how often to see who uses the microphone, and whether the sound is on (some ms each time)
const AGAIN_MS = 30000; // after a failure: Windows' sound service may be restarting
const STEPS = 16;       // of the fill: about half a pixel each
let timer = null;
let meterTimer = null;
let metering = false;
let every = 66;         // how often the level of a microphone in use is read, in ms (see audio.js)
let level = 0;
let sentLevel = null;
let sent = '';
let sentVol = '';
let lastError = '';
// The level goes to the bar only when it has moved by a visible step: silence costs no messages.
function measure() {
  clearTimeout(meterTimer);
  meterTimer = null;
  const peak = sound.micPeak();
  if (peak === null) {
    if (sentLevel !== null) parentPort.postMessage({ level: null });
    level = 0;
    sentLevel = null;
    return;
  }
  level = fall(level, levelOf(peak), every);
  const step = Math.round(level * STEPS) / STEPS;
  if (step !== sentLevel) { sentLevel = step; parentPort.postMessage({ level: step }); }
  meterTimer = setTimeout(measure, every);
}
function look() {
  const mic = sound.micState();
  const text = JSON.stringify(mic);
  if (text !== sent) { sent = text; parentPort.postMessage({ mic }); }
  if (meterTimer) sentLevel = -1; // told again now and then: a bar may have come since (another monitor)
  else measure();
  // The icon tells apart no device, silent and on; the level itself would be a message for every step.
  const v = volume.getVolume();
  const vol = v && { on: !v.muted && v.level > 0 };
  if (JSON.stringify(vol) !== sentVol) { sentVol = JSON.stringify(vol); parentPort.postMessage({ vol }); }
}
function watch(on) {
  clearTimeout(timer);
  timer = null;
  if (!on) { sound.setMetering(false); measure(); return; }
  sound.setMetering(metering);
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
  if ('meter' in m) { metering = m.meter; if (timer) watch(true); return; }
  if ('every' in m) { every = m.every; return; }
  if (m.look) { if (timer) watch(true); return; }
  let result = null;
  try {
    result = sound[m.cmd](...m.args);
    if (/Mic/.test(m.cmd)) look(); // the bar follows at once
  } catch (e) { parentPort.postMessage({ error: m.cmd + ': ' + String((e && e.stack) || e) }); }
  parentPort.postMessage({ id: m.id, result });
});
