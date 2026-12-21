// Wi-Fi on a thread of its own (see wlan.js): in { id, cmd, args } | 'stop', out { id, result } | { error }.
const { parentPort } = require('worker_threads');
const wlan = require('./wlan');

const SCAN_MS = 12000;
const LOOK_MS = 300;
let scannedAt = 0;
let joining = null; // the id of the network being joined
let queue = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// What the page may know; passwords and profiles stay here.
const forPage = (n) => ({ id: n.id, name: n.name, signal: n.signal, secured: n.secured, kind: n.kind, connected: n.connected, saved: !!n.profile });
// list: the networks are asked for as well. Windows may put its question about location then.
//   -> null: no adapter; { on, state, name, networks, denied, joining }
function state({ list = false, scan = false } = {}) {
  const i = wlan.adapter();
  if (!i) return null;
  const on = wlan.radioOn(wlan.radio(i));
  const s = { on, state: joining ? 'joining' : i.state, name: '', networks: null, denied: false, joining };
  if (!on || !list) return s;
  if (scan && Date.now() - scannedAt > SCAN_MS) { scannedAt = Date.now(); wlan.scan(i); }
  try {
    const all = wlan.networks(i);
    s.name = (all.find((n) => n.connected) || { name: '' }).name;
    s.networks = all.map(forPage);
  } catch (e) {
    if (e.code !== wlan.ACCESS_DENIED) throw e;
    s.denied = true;
  }
  return s;
}

// -> { ok } or { ok: false, password: whether another one may help }
async function join(id, password) {
  const i = wlan.adapter();
  const all = i ? wlan.networks(i) : [];
  const net = all.find((n) => n.id === id);
  if (!net) return { ok: false };
  const before = all.find((n) => n.connected && n.id !== id);
  const given = net.kind === 'password' && typeof password === 'string' && password !== '';
  if (given && !wlan.goodPassword(password)) return { ok: false, password: true };
  if (net.kind === 'settings' && !net.profile) return { ok: false };
  if (net.kind === 'password' && !given && !net.profile) return { ok: false, password: true };
  const old = given && net.profile ? wlan.readProfile(i, net.profile) : null;
  const name = net.profile || net.name;
  const fresh = given || !net.profile;
  let ok = false;
  joining = id;
  try {
    if (fresh) wlan.writeProfile(i, wlan.profileXml({ ...net, name }, password), old ? old.flags & 2 : 0);
    wlan.join(i, name);
    const look = wlan.follow(id, Date.now());
    for (let r = null; r === null;) {
      await sleep(LOOK_MS);
      const now = wlan.adapter();
      const on = now && now.state === 'connected' ? wlan.networks(now).find((n) => n.connected) : null;
      r = now ? look(now.state === 'connected' && !on ? 'idle' : now.state, on && on.id, Date.now()) : false;
      ok = r === true;
    }
  } finally {
    joining = null;
    if (!ok && fresh) { // a password that does not fit is not kept
      try { if (old) wlan.writeProfile(i, old.xml, old.flags & 2); else wlan.forget(i, name); } catch { /* nothing was written */ }
    }
    if (!ok && before && before.profile) { // back to where it was
      try { const now = wlan.adapter(); if (now && now.state !== 'connected') wlan.join(now, before.profile); } catch { /* Windows does it itself */ }
    }
  }
  return ok ? { ok } : { ok, password: net.kind === 'password' };
}

const COMMANDS = {
  state,
  join,
  leave() { const i = wlan.adapter(); if (i) wlan.leave(i); return true; },
  forget(id) {
    const i = wlan.adapter();
    const n = i && wlan.networks(i).find((x) => x.id === id);
    if (n && n.profile) wlan.forget(i, n.profile);
    return true;
  },
  async radio(on) {
    const i = wlan.adapter();
    if (!i || !wlan.setRadio(i, on)) return false;
    scannedAt = 0;
    for (let k = 0; k < 10; k++) { if (wlan.radioOn(wlan.radio(i)) === on) return true; await sleep(200); }
    return false;
  },
};
async function run({ id, cmd, args }) {
  let result = null;
  try { result = await COMMANDS[cmd](...args); if (result === null) result = { gone: true }; }
  catch (e) { parentPort.postMessage({ error: cmd + ': ' + ((e && e.message) || e) }); }
  parentPort.postMessage({ id, result });
}
parentPort.on('message', (m) => {
  if (m === 'stop') { queue.then(() => { wlan.close(); parentPort.close(); }); return; }
  if (m.cmd === 'state') run(m); // also while a network is being joined
  else queue = queue.then(() => run(m));
});
