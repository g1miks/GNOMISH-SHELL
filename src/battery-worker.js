// Asks the receivers of the wireless mouse and headset for the charge, not on the main thread (see threads.js): an answer
// takes up to half a second to come (or never does), and the shell's main thread must not wait for it.
const { parentPort, workerData } = require('./guest');
const hid = require('./charge/hid');
const bluetooth = require('./charge/bluetooth');
const { makeWatch } = require('./charge/watch');

const watch = makeWatch({
  devices: hid.devices, open: hid.open, sleep: hid.sleep, now: Date.now, bluetooth: () => bluetooth.list(),
}, workerData && workerData.saved, (...a) => parentPort.postMessage({ error: a.join(' ') }));

const AGAIN_MS = 5 * 60000; // after a failure of the calls themselves
let sent = '';
let lastError = '';
let timer = null;
function check() {
  let next;
  try {
    const now = watch.check();
    next = now.next;
    const text = JSON.stringify(now.state);
    if (text !== sent) { sent = text; parentPort.postMessage(now.state); }
  } catch (e) {
    next = AGAIN_MS;
    const text = String((e && e.stack) || e);
    if (text !== lastError) { lastError = text; parentPort.postMessage({ error: text }); }
  }
  timer = setTimeout(check, next);
}
parentPort.on('message', (m) => {
  if (m !== 'stop') return;
  clearTimeout(timer);
  parentPort.close();
});
check();
