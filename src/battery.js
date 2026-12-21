// Charge of the wireless mouse and headset, for the top bar. battery-worker.js does the asking.
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');

// GNOMISH_LOW_BATTERY: another limit, for tests.
const FIXED = Number(process.env.GNOMISH_LOW_BATTERY) || 0;
let low = FIXED || 15;       // set in Gnomish Center; 0: never said
const RECOVERED_BY = 10;     // charged this much above it: the next time it runs low is said again
function setLow(percent) { low = FIXED || percent; }

const RESTART_MS = 60000;    // the worker ended by itself
let worker = null;
let stopped = false;
let state = { mouse: null, headset: null };

// onState({ mouse, headset }): each null (not there, or nothing known yet) or { id, name, level, charging, off }.
// "off" is asleep or switched off: the level is then the last one known.
// file: where the last known charges are kept, so that a mouse asleep while the shell starts has one to show.
// onLow(key, device): its charge has fallen to the limit; once, also across restarts, until it has been charged.
function start(onState, log, file, onLow) {
  if (worker) return;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* none yet */ }
  stopped = false;
  worker = new Worker(path.join(__dirname, 'battery-worker.js'), { workerData: { saved } });
  worker.on('message', (m) => {
    if (m.error) { log('battery worker:', m.error); return; }
    state = m;
    const news = update(saved, m);
    if (file && news.changed) save(file, saved, log);
    onState(m);
    if (onLow) for (const [key, d] of news.devices) onLow(key, d);
  });
  worker.on('error', (e) => log('battery worker failed:', (e && e.stack) || String(e)));
  worker.on('exit', () => {
    worker = null;
    if (!stopped) setTimeout(() => { if (!stopped) start(onState, log, file, onLow); }, RESTART_MS).unref();
  });
}
// Takes what is known now into `saved` -> { changed, devices: those that have just run low }.
// A device that is not there keeps its entry; one asleep tells nothing new (its level is an old one).
function update(saved, now) {
  const out = { changed: false, devices: [] };
  for (const [key, d] of Object.entries(now)) {
    if (!d) continue;
    const was = saved[key] && saved[key].name === d.name ? saved[key] : {};
    let warned = !!was.warned;
    if (d.charging || d.level >= low + RECOVERED_BY) warned = false;
    else if (!d.off && !warned && d.level >= 1 && d.level <= low) { warned = true; out.devices.push([key, d]); }
    if (was.level === d.level && !!was.warned === warned) continue;
    saved[key] = { ...(d.id && { id: d.id }), name: d.name, level: d.level, ...(warned && { warned }) };
    out.changed = true;
  }
  return out;
}
// Only when something changed: a few small writes a day.
function save(file, saved, log) {
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify(saved));
    fs.renameSync(file + '.tmp', file);
  } catch (e) { log('cannot save charges:', e.message); }
}
function stop() { stopped = true; if (worker) worker.postMessage('stop'); }
const get = () => state;

module.exports = { start, stop, get, setLow, update };
