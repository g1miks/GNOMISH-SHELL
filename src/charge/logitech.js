// Logitech mice, behind a receiver (Lightspeed, Bolt, Unifying, Nano) or on their cable, through HID++. One receiver
// can have up to six devices ("slots"): each is asked what it is, and only mice are asked for their charge.
//
// HID++ 2.0: 11 <slot> <feature> <function + our mark> <data...>. Features have numbers (1004: the charge), but
// each device keeps them at places of its own, which feature 0 tells. Older mice have "registers" instead.
// After Solaar, the Linux driver hid-logitech-hidpp and Battery Hub.
const LOGITECH = 0x046d;
const LONG = 0x11, SHORT = 0x10;
const MARK = 0x0b;          // tells our answers from those to Logitech's own program
const ANSWER_MS = 400;
const CABLE = 0xff;         // the "slot" of a device that is not behind a receiver
const SLOTS = [1, 2, 3, 4, 5, 6];
const LOOK_AGAIN_MS = 5 * 60 * 1000; // for devices that have been paired since

const NAME_AND_TYPE = 0x0005;
const MOUSE_TYPES = [3, 5]; // mouse, trackball
const CELL = [[4190, 100], [4060, 90], [3980, 80], [3920, 70], [3870, 60], [3830, 50], [3790, 40], [3760, 30], [3730, 20], [3690, 10], [3500, 0]];
const { ofVoltage } = require('./models');

const CHARGES = [
  // <percent> <level: 8 full, 4 good, 2 low, 1 critical> <1, 2 charging, 3 full>; some mice tell only the level.
  { feature: 0x1004, fn: 1, parse: (d) => ({ level: d[2] === 3 ? 100 : d[0] || (d[1] & 8 ? 100 : d[1] & 4 ? 50 : d[1] & 2 ? 20 : d[1] & 1 ? 5 : 0), charging: d[2] >= 1 && d[2] <= 3 }) },
  // <percent> <next> <1, 2, 4 charging, 3 full>; 0 % while it charges.
  { feature: 0x1000, fn: 0, parse: (d) => ({ level: d[2] === 3 ? 100 : d[0], charging: d[2] >= 1 && d[2] <= 4 }) },
  // <millivolts> <flags: 80 on power, the low bits 0 charging, 1 full>
  { feature: 0x1001, fn: 0, parse(d) {
    const charging = (d[2] & 0x80) !== 0 && (d[2] & 7) < 2;
    return { level: charging && (d[2] & 7) === 1 ? 100 : ofVoltage((d[0] << 8) | d[1], CELL), charging };
  } },
];
// Registers of the older ones. 0D: <percent> <> <30 in use, 50 charging, 90 full>; 07: <7, 5, 3, 1> <21 charging, 22 full>
const REGISTERS = [
  { register: 0x0d, parse: (d) => ({ level: (d[2] & 0xf0) === 0x90 ? 100 : d[0], charging: (d[2] & 0xf0) === 0x50 }) },
  { register: 0x07, parse: (d) => ({ level: d[1] === 0x22 ? 100 : { 7: 90, 5: 50, 3: 20, 1: 5 }[d[0]] || 0, charging: d[1] === 0x21 }) },
];

const on = (device, page, usage) => device.channels.find((c) => c.page === page && c.usage === usage);
const longChannel = (d) => on(d, 0xff00, 2) || on(d, 0xff43, 0x202) || on(d, 0xff43, 0x302);
const shortChannel = (d) => on(d, 0xff00, 1) || on(d, 0xff43, 0x201) || on(d, 0xff43, 0x301);
const isReceiver = (d) => (d.pid >= 0xc500 && d.pid <= 0xc5ff) || /receiver/i.test(d.product);
// "Wireless Mouse MX Master 3", "G305 Lightspeed Wireless Gaming Mouse" -> "Logitech MX Master 3", "Logitech G305"
const nameOf = (own) => ('Logitech ' + own.replace(/\b(logitech|logi|wireless|gaming|lightspeed|mouse)\b/gi, ' ')).replace(/\s+/g, ' ').trim();

const match = (device) => (device.vid === LOGITECH && longChannel(device) ? { many: true } : null);

const AWAY = 'away', SILENT = 'silent', REFUSED = 'refused', OLD = 'old';
// One question at a time; the receiver's own errors come on the channel for short reports.
function talk(device, io) {
  const long = io.open(longChannel(device));
  if (!long) return null;
  const c = shortChannel(device);
  const short = c ? io.open(c) : null;
  const ask = (pipe, bytes, parse) => {
    if (!pipe || !pipe.write(bytes)) return null;
    return io.answer(short ? [long, short] : long, ANSWER_MS, parse) || SILENT;
  };
  return {
    call(slot, at, fn, data = []) { // -> the data, or one of the words above; null: could not be sent
      const what = (fn << 4) | MARK;
      return ask(long, [LONG, slot, at, what, ...data], (f) => {
        if (f[1] !== slot) return null;
        if ((f[2] === 0x8f || f[2] === 0xff) && f[3] === at && f[4] === what) {
          if (f[2] === 0xff) return REFUSED;
          return [4, 8, 9].includes(f[5]) ? AWAY : OLD; // not connected; any other: it does not speak 2.0
        }
        return f[2] === at && f[3] === what ? f.slice(4) : null;
      });
    },
    register(slot, command, register, sub = 0) { // 81: three bytes, 83: sixteen
      return ask(short, [SHORT, slot, command, register, sub, 0, 0], (f) => {
        if (f[1] !== slot) return null;
        if (f[2] === 0x8f && f[3] === command && f[4] === register) return [4, 8, 9].includes(f[5]) ? AWAY : REFUSED;
        return f[2] === command && f[3] === register && (command === 0x81 || f[4] === sub) ? f.slice(4) : null;
      });
    },
    close() { long.close(); if (short) short.close(); },
  };
}
const isData = (a) => Array.isArray(a);
const letters = (bytes) => String.fromCharCode(...bytes.filter((b) => b >= 32 && b < 127)).trim();

// What is in this slot -> { name, ask, parse } for a mouse; { other: true } for anything else, or nothing; or one of the words.
function look(t, slot, device) {
  const feature = (id) => { const a = t.call(slot, 0, 0, [id >> 8, id & 0xff]); return isData(a) ? a[0] : a; };
  const at = feature(NAME_AND_TYPE);
  if (slot === CABLE && at === OLD) return { other: true };
  if (at === OLD || (at === SILENT && slot !== CABLE)) return lookOld(t, slot, device) || at;
  if (typeof at !== 'number') return at;
  if (!at) return { other: true };
  const type = t.call(slot, at, 2);
  if (!isData(type)) return type;
  if (!MOUSE_TYPES.includes(type[0])) return { other: true };
  const length = t.call(slot, at, 0);
  const name = [];
  while (isData(length) && name.length < length[0]) {
    const part = t.call(slot, at, 1, [name.length]);
    if (!isData(part)) break;
    name.push(...part.slice(0, length[0] - name.length));
  }
  for (const c of CHARGES) {
    const place = feature(c.feature);
    if (place && typeof place !== 'number') return place;
    if (place) return { name: nameOf(letters(name)), parse: c.parse, ask: (now) => now.call(slot, place, c.fn) };
  }
  return { other: true }; // a mouse without a battery
}
// The receiver itself knows what is paired: register B5, 20 + slot: <..7> its kind (2: mouse); 40 + slot: its name.
const BOLT = 0xc548; // keeps its pairings elsewhere
function lookOld(t, slot, device) {
  const pairing = t.register(CABLE, 0x83, 0xb5, 0x20 + slot - 1);
  if (!isData(pairing)) return device.pid !== BOLT && (pairing === REFUSED || pairing === AWAY) ? { other: true } : null; // nothing is paired here
  if ((pairing[7] & 0x0f) !== 2) return { other: true };
  for (const r of REGISTERS) {
    const a = t.register(slot, 0x81, r.register);
    if (a === AWAY || a === SILENT) return a;
    if (!isData(a)) continue;
    const own = t.register(CABLE, 0x83, 0xb5, 0x40 + slot - 1);
    const name = isData(own) ? letters(own.slice(2, 2 + own[1])) : '';
    return { name: nameOf(name || 'Mouse'), parse: r.parse, ask: (now) => now.register(slot, 0x81, r.register) };
  }
  return null;
}

// -> null: could not be opened; a list, one entry per slot worth telling about: { sub, kind, name, level, charging };
// { sub, off } for one that does not answer now.
function read(device, found, io, memo) {
  const t = talk(device, io);
  if (!t) return null;
  try {
    const now = io.now();
    if (!memo.slots || now - memo.lookedAt > LOOK_AGAIN_MS) {
      memo.lookedAt = now;
      const before = memo.slots || new Map();
      memo.slots = new Map((isReceiver(device) ? SLOTS : [CABLE]).map((s) => [s, before.get(s) && !before.get(s).other ? before.get(s) : null]));
    }
    const out = [];
    const haveMouse = [...memo.slots.values()].some((d) => d && !d.other);
    for (const [slot, known] of memo.slots) {
      let d = known;
      if (!d) {
        if (haveMouse && memo.lookedAt !== now) continue; // the rest only once in a while
        d = look(t, slot, device);
        if (d === null) return out.length ? out : null;
        if (typeof d === 'string') { out.push({ sub: slot, off: true }); continue; } // asked again next time
        memo.slots.set(slot, d);
      }
      if (d.other) continue;
      const a = d.ask(t);
      const r = { sub: slot, kind: 'mouse', name: d.name };
      if (a === AWAY) out.push({ ...r, off: true });
      else if (a === SILENT || a === null) out.push({ ...r, silent: true });
      else if (!isData(a)) memo.slots.set(slot, null); // another device is there now: look again
      else { const c = d.parse(a); out.push(c.level >= 1 && c.level <= 100 ? { ...r, ...c } : r); }
    }
    return out;
  } finally { t.close(); }
}

module.exports = { vendors: [LOGITECH], match, read, nameOf };
