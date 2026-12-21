// Which wireless mouse and headset are there, when to ask them, and which one of each the bar shows.
// Windows itself comes from outside (hid.js, bluetooth.js), so that the tests can put another one in its place.
const models = require('./models');
const { tr } = require('../i18n');
const DRIVERS = [models, require('./compx'), require('./razer'), require('./listen'), require('./logitech')];
const VENDORS = new Set(DRIVERS.flatMap((d) => d.vendors));

const CHECK_MS = 20000;        // is the device there and awake
const FIRST_CHECK_MS = 5000;   // ...while one that is plugged in has not told its charge yet, or its receiver was missed
const CHARGE_MS = 60000;       // the charge itself, of a device that is awake
const FIRST_TRIES = 6;         // a device that has not said anything after so many is asked less often
const NOTHING_MS = 5 * 60000;  // a receiver with neither a mouse nor a headset of ours behind it
const GONE_AFTER = 4;          // checks in a row
const SILENT_AFTER = 3;

// Every mouse and headset found, and what is known of it. A mouse left alone for some ten seconds falls asleep and
// cannot be asked any more. Its last charge stays in the bar meanwhile, and also across a restart of the shell
// (saved: what was known when it last ran). Only a receiver that stays away for several checks takes the device out
// of the bar: one missed look (Windows waking the USB port, the maker's own program holding the receiver) says nothing.
const UNNAMED = { mouse: 'unnamedMouse', headset: 'unnamedHeadset' }; // texts.js
function makeUnits(saved = {}) {
  const units = new Map();
  const shownNow = { mouse: null, headset: null };
  const ok = (s) => s && Number.isInteger(s.level) && s.level >= 0 && s.level <= 100;

  function unit(id, kind, name) {
    let u = units.get(id);
    if (!u) {
      if (!kind) { // only known to be there: perhaps the one shown before the restart
        kind = Object.keys(UNNAMED).find((k) => ok(saved[k]) && saved[k].id === id);
        if (!kind) return null;
        name = saved[kind].name;
      }
      u = { id, kind, name: name || tr(UNNAMED[kind]), level: null, charging: false, off: true, misses: 0, silent: 0, heardAt: 0 };
      const s = saved[kind];
      if (ok(s) && (s.id === id || s.name === u.name)) u.level = s.level;
      units.set(id, u);
    } else if (name) u.name = name;
    return u;
  }
  return {
    get: (id) => units.get(id),
    // r: null (could not be asked just now), { silent }, { off }, {} (awake), { level, charging }
    report(id, kind, name, r, now) {
      const u = unit(id, kind, name);
      if (!u) return;
      u.misses = 0;
      if (!r) return;
      if (r.silent) { // once or twice means little; after that it is asleep or switched off
        if (++u.silent >= SILENT_AFTER) { u.off = true; u.charging = false; }
        return;
      }
      u.silent = 0;
      u.off = !!r.off;
      if (u.off) u.charging = false;
      if (r.level === undefined) return;
      u.level = r.level;
      u.charging = !!r.charging;
      u.heardAt = now;
    },
    missed(isOne) { for (const u of units.values()) if (isOne(u.id) && u.misses < GONE_AFTER) u.misses++; },
    waiting: () => [...units.values()].some((u) => u.misses > 0 && u.misses < GONE_AFTER),
    // One of each: an awake one before one asleep; of two alike the one shown already, else the one heard last.
    shown() {
      const out = {};
      for (const kind of Object.keys(shownNow)) {
        const rank = (u) => (u.off ? 2 : u.misses ? 1 : 0);
        const best = [...units.values()].filter((u) => u.kind === kind && u.level !== null && u.misses < GONE_AFTER)
          .sort((a, b) => rank(a) - rank(b) || (b.id === shownNow[kind]) - (a.id === shownNow[kind]) || b.heardAt - a.heardAt)[0];
        shownNow[kind] = best ? best.id : null;
        out[kind] = best ? { id: best.id, name: best.name, level: best.level, charging: best.charging, off: best.off } : null;
      }
      return out;
    },
  };
}

// windows: { devices(vendors), open(channel), bluetooth(), sleep(ms), now() }
function makeWatch(windows, saved, log = () => {}) {
  const units = makeUnits(saved);
  const sources = new Map(); // id -> a receiver or a cable: { device, driver, found, memo, nextAt, ... }
  const io = {
    open: windows.open, sleep: windows.sleep, now: windows.now,
    // Waits for the report that parse accepts, on one channel or on whichever of two it comes -> what parse gave, or null.
    answer(pipes, ms, parse) {
      const list = [].concat(pipes);
      const until = windows.now() + ms;
      for (let left = ms, i = 0; left > 0; left = until - windows.now(), i++) {
        const f = list[i % list.length].read(list.length > 1 ? Math.min(left, 20) : left);
        if (!f && list.length === 1) break;
        const a = f && parse(f);
        if (a) return a;
      }
      return null;
    },
  };

  const idOf = (source, sub) => source.id + (sub === undefined ? '' : '/' + sub);
  const isOf = (source) => (id) => id === source.id || id.startsWith(source.id + '/');
  function sync() {
    const there = new Map(windows.devices(VENDORS).map((d) => [d.id, d]));
    for (const s of sources.values()) {
      if (there.has(s.id)) continue;
      units.missed(isOf(s));
      if (s.driver && s.driver.forget) s.driver.forget(s.memo);
      s.away = true;
      s.memo = {};
    }
    for (const [id, device] of there) {
      let s = sources.get(id);
      // Windows may list the parts of a device one after another: looked at again when there are more.
      if (!s || s.away || s.device.channels.length !== device.channels.length) {
        if (s && s.driver && s.driver.forget) s.driver.forget(s.memo);
        const driver = DRIVERS.find((d) => d.match(device)) || null;
        s = { id, device, driver, found: driver && driver.match(device), memo: {}, nextAt: 0, chargeAt: 0, tries: 0, heard: false };
        sources.set(id, s);
      }
      s.device = device;
    }
  }

  function ask(s, now) {
    const chargeDue = now >= s.chargeAt;
    let r;
    try { r = s.driver.read(s.device, s.found, io, s.memo, chargeDue); } catch (e) {
      log('battery:', s.id, (e && e.stack) || String(e));
      s.driver = null; // something is wrong with the code for it: no point in repeating that
      return;
    }
    const all = s.found.many ? r || [] : [{ kind: s.found.kind, name: s.found.name, r }];
    for (const one of all) units.report(idOf(s, one.sub), one.kind, one.name, s.found.many ? one : one.r, now);
    if (s.found.many && !r) units.report(s.id, undefined, undefined, null, now);

    const results = s.found.many ? all : [r || { silent: true }];
    const awake = results.some((x) => !x.off && !x.silent);
    if (results.some((x) => x.level !== undefined)) { s.heard = true; s.chargeAt = now + CHARGE_MS; }
    if (!awake) s.chargeAt = 0; // to be asked for its charge at once when it is back
    s.tries = s.heard ? 0 : s.tries + 1;
    if (s.found.many && r && !r.length) s.nextAt = now + NOTHING_MS;
    else if (!s.heard) s.nextAt = now + (s.tries < FIRST_TRIES ? FIRST_CHECK_MS : s.found.looksEvery ? CHECK_MS : CHARGE_MS);
    else if (!r || results.every((x) => x.silent)) s.nextAt = now + FIRST_CHECK_MS * (s.quiet = Math.min(4, (s.quiet || 0) + 1));
    else s.nextAt = now + (awake && !s.found.looksEvery ? CHARGE_MS : CHECK_MS);
    if (awake) s.quiet = 0;
  }

  let bluetoothSeen = new Set();
  function bluetooth(now) {
    const seen = new Set();
    for (const d of windows.bluetooth()) {
      seen.add(d.id);
      if (!units.get(d.id) && d.off) units.report(d.id, undefined, undefined, { off: true }, now); // paired, but not here: only if it was shown before
      else units.report(d.id, d.kind, d.name, d.off ? { off: true } : d, now);
    }
    for (const id of bluetoothSeen) if (!seen.has(id)) { units.missed((x) => x === id); seen.add(id); }
    bluetoothSeen = seen;
  }

  return {
    // Asks whatever is due -> { state: { mouse, headset }, next: ms until the next look }
    check() {
      sync();
      for (const s of sources.values()) if (s.driver && !s.away && windows.now() >= s.nextAt) ask(s, windows.now());
      bluetooth(windows.now());
      const now = windows.now();
      const soonest = Math.min(CHECK_MS, ...[...sources.values()].filter((s) => s.driver && !s.away).map((s) => s.nextAt - now));
      return { state: units.shown(), next: Math.max(1000, units.waiting() ? Math.min(soonest, FIRST_CHECK_MS) : soonest) };
    },
  };
}

module.exports = { makeWatch, makeUnits, VENDORS, DRIVERS };
