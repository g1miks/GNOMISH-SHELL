// Mice and headsets whose receiver answers a simple question about the charge: SteelSeries, HyperX, Corsair,
// ASUS ROG, Logitech and Razer headsets, JBL, Sony INZONE, Glorious, LAMZU, MCHOSE and others.
//
// The makers do not publish these; what is sent and where the answer stands was found out by the projects named
// in THIRD-PARTY.md, above all Battery Hub (MIT). Only questions are here, nothing that changes a device.
//
// on:    which of the device's channels to talk to ({ page, usage, mi, path }, the first that answers); none
//        given: all the maker's own channels.
// steps: asked one after another. send: the report, its id first (0: it has none); it is made as long as the
//        channel wants. parse(frame, ctx) -> null: not the answer (receivers send other things too), OFF, or what
//        is known now: { level, charging } in parts. What begins with _ is for the next steps.
//        feature: sent as a feature report and read back as report `id` up to `tries` times, `wait` ms apart.
//        answerOn: the answer comes as an ordinary report, on this other channel.
// has:   channels the device must have besides. product: what its own name must look like.
// other: steps to try if the first ones were refused or not answered.
// wired: the mouse or headset itself, on its cable.
const OFF = { off: true };
const isLevel = (n) => n >= 1 && n <= 100;
const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
const scale = (v, min, max) => clamp(((v - min) * 100) / (max - min));
const pad = (bytes, size) => bytes.concat(new Array(Math.max(0, size - bytes.length)).fill(0));
const starts = (f, ...bytes) => bytes.every((b, i) => f[i] === b);
const u16le = (f, i) => f[i] | (f[i + 1] << 8);
const u16be = (f, i) => (f[i] << 8) | f[i + 1];
const low = (bytes) => bytes.reduce((a, b) => a + b, 0) & 0xff;
const xor = (bytes) => bytes.reduce((x, b) => x ^ b, 0);

// Some tell only the voltage of the battery: the level is taken from a curve of [millivolts, percent].
function ofVoltage(mv, points) {
  if (mv >= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [v, p] = points[i], [v1, p1] = points[i - 1];
    if (mv >= v) return Math.round(p + ((mv - v) * (p1 - p)) / (v1 - v));
  }
  return 0;
}
const curve = (mv, pct) => mv.map((v, i) => [v, pct[i]]);
const every5 = (mv) => mv.map((v, i) => [v, 100 - i * 5]);
const LI_ION = curve([4150, 4000, 3900, 3800, 3700, 3600, 3500, 3320], [100, 85, 70, 55, 35, 20, 8, 0]);
const realVoltage = (mv) => mv >= 2500 && mv <= 4500;

const MODELS = [];
// pids: a list, or { id: name } where they are models of their own; null: all of this maker that fit.
function add(kind, vid, pids, name, on, steps, more = {}) {
  const names = pids && !Array.isArray(pids) ? pids : null;
  MODELS.push({ kind, vid, pids: names ? Object.keys(names).map(Number) : pids, names, name, on: on && [].concat(on), steps: [].concat(steps), ...more });
}
const mouse = (...a) => add('mouse', ...a);
const headset = (...a) => add('headset', ...a);
const wired = { wired: true };
const named = (list, i, maker) => Object.fromEntries(list.map((x) => [x[i], maker + x[2]]));

// ---- SteelSeries
const STEEL = 0x1038;
const ARCTIS = { page: 0xffc0, usage: 1, mi: 3 };
const arctis = (parse) => ({ send: [0, 0xb0], parse });
headset(STEEL, [0x12b3, 0x12b6, 0x12d5, 0x12d7], 'SteelSeries Arctis 1', { page: 0xff43, usage: 0x202, mi: 3 },
  { send: [6, 0x12], parse: (f) => (f[2] === 1 ? OFF : { level: clamp(f[3]) }) });
headset(STEEL, [0x1252, 0x1260, 0x1280, 0x12ad], 'SteelSeries Arctis 7', { page: 0xff43, usage: 0x202, mi: 5 },
  { send: [6, 0x18], parse: (f) => ({ level: clamp(f[2]) }) });
headset(STEEL, [0x220e, 0x2212, 0x2216, 0x2236], 'SteelSeries Arctis 7+', ARCTIS,
  arctis((f) => (f[1] === 1 ? OFF : { level: scale(f[2], 0, 4), charging: f[3] === 1 })));
headset(STEEL, [0x12c2, 0x12c4], 'SteelSeries Arctis 9', { mi: 0 },
  { send: [0, 0x20], parse: (f) => (f[4] === 0xff ? OFF : { level: scale(f[3], 0x64, 0x9a), charging: f[4] === 1 }) });
headset(STEEL, { 0x2269: 'SteelSeries Arctis Nova 3P', 0x226d: 'SteelSeries Arctis Nova 3P', 0x2232: 'SteelSeries Arctis Nova 5', 0x2253: 'SteelSeries Arctis Nova 5X', 0x2255: 'SteelSeries Arctis Nova 5X', 0x2264: 'SteelSeries Arctis Nova 5X' }, null, ARCTIS,
  arctis((f) => (f[1] === 2 ? OFF : { level: clamp(f[3]), charging: f[4] === 1 })));
const NOVA7_IN_QUARTERS = [0x2202, 0x2206, 0x220a, 0x223a, 0x227a, 0x22a4];
headset(STEEL, [0x2202, 0x2206, 0x223a, 0x2258, 0x227a, 0x227e, 0x229e, 0x22a1, 0x22a4, 0x22a5, 0x22a9, 0x22ad, 0x220a, 0x22a7, 0x2298], 'SteelSeries Arctis Nova 7', ARCTIS,
  arctis((f, ctx) => (f[3] === 0 ? OFF : { level: NOVA7_IN_QUARTERS.includes(ctx.pid) ? scale(f[2], 0, 4) : clamp(f[2]), charging: f[3] === 1 || f[3] === 2 })));
headset(STEEL, [0x12e0, 0x12e5, 0x225d], 'SteelSeries Arctis Nova Pro Wireless', { page: 0xffc0, mi: 4 },
  { send: [6, 0xb0], parse: (f) => (!starts(f, 6, 0xb0) || f[6] > 8 ? null : f[15] === 1 ? OFF : { level: scale(f[6], 0, 8), charging: f[15] === 2 }) });
headset(STEEL, [0x2290, 0x2244], 'SteelSeries Arctis Nova Elite', ARCTIS,
  { send: [1, 0xb0], parse: (f) => (!starts(f, 1, 0xb0) || f[6] > 100 ? null : f[15] === 1 || f[6] === 0 ? OFF : { level: f[6], charging: f[15] === 2 }) });
headset(STEEL, [0x230a], 'SteelSeries Arctis GameBuds', ARCTIS, arctis((f) => {
  if (f[0] !== 0xb0) return null;
  const out = [[f[3], f[5]], [f[4], f[6]]].filter(([state, level]) => state === 3 && isLevel(level)); // out of their case
  return out.length ? { level: Math.min(...out.map((b) => b[1])) } : OFF;
}));
const rival = (none) => ({ send: [0, 0xaa, 1], parse: (f) => (isLevel(f[0]) ? { level: f[0], charging: !!f[2] } : none) });
mouse(STEEL, [0x1830, 0x1872], 'SteelSeries Rival 3 Wireless', { mi: 3 }, rival(OFF));
mouse(STEEL, [0x1726], 'SteelSeries Rival 650 Wireless', { mi: 0 }, rival(OFF));
mouse(STEEL, [0x172b], 'SteelSeries Rival 650 Wireless', { mi: 0 }, rival(null), wired);
// In steps of 5 % from 1; the top bit: charging.
const aerox = (command) => ({
  send: [0, command],
  parse: (f) => { const level = ((f[1] & 0x7f) - 1) * 5; return level < 0 || level > 100 ? OFF : { level, charging: (f[1] & 0x80) !== 0 }; },
});
// [receiver, cable, model]
const AEROX = [[0x1838, 0x183a, 'Aerox 3 Wireless'], [0x1878, 0x187a, 'Aerox 3 Wireless'], [0x1852, 0x1854, 'Aerox 5 Wireless'], [0x185c, 0x185e, 'Aerox 5 Wireless'],
  [0x1860, 0x1862, 'Aerox 5 Wireless'], [0x1858, 0x185a, 'Aerox 9 Wireless'], [0x1874, 0x1876, 'Aerox 9 Wireless'], [0x1840, 0x1842, 'Prime Wireless'], [0x1848, 0x184a, 'Prime Mini Wireless']];
mouse(STEEL, named(AEROX, 0, 'SteelSeries '), null, { mi: 3 }, aerox(0xd2));
mouse(STEEL, named(AEROX, 1, 'SteelSeries '), null, { mi: 3 }, aerox(0x92), wired);
const aeroxGen2 = (command) => ({ send: [0, command], parse: (f) => (f[0] !== command || f[2] > 100 ? null : f[2] === 0 ? OFF : { level: f[2], charging: f[1] === 1 }) });
mouse(STEEL, [0x1890], 'SteelSeries Aerox 3 Wireless', { mi: 3 }, aeroxGen2(0xd2));
mouse(STEEL, [0x1892], 'SteelSeries Aerox 3 Wireless', { mi: 3 }, aeroxGen2(0x92), wired);
mouse(STEEL, [0x1880], 'SteelSeries Rival Pro', { mi: 2 }, { send: [0, 0x92], parse: (f) => (f[0] === 0x92 && isLevel(f[2]) ? { level: f[2] } : null) });

// ---- HyperX (Kingston, then HP)
const KINGSTON = 0x0951, HP = 0x03f0;
const CLOUD_CURVE = curve([3975, 3900, 3800, 3700, 3648, 0], [100, 80, 50, 25, 8, 0]);
const alpha = (command, parse) => ({ send: [0x21, 0xbb, command], parse: (f, ctx) => (starts(f, 0x21, 0xbb, command) ? parse(f, ctx) : null) });
headset(HP, [0x098d], 'HyperX Cloud Alpha Wireless', null, [
  alpha(3, (f) => (f[3] === 1 ? OFF : {})),
  alpha(0x0c, (f) => ({ charging: f[3] === 1 })),
  alpha(0x0b, (f, ctx) => (f[3] > 0 ? { level: clamp(f[3]) } : ctx.charging ? {} : OFF)),
]);
const flight = {
  send: [0x21, 0xff, 5],
  parse: (f) => { const mv = u16be(f, 3); return realVoltage(mv) ? { level: ofVoltage(mv, CLOUD_CURVE), charging: mv > 0x100b } : null; },
};
headset(KINGSTON, [0x16c4, 0x1723, 0x1749], 'HyperX Cloud Flight', null, flight);
headset(HP, [0x0e90], 'HyperX Cloud Flight', null, flight);
headset(KINGSTON, { 0x16ea: 'HyperX Cloud Flight S', 0x16eb: 'HyperX Cloud Flight S', 0x1718: 'HyperX Cloud II Wireless', 0x0b92: 'HyperX Cloud II Wireless' }, null, { page: 0xff13, usage: 1 }, {
  send: [6, 0, 2, 0, 0x9a, 0, 0, 0x68, 0x4a, 0x8e, 0x0a, 0, 0, 0, 0xbb, 2],
  parse: (f) => (f[0] === 0x0a || f[2] !== 0xbb || f[3] !== 2 ? null : isLevel(f[7]) ? { level: f[7] } : OFF),
});
const cloud3 = { send: [0x66, 0x89], parse: (f) => (!starts(f, 0x66, 0x89) ? null : f[4] > 100 ? OFF : { level: f[4] }) };
headset(HP, [0x05b7, 0x0c9d, 0x0fcc], 'HyperX Cloud III Wireless', { page: 0xff13, usage: 1 }, cloud3);
headset(HP, [0x0995, 0x0795, 0x069f], 'HyperX Cloud II Core Wireless', null, cloud3);
headset(HP, [0x06be, 0x02cc], 'HyperX Cloud III S Wireless', { page: 0x01c0, usage: 1 },
  { send: [0x0c, 2, 3, 1, 0, 6], parse: (f) => (f[0] !== 0x0c || f[5] !== 6 ? null : f[6] > 100 ? OFF : { level: f[6] }) });
const cloud2 = (command, parse) => ({ send: [6, 0xff, 0xbb, command], parse: (f) => (starts(f, 6, 0xff, 0xbb, command) ? parse(f) : null) });
headset(HP, { 0x0696: 'HyperX Cloud II Wireless', 0x018b: 'HyperX Cloud II Wireless', 0x0d93: 'HyperX Cloud Stinger 2 Wireless' }, null, { page: 0xff90, usage: 0x303 },
  [cloud2(2, (f) => ({ level: clamp(f[7]) })), cloud2(3, (f) => ({ charging: f[4] === 1 }))]);
headset(HP, [0x0ac1], 'HyperX Cloud Flight 2 Wireless', { page: 0xff90, usage: 0xff00 }, {
  send: [0x50, 2],
  parse: (f) => (starts(f, 0x51, 2) && isLevel(f[2]) ? { level: f[2], charging: f[3] === 1 } : starts(f, 0xfb, 0x13) && isLevel(f[3]) ? { level: f[3] } : null),
});
const alpha2 = [
  { send: [0x52, 1], parse: (f) => (!starts(f, 0x53, 1) ? null : f[2] ? {} : OFF) },
  { send: [0x50, 2], parse: (f) => (starts(f, 0x51, 2) && isLevel(f[2]) ? { level: f[2], charging: f[3] === 1 } : null) },
];
headset(HP, [0x08be], 'HyperX Cloud Alpha 2 Wireless', { page: 0xff13, usage: 0xff00 }, alpha2);
mouse(HP, [0x0f98, 0x0d97, 0x0ab5], 'HyperX Pulsefire Haste 2 Wireless', { page: 0xff00, usage: 1 }, alpha2);
mouse(KINGSTON, [0x16e1, 0x16e2], 'HyperX Pulsefire Dart', [{ page: 0xff00 }, { page: 0xff13 }],
  { send: [0, 0x51], parse: (f) => (f[0] === 0x51 && isLevel(f[4]) ? { level: f[4], charging: f[5] === 1 } : null) });

// "Avnera" receivers (HyperX, ASUS, Razer): asked with feature report FF, which then gives the answer.
const avnera = (send, parse, wait = 50, tries = 5) => ({ feature: true, send, id: 0xff, wait, tries, parse });
const core = avnera([0xff, 7, 0, 0xfd, 4, 0x0c, 0xf1, 2, 1, 4, 0xf0, 0x0c], (f) => {
  if (f[1] !== 0x12 || f[3] !== 0xfe) return null;
  const mv = u16le(f, 11);
  return realVoltage(mv) ? { level: ofVoltage(mv, CLOUD_CURVE), charging: f[9] === 5 } : mv === 0 ? OFF : null;
}, 20, 8);
headset(KINGSTON, { 0x173f: 'HyperX Cloud Core Wireless', 0x1740: 'HyperX Cloud Core Wireless', 0x170b: 'HyperX Cloud Stinger Core Wireless' }, null, { page: 0xff00, usage: 1 }, core);
headset(HP, [0x0a93, 0x0a8e], 'HyperX Cloud Stinger Core Wireless', { page: 0xff00, usage: 1 }, core);

// ---- Corsair. Asked for property 0F (the charge in tenths of a percent) of the receiver (8) or of what is
// behind it (9); on its cable a device is asked as 8. Error 5: there is nothing behind the receiver.
const CORSAIR = 0x1b1c;
const tenths = (v) => (v >= 1 && v <= 1000 ? { level: clamp(v / 10) } : null);
const bragi = (first, target, property, parse) => ({ // headsets
  send: [...first, 2, target, 2, property],
  parse(f) {
    if (f[0] !== 1 || f[2] !== 2) return null;
    if (f[3] === 5) return OFF;
    return f[1] === target - 8 && f[3] === 0 ? parse(u16le(f, 4)) : null;
  },
});
const slipstream = (target) => ({ // mice
  send: [0, target, 2, 0x0f],
  parse: (f) => (f[0] !== target - 8 || f[1] !== 2 ? null : f[2] === 5 ? OFF : f[2] === 0 ? tenths(u16le(f, 3)) : null),
});
const slipstream2 = (end) => ({
  send: [0, end, 1, 1, 2, 0x0f],
  parse: (f) => (f[0] !== end || f[2] !== 1 || f[3] !== 2 ? null : f[4] ? OFF : tenths(u16le(f, 5))),
});
const BRAGI = { page: 0xff42, usage: 1 };
headset(CORSAIR, { 0x2a08: 'Corsair Void Wireless v2', 0x0a97: 'Corsair HS80 MAX', 0x2a02: 'Corsair Virtuoso MAX', 0x2a03: 'Corsair Virtuoso MAX', 0x2a0f: 'Corsair Void Wireless v2', 0x2a0c: 'Corsair Void Wireless v2', 0x2a05: 'Corsair Void Wireless v2', 0x2a12: 'Corsair Void Wireless v2' }, null, BRAGI,
  [bragi([], 8, 0x13, () => ({})), bragi([], 8, 0x12, () => ({})), bragi([], 9, 0x12, () => ({})), bragi([], 9, 0x0f, tenths)]);
headset(CORSAIR, [0x2a09], 'Corsair Void Wireless v2', BRAGI, bragi([], 8, 0x0f, tenths), wired);
headset(CORSAIR, { 0x0a3e: 'Corsair Virtuoso SE', 0x0a3d: 'Corsair Virtuoso SE', 0x0a40: 'Corsair Virtuoso SE', 0x0a3f: 'Corsair Virtuoso SE', 0x0a64: 'Corsair Virtuoso XT', 0x0a6b: 'Corsair HS80 RGB Wireless' }, null, BRAGI, bragi([], 9, 0x0f, tenths));
headset(CORSAIR, { 0x0a69: 'Corsair HS80 RGB Wireless', 0x0a62: 'Corsair Virtuoso XT' }, null, BRAGI, bragi([], 8, 0x0f, tenths), wired);
headset(CORSAIR, [0x1b27, 0x0a14, 0x0a16, 0x0a17, 0x0a1d, 0x0a1a, 0x1b2a, 0x1b23, 0x1b29, 0x0a55, 0x0a51, 0x0a52, 0x0a38, 0x0a4f, 0x0a2b, 0x0a75, 0x0a56], 'Corsair', { page: 0xffc5, usage: 1, mi: 3 },
  { send: [0xc9, 0x64], parse: (f) => (f[0] !== 0x64 ? null : f[4] === 0 ? OFF : { level: clamp(f[2] & 0x7f), charging: f[4] === 4 || f[4] === 5 }) });
mouse(CORSAIR, [0x1bdc, 0x1b7f, 0x1ba6, 0x1b81, 0x1b66, 0x1b65, 0x2b00, 0x1b94], 'Corsair', { page: 0xff42 }, slipstream(9),
  { other: [bragi([0], 8, 0x12, () => ({})), bragi([0], 9, 0x0f, tenths)] });
mouse(CORSAIR, [0x1bb5, 0x1bd6, 0x1b80, 0x1b7e, 0x1b4c, 0x1b5e, 0x1bb8, 0x1bdb, 0x2b22, 0x1bf1, 0x2b08, 0x1bf2, 0x1bb2, 0x2b32, 0x2b2e, 0x1b98], 'Corsair', BRAGI, slipstream(8),
  { wired: true, other: [bragi([0], 8, 0x0f, tenths)] });
mouse(CORSAIR, [0x2b42], 'Corsair SABRE v3 PRO', BRAGI, slipstream2(1));
mouse(CORSAIR, { 0x2b43: 'Corsair SABRE v3 PRO', 0x2b1c: 'Corsair NIGHTSWORD v2' }, null, BRAGI, slipstream2(0), wired);

// ---- ASUS
const ASUS = 0x0b05;
const rog = (id, quarters) => ({
  send: [id, 0x12, 7],
  parse(f) {
    if (id && f[0] !== id) return null;
    const r = id ? f.slice(1) : f;
    if (starts(r, 0xff, 0xaa)) return OFF; // asleep, or nothing behind the receiver
    if (!starts(r, 0x12, 7)) return null;
    const level = quarters ? r[4] * 25 : r[4];
    const charging = r[9] !== 0;
    return level > 100 || (level === 0 && !charging) ? OFF : { level, charging };
  },
});
// [receiver, cable, model, interface, charge in quarters]
for (const [receiver, cable, name, mi, quarters] of [
  [0x1a1a, 0x1a18, 'ROG Chakram X', 0], [0x18e5, 0x18e3, 'ROG Chakram', 0, true], [0x197f, 0x197d, 'ROG Gladius III', 0], [0x1a72, 0x1a70, 'ROG Gladius III AimPoint', 0],
  [0x1b0c, 0x1b0a, 'ROG Gladius III AimPoint', 0], [0x1a94, 0x1a92, 'ROG Harpe Ace', 0], [null, 0x1b67, 'ROG Harpe Ace Extreme', 0], [null, 0x1b63, 'ROG Harpe Ace Mini', 0],
  [null, 0x1c69, 'ROG Harpe II Ace', 0], [null, 0x1b16, 'ROG Keris II Ace', 0], [null, 0x1c0c, 'ROG Keris II Origin', 0], [null, 0x1d4c, 'ROG Keris II Origin', 0],
  [0x1a68, 0x1a66, 'ROG Keris AimPoint', 0], [0x1a24, null, 'ASUS MD200', 2], [0x1cd3, 0x1cd5, 'ProArt MD301', 3], [0x1979, 0x1977, 'ROG Spatha X', 0], [0x19f4, null, 'TUF Gaming M4', 0],
  [0x1a8d, null, 'TX Gaming Mouse', 0], [0x1af5, 0x1af3, 'TX Gaming Mouse Mini', 0], [0x1c57, 0x1c56, 'TUF Gaming Mini', 0], [0x1949, null, 'ROG Strix Impact II', 0, true],
]) {
  const on = [{ page: 0xff01, mi }, { mi }];
  if (receiver) mouse(ASUS, [receiver], name, on, rog(0, quarters));
  if (cable) mouse(ASUS, [cable], name, on, rog(0, quarters), wired);
}
mouse(ASUS, [0x1ad0], 'ROG Harpe II Ace', { page: 0xff01 }, rog(3));
mouse(ASUS, [0x1ace], 'ASUS ROG', { path: /mi_02&col03/i }, rog(3)); // the OMNI receiver: one for a mouse and a keyboard
const strixGo = (cable) => avnera([0xff, 8, 0, 0xfd, 4, 0x12, 0xf1, 3, 0x52, 1], (f) => {
  if (f[1] === 0) return OFF;
  if (f[1] !== 0x1b) return null;
  const charging = f[9] === 0x0a, raw = u16le(f, 11);
  if (!realVoltage(raw)) return raw === 0 ? OFF : null;
  const mv = raw - (charging ? 160 : 0);
  return { level: mv >= 4100 ? 100 : mv >= 3800 ? 75 : mv >= 3700 ? 50 : mv >= 3500 ? 25 : 10, charging: charging || cable };
}, 35, 3);
headset(ASUS, [0x18d6], 'ROG Strix Go 2.4', null, strixGo(false));
headset(ASUS, [0x18d7], 'ROG Strix Go 2.4', null, strixGo(true), wired);
headset(ASUS, [0x1963], 'TUF Gaming H3 Wireless', null, avnera([0xff, 7, 0, 0xfd, 4, 0x0c, 0xf1, 2, 1], (f) => {
  if (f[1] !== 0x12 || f[3] !== 0xfe || f[9] === 0x0a) return null;
  const mv = u16le(f, 11);
  return realVoltage(mv) ? { level: Math.min(100, Math.ceil(ofVoltage(mv, LI_ION) / 25) * 25), charging: f[9] === 5 } : mv === 0 ? OFF : null;
}, 50, 4));
headset(ASUS, { 0x1afa: 'ROG Delta II', 0x1d41: 'ROG Delta II', 0x1b84: 'ROG Pelta', 0x1ad3: 'ROG Cetra SpeedNova' }, null, { page: 0xff00, usage: 1 }, [
  { send: [0xcc, 0x12, 7], parse(f) {
    if (starts(f, 0xcc, 0xff, 0xaa) || (starts(f, 0xcc, 0x12, 7) && f[5] === 0xff && f[6] === 0xaa)) return OFF;
    return starts(f, 0xcc, 0x12, 7) && f[6] <= 100 ? { level: f[6] } : null;
  } },
  { send: [0xcc, 0x12, 8], parse: (f) => (starts(f, 0xcc, 0x12, 8) ? { charging: f[5] === 1 } : null) },
]);
headset(ASUS, [0x1cac], 'ROG Cetra Open Wireless', { page: 0xff00, usage: 1 }, [
  { send: [0xcc, 0x12, 0x12], parse(f) {
    if (starts(f, 0xcc, 0xff, 0xaa)) return OFF;
    if (!starts(f, 0xcc, 0x12, 0x12)) return null;
    const buds = [f[5], f[6]].filter(isLevel);
    return buds.length ? { level: Math.min(...buds) } : OFF;
  } },
  { send: [0xcc, 0x12, 0x11], parse: (f) => (starts(f, 0xcc, 0x12, 0x11) ? { charging: (f[5] & 3) !== 0 } : null) },
]);

// ---- Logitech headsets (its mice: logitech.js)
const LOGI = 0x046d;
const LOGI_LONG = { page: 0xff43, usage: 0x202 };
const logiVoltage = (index, fn, points) => ({
  send: [0x11, 0xff, index, fn],
  parse(f) {
    if (f[0] !== 0x11) return null;
    if (f[2] === 0xff) return f[3] === index && f[4] === fn ? OFF : null;
    if (f[2] !== index || f[3] !== fn) return null;
    const mv = u16be(f, 4);
    return mv < points[points.length - 1][0] ? OFF : { level: ofVoltage(mv, points), charging: f[6] === 3 };
  },
});
const STEPS6 = [100, 50, 30, 20, 5, 0];
headset(LOGI, { 0x0a5b: 'Logitech G933', 0x0a5c: 'Logitech G633', 0x0a87: 'Logitech G935', 0x0a89: 'Logitech G635' }, null, LOGI_LONG,
  logiVoltage(8, 0x0a, curve([4100, 3950, 3850, 3750, 3650, 3500, 3450, 3300], [100, 80, 60, 40, 20, 10, 5, 0])));
for (const [pid, mv] of [
  [0x0afe, [3871, 3850, 3836, 3825, 3814, 3805, 3797, 3790, 3783, 3777, 3768, 3755, 3745, 3736, 3725, 3709, 3688, 3683, 3678, 3626, 3460]],
  [0x0ab5, [4175, 4127, 4086, 4054, 4001, 3968, 3944, 3914, 3875, 3840, 3818, 3800, 3783, 3771, 3759, 3744, 3725, 3695, 3675, 3630, 3341]],
  [0x0b1f, [4107, 4063, 4024, 3978, 3961, 3934, 3902, 3860, 3837, 3819, 3804, 3791, 3780, 3769, 3752, 3734, 3719, 3693, 3681, 3640, 3309]],
]) headset(LOGI, [pid], 'Logitech G733', LOGI_LONG, logiVoltage(8, 0x0a, every5(mv)));
headset(LOGI, [0x0a66], 'Logitech G533', { ...LOGI_LONG, mi: 3 }, logiVoltage(7, 1, curve([4200, 3850, 3790, 3750, 3680, 3330], STEPS6)));
headset(LOGI, [0x0ac4], 'Logitech G535', [LOGI_LONG, { page: 0x0c, usage: 1, mi: 3 }], logiVoltage(5, 0x0d, curve([4175, 3817, 3766, 3730, 3664, 3310], STEPS6)));
headset(LOGI, [0x0aa7, 0x0aaa, 0x0afb, 0x0afc], 'Logitech G PRO', LOGI_LONG, logiVoltage(6, 0x0d, curve([4150, 3830, 3780, 3740, 3670, 3320], STEPS6)));
headset(LOGI, [0x0aba], 'Logitech PRO X Wireless', LOGI_LONG,
  logiVoltage(6, 0x0d, every5([4102, 4046, 3993, 3950, 3916, 3877, 3838, 3809, 3789, 3772, 3759, 3747, 3736, 3722, 3707, 3687, 3661, 3644, 3549, 3427, 3293])));
const CENTURION = { page: 0xffa0, usage: 1, mi: 3 };
headset(LOGI, [0x0b21], 'Logitech G325', CENTURION, {
  send: [0x50, 0x23, 0x0b, 0, 3, 0x1a, 0, 3, 0, 7, 0x0a],
  parse: (f) => (starts(f, 0x50, 0x23, 0x0b) && f[5] === 0x10 && f[9] === 7 && isLevel(f[12]) ? { level: f[12], charging: f[13] === 2 } : null),
});
// First where the headset keeps its battery feature (0104), then that feature.
const inUseOrNot = (state) => state === 1 || state === 2;
headset(LOGI, [0x0b18], 'Logitech G522', CENTURION, [
  { send: [0x50, 0x23, 0x0a, 0, 3, 0x1a, 0, 5, 0, 0, 0x0a, 1, 4],
    parse: (f) => (starts(f, 0x50, 0x23) && f[4] === 3 && f[5] === 0x10 && f[9] === 0 && f[10] === 0x0a && f[11] ? { _at: f[11] } : null) },
  { send: (ctx) => [0x50, 0x23, 8, 0, 3, 0x1a, 0, 3, 0, ctx._at, 0x0a],
    parse: (f, ctx) => (starts(f, 0x50, 0x23) && f[4] === 3 && f[5] === 0x10 && f[9] === ctx._at && f[10] === 0x0a && isLevel(f[11]) ? { level: f[11], charging: inUseOrNot(f[13]) } : null) },
]);
const proX2 = (parse) => (f, ctx) => (f[0] !== 0x51 ? null : f[1] === 5 && f[4] === 0 && f[6] === 0 ? OFF : parse(f, ctx));
headset(LOGI, [0x0af7], 'Logitech G PRO X 2', CENTURION, [
  { send: [0x51, 0x0a, 0, 3, 0x1a, 0, 5, 0, 0, 0x0a, 1, 4],
    parse: proX2((f) => (f[3] === 3 && f[4] === 0x10 && f[8] === 0 && f[9] === 0x0a && f[10] ? { _at: f[10] } : null)) },
  { send: (ctx) => [0x51, 8, 0, 3, 0x1a, 0, 3, 0, ctx._at, 0x0a],
    parse: proX2((f, ctx) => (f[3] === 3 && f[4] === 0x10 && f[8] === ctx._at && f[9] === 0x0a && isLevel(f[10]) ? { level: f[10], charging: inUseOrNot(f[12]) } : null)) },
], { other: [{ send: [0x51, 8, 0, 3, 0x1a, 0, 3, 0, 4, 0x0a], parse: proX2((f) => (f[1] === 0x0b && f[8] === 4 && isLevel(f[10]) ? { level: f[10], charging: f[12] === 2 } : null)) }] });
headset(LOGI, [0x0b39], 'Logitech G321', { page: 0xff00, usage: 0x212, mi: 3 },
  { feature: true, answerOn: {}, send: [0x24, 0x2b, 0], parse: (f) => (starts(f, 0x27, 0x2b, 0, 0x0b) && isLevel(f[14]) ? { level: f[14] } : null) });
const G735_HEAD = [0xf2, 1, 5, 0x1e, 0xfa, 0x82, 0x40, 0xce, 0, 0, 0, 0x20, 0, 0, 0, 0];
const g735 = [
  { send: [...G735_HEAD, 0, 0x0b, 1, 4], parse: (f) => (starts(f, 0xf2, 0) && f[16] === 0 && f[17] === 0x0b && f[18] ? { _at: f[18] } : null) },
  { send: (ctx) => [...G735_HEAD, ctx._at, 0x0b],
    parse(f, ctx) {
      if (!starts(f, 0xf2, 0)) return null;
      if (f[16] === 0xff && f[17] === ctx._at) return OFF;
      if (f[16] !== ctx._at || f[17] !== 0x0b) return null;
      return isLevel(f[18]) ? { level: f[18], charging: inUseOrNot(f[20]) } : OFF;
    } },
];
headset(LOGI, [0x0ad8], 'Logitech G735', { page: 0xff03, usage: 1 }, g735);
headset(0x9886, [0x0062], 'ASTRO A30', { page: 0xff03, usage: 1 }, g735);
headset(0x9886, [0x002c], 'ASTRO A50', { page: 0xff32, usage: 0x74 }, [
  { send: [2, 0x54], parse: (f) => (starts(f, 2, 2) ? (f[3] & 2 ? {} : OFF) : null) },
  // An answer does not say to what: a late one to the first question would read as 2 or 3 %.
  { send: [2, 0x7c], parse: (f) => (starts(f, 2, 2) && (f[3] & 0x7f) > 3 ? { level: clamp(f[3] & 0x7f), charging: (f[3] & 0x80) !== 0 } : null) },
]);
headset(LOGI, [0x0b1c], 'ASTRO A50', { page: 0xff32 }, { send: [2, 0x0c, 3, 0, 6, 0x0c], parse: (f) => (starts(f, 2, 0x0c) && f[4] === 6 ? { level: clamp(f[6]), charging: f[8] !== 0 } : null) });

// ---- Razer headsets (its mice: razer.js)
const RAZER = 0x1532;
function razerAsk(command, domain) {
  const r = pad([2, 0, 0x60, 0, 0, 0, 4, 0, 0, domain, command], 64);
  r[62] = xor(r.slice(0, 62));
  return r;
}
const razerLevel = (domain) => ({
  send: razerAsk(0x21, domain),
  parse(f) {
    const ours = f[0] === 2 && (f[2] & 0xe0) === 0x60 && (f[9] === domain || f[9] === 0x80) && f[10] === 0x21 && (f[11] === 1 || f[11] === 2) && f[12] === 1;
    return !ours ? null : isLevel(f[13]) ? { level: f[13] } : OFF;
  },
});
const RAZER_AUDIO = { page: 0xff14, usage: 1 };
headset(RAZER, { 0x0576: 'Razer BlackShark V3', 0x0577: 'Razer BlackShark V3', 0x0579: 'Razer BlackShark V3', 0x057a: 'Razer BlackShark V3', 0x101e: 'Razer BlackShark V3', 0x0565: 'Razer BlackShark V2 HyperSpeed', 0x056c: 'Razer Kraken V4' }, null, RAZER_AUDIO, razerLevel(0x80));
headset(RAZER, { 0x056e: 'Razer BlackShark V2 HyperSpeed', 0x056b: 'Razer Kraken V4', 0x0567: 'Razer Kraken V4 Pro' }, null, RAZER_AUDIO, razerLevel(0), wired);
headset(RAZER, [0x0574], 'Razer Barracuda X Chroma', RAZER_AUDIO, [razerLevel(0x80),
  { send: razerAsk(0x2a, 0x80), parse: (f) => (f[0] === 2 && f[10] === 0x2a && f[12] === 1 && f[13] <= 1 ? { charging: f[13] === 1 } : null) }]);
headset(RAZER, { 0x0528: 'Razer BlackShark V2 Pro', 0x051c: 'Razer Nari', 0x051e: 'Razer Nari Essential', 0x0536: 'Razer Barracuda X' }, null, { page: 0xff00, usage: 1 },
  avnera([0xff, 0x0a, 0, 0xfd, 4, 0x12, 0xf1, 2, 5], (f, ctx) => {
    if (f[1] !== 0x0f || f[3] !== 0xfe) return null;
    const mv = u16be(f, 12);
    if (mv === 0) return OFF;
    if (f[11] === 6) return { level: 100, charging: false };
    return { level: ctx.pid === 0x051e && isLevel(f[14]) ? f[14] : ofVoltage(mv, LI_ION), charging: f[11] === 9 };
  }, 100));
function v3x(command, parse) {
  const send = pad([7, 0, 3, 0, 0, 0, 2, 7, command], 64);
  send[62] = xor(send.slice(3, 61));
  return { feature: true, send, id: 7, wait: 50, tries: 4,
    parse: (f) => (starts(f, 7, 2, 3) && f[7] === 7 && f[8] === command && f[62] === xor(f.slice(3, 61)) ? parse(f[10]) : null) };
}
headset(RAZER, [0x057d, 0x057c], 'Razer BlackShark V3 X HyperSpeed', { page: 0xff82, usage: 1 },
  [v3x(0x80, (v) => (isLevel(v) ? { level: v } : OFF)), v3x(0x84, (v) => ({ charging: v === 1 }))]);

// ---- MCHOSE, and others on the same headset chip: 55 65 <level> <2 in use, 3 charging, 4 full, 26 asleep>
const MCHOSE = 0x3837;
const cmedia = {
  send: [0x55, 0x65, 1],
  parse(f) {
    if (f[0] !== 0x55) return null;
    if (f[1] === 0x0a || (f[1] === 0x65 && f[3] === 26)) return OFF;
    return f[1] === 0x65 && f[3] >= 2 && f[3] <= 4 ? { level: clamp(f[2]), charging: f[3] === 3 } : null;
  },
};
headset(MCHOSE, { 0x6011: 'MCHOSE V9 Pro 2', 0x6013: 'MCHOSE R9' }, null, { page: 0xff07, usage: 0x222 }, {
  send: [0x55, 0xaa, 1, 0, 1, 0, 1, 0x0b, 0],
  parse(f) {
    const answer = f[6] === 1 && f[7] === 0x0b;
    const notice = f[6] === 4 && f[7] === 0x22; // the headset's own message when its charge changes
    if (!starts(f, 0x55, 0xaa) || !(answer || notice)) return null;
    const level = f[9] & 0x7f;
    return f[8] === 0 || level > 100 ? OFF : { level, charging: (f[9] & 0x80) !== 0 };
  },
});
headset(MCHOSE, { 0x6045: 'MCHOSE X9', 0x600d: 'MCHOSE V9 Turbo', 0x600a: 'MCHOSE V9 Turbo+' }, null, { page: 0xff90, usage: 1 }, cmedia);
headset(0x291d, [0x385d], 'MCHOSE V9 PRO', { page: 0xff90 }, cmedia, { product: /\b[VG]9\s*PRO\b/i });
headset(0x38a6, [0x0001, 0x001f], 'AULA A700', { page: 0xff90, usage: 1 }, cmedia, { product: /A700/i });
headset(0x3738, [0x00ee, 0x0072, 0x00f0], 'ENDORFY Viro Wireless', { page: 0xff13, usage: 1 }, cmedia);
headset(0x3142, [0x00c3], 'FIFINE HT6', { page: 0xff90, usage: 1 }, cmedia);
headset(0x39a5, [0x3d21], 'Misiom Aries Pro', { page: 0xff90, usage: 1 }, { send: [0x55, 0x70], parse: (f) => (starts(f, 0x55, 0x70) && isLevel(f[2]) ? { level: f[2] } : null) });
const MCHOSE_ON = [{ page: 0xff01 }, { page: 0xff0b }];
mouse(MCHOSE, [0x1014, 0x1016, 0x1018, 0x101c, 0x101d, 0x4026, 0x4027, 0x4028, 0x4029, 0x402a, 0x4030, 0x4031, 0x4032, 0x4033, 0x4034, 0x4035, 0x4037, 0x4038, 0x403a, 0x403b, 0x403d, 0x403e, 0x4041], 'MCHOSE', MCHOSE_ON,
  { send: [0x4d, 1, 1, 0, 0, 9, 0, 0, 8], parse: (f) => (f[0] === 0x4d && f[4] === 0 && f[5] === 9 && f[8] !== 0xff && isLevel(f[20]) ? { level: f[20], charging: f[19] === 1 } : null) });
const inverted = { // all bytes after the report id are inverted
  feature: true, send: [0x11, 6 ^ 0xff, ...new Array(19).fill(0xff)], id: 0x11, wait: 30, tries: 6,
  parse(f) {
    if (f[0] !== 0x11 || (f[1] ^ 0xff) !== 6) return null;
    const level = f[11] ^ 0xff;
    return level === 0 ? OFF : level > 100 ? null : { level, charging: (f[12] ^ 0xff) === 1 };
  },
};
mouse(MCHOSE, [0x1001, 0x4150, 0x4022, 0x100a, 0x100b, 0x100c, 0x1009], 'MCHOSE', MCHOSE_ON, inverted);
mouse(0x41e4, [0x1101, 0x1102], 'MCHOSE', MCHOSE_ON, inverted);

// ---- Sony INZONE. The answer repeats the number of the question; its last byte is a sum.
let inzoneNo = 0x4000;
const inzone = (parse) => ({
  send(ctx) {
    ctx._no = inzoneNo = inzoneNo >= 0xffff ? 1 : inzoneNo + 1;
    const r = [2, 0x0c, 1, 0, 0xfc, 8, 0x96, 0xc3, 0x41, 4, 1, ctx._no & 0xff, ctx._no >> 8];
    return [...r, low(r.slice(6))];
  },
  parse(f, ctx) {
    const n = f[1];
    if (f[0] !== 2 || f[9] !== 4 || f[10] !== 0x10 || u16le(f, 11) !== ctx._no || n + 1 >= f.length || f[n + 1] !== low(f.slice(5, n + 1))) return null;
    return parse(f);
  },
});
headset(0x054c, { 0x0ebf: 'Sony INZONE H5', 0x0fa8: 'Sony INZONE H9 II' }, null, [{ page: 0xff04, usage: 1 }, { page: 0xff04, usage: 2 }],
  inzone((f) => (f[14] > 100 ? OFF : { level: f[14], charging: f[13] !== 0 })));
headset(0x054c, [0x0ec2], 'Sony INZONE Buds', { page: 0xff04, usage: 1 },
  inzone((f) => { const buds = [f[14], f[16]].filter((v) => v <= 100); return buds.length ? { level: Math.min(...buds) } : OFF; }));

// ---- JBL, Jabra
const jblRead = (id, parse) => ({ feature: true, id, wait: 0, tries: 1, parse: (f) => (f[0] === id ? parse(f[1]) : null) });
const jbl = [jblRead(0x68, (v) => (v === 1 ? {} : OFF)), jblRead(0x49, (v) => (isLevel(v) ? { level: v } : null))];
headset(0x0ecb, { 0x2069: 'JBL Quantum 810', 0x2088: 'JBL Quantum 910' }, null, { page: 0xff13 }, jbl);
headset(0x0ecb, { 0x206b: 'JBL Quantum 350', 0x20a5: 'JBL Quantum 360X' }, null, { page: 1, usage: 0 }, jbl);
const jabra = (to) => ({
  send: [5, to, 0, 0x5a, 0x46, 0x12, 2],
  parse(f) {
    if (f[0] !== 5 || (f[4] >> 6) !== 3 || f[3] !== 0x5a) return null;
    if (f[5] === 0xfe) return [0xf3, 0xf4, 0xf5].includes(f[6]) ? OFF : null;
    return isLevel(f[8]) ? { level: f[8], charging: (f[7] & 1) !== 0 } : null;
  },
});
headset(0x0b0e, [0x2e50, 0x2e51, 0x2e56, 0x2e57, 0x24c7, 0x24c8, 0x24c9, 0x24ca, 0x24e9], 'Jabra', null, jabra(4));
headset(0x0b0e, { 0x2546: 'Jabra Evolve3 75', 0x2547: 'Jabra Evolve3 75', 0x2548: 'Jabra Evolve3 75', 0x2517: 'Jabra Evolve2 65 Flex', 0x2518: 'Jabra Evolve2 65 Flex', 0x2519: 'Jabra Evolve2 65 Flex' }, null, null, jabra(8));

// ---- Mice on a SinoWealth chip: feature report 0 with 02 02 00 83, answered A1 (ready) ... 83 <charging> <level>
const sino = (anyState) => ({
  feature: true, send: [0, 0, 0, 2, 2, 0, 0x83], id: 0, wait: 50, tries: 6,
  parse: (f) => (f[6] !== 0x83 ? null : f[1] === 0xa4 ? OFF : (f[1] === 0xa1 || anyState) && f[8] <= 100 && (f[8] || !anyState) ? { level: Math.max(1, f[8]), charging: f[7] === 1 } : null),
});
// [cable, receiver, model]
const GLORIOUS = [[0x2011, 0x2022, 'Model O'], [0x2013, 0x2024, 'Model O-'], [0x2012, 0x2023, 'Model D'], [0x2014, 0x2025, 'Model D-'], [0x201b, 0x2035, 'PRO'], [0x201c, 0x2036, 'PRO'],
  [0x2019, 0x2033, 'PRO'], [0x201a, 0x2034, 'PRO'], [0x201d, 0x2039, 'PRO'], [0x2018, 0x2031, 'PRO'], [0x2015, 0x2027, 'PRO'], [0x2017, 0x2029, 'PRO']];
const GLORIOUS_ON = [{ page: 0xffff, mi: 2 }, { page: 0xffff }, { mi: 2 }];
mouse(0x258a, named(GLORIOUS, 1, 'Glorious '), null, GLORIOUS_ON, sino());
mouse(0x258a, named(GLORIOUS, 0, 'Glorious '), null, GLORIOUS_ON, sino(), wired);
const FFFF = [{ page: 0xffff, mi: 2 }, { page: 0xffff }];
mouse(0x373e, [0x0047], 'Attack Shark R5 Ultra', [...FFFF, { page: 0xffa0, usage: 1 }], sino());
for (const vid of [0x373e, 0x37b0]) mouse(vid, null, 'LAMZU', FFFF, sino(), { has: [{ page: 0xffa0 }, { page: 0xffff }] });
mouse(0x2023, null, 'MCHOSE A5', FFFF, sino(true), { has: [{ page: 0xffa0 }, { page: 0xffff }] });
mouse(0x36a7, null, 'WLmouse', FFFF, sino(true), { has: [{ page: 0xffff }] });
for (const [receiver, cable, name] of [[0x3617, 0x3608, 'Fenrir Pro'], [0x6817, 0x6808, 'HSK Pro 2.0'], [0x5617, 0x5608, 'HTXU'], [0x3817, 0x3808, 'HTM Plus']]) {
  mouse(0x33e4, [receiver], 'G-Wolves ' + name, { page: 0xffff }, sino());
  mouse(0x33e4, [cable], 'G-Wolves ' + name, { page: 0xffff }, sino(), wired);
}
mouse(0x258a, [0x002f], 'Redragon', { page: 0xff00, usage: 1, mi: 1 }, {
  feature: true, send: [5, 0x90], id: 5, wait: 30, tries: 3,
  parse: (f) => (starts(f, 5, 0x90) && (f[2] === 0x10 || f[2] === 0x11) && isLevel(f[3]) ? { level: f[3], charging: f[2] === 0x10 && f[3] < 100 } : null),
});

// ---- ATK, VGN, AJAZZ, Pulsar and other mice with protocols of their own (most of theirs: compx.js)
const ATK = 0x373b;
mouse(ATK, [0x1147, 0x1148, 0x1196], 'ATK A9 PRO MAX', { page: 0xffa0, usage: 2 }, [
  { send: [0x0b, 0x14], parse: (f) => (!starts(f, 0x0b, 0x14) ? null : f[4] === 0 ? OFF : {}) },
  { send: [0x0b, 0x13], parse: (f) => (starts(f, 0x0b, 0x13) && f[18] ? { level: clamp(f[18]), charging: f[17] === 1 } : null) }]);
mouse(ATK, [0x1282, 0x1283], 'ATK Duckbill ELITE', { page: 0xff02, usage: 2 },
  { feature: true, send: [2, 0x0e, 0x81, 1], id: 2, wait: 20, tries: 5, parse: (f) => (f[0] !== 2 || f[3] !== 1 ? null : f[6] === 2 ? OFF : isLevel(f[5]) ? { level: f[5], charging: f[6] === 1 } : null) });
const nearlink = (id) => ({ send: [id, 1, 0, 0x1a], parse: (f) => (f[1] !== 1 || f[2] !== 0 ? null : f[8] === 0 ? OFF : { level: clamp(f[8]), charging: f[9] > 0 }) });
const NEARLINK_ON = [{ page: 0xffb2 }, { page: 0xffb1 }];
mouse(ATK, [0x108c], 'ATK X1', NEARLINK_ON, nearlink(5), { other: [nearlink(4)] });
mouse(ATK, { 0x108b: 'ATK X1', 0x1179: 'ATK', 0x11b5: 'ATK A9 Ultimate', 0x1156: 'ATK F1' }, null, NEARLINK_ON, nearlink(4), { other: [nearlink(5)] });
mouse(ATK, [0x10f0, 0x10f1, 0x1178, 0x100f, 0x1010], 'ATK', { page: 0xff10, usage: 1 }, {
  feature: true, answerOn: {}, send: [0, 0x82],
  parse: (f) => (f[0] !== 0x82 ? null : f[9] === 0 || !isLevel(f[8] & 0x7f) ? OFF : { level: f[8] & 0x7f, charging: f[8] >= 0x80 }) });
const bitmouse = (command, parse) => {
  const data = [0x72, 2, 0, 1, command, 1];
  return { send: [8, low(data), ...data], parse: (f) => (f[5] !== command || f[2] === 2 || f[2] === 0xff ? null : parse(f[7])) };
};
mouse(ATK, null, 'ATK', { page: 0xff05, usage: 1 }, [bitmouse(7, (v) => (isLevel(v) ? { level: v } : OFF)), bitmouse(15, (v) => ({ charging: v === 1 }))]);
mouse(0x391d, { 0x101b: 'VGN Dragonfly F1 V2 Extreme', 0x1a18: 'VGN Dragonfly F1 V2 Extreme', 0x102e: 'VGN Falcon3 Extreme', 0x1a2a: 'VGN Falcon3 Extreme', 0x1037: 'VGN Falcon3 Extreme+', 0x1a29: 'VGN Falcon3 Extreme+' }, null, { page: 0xffa0, usage: 2 },
  { send: [0xa0, 2, 0x25], parse: (f) => (starts(f, 0xa0, 2, 0x25) && isLevel(f[3]) ? { level: f[3] } : null) });
mouse(0x363c, [0xed00, 0xed05, 0xed08, 0xed0a, 0xed0c, 0xed1c, 0xed1e, 0xed26, 0xfc08, 0xfc0a, 0xfc0c, 0xfc1c, 0xfc1e, 0xfc26], 'AJAZZ AJ200', { page: 0xffa0, usage: 2 },
  { send: [0x0b, 0x13, 0], parse: (f) => ((f[0] === 0x0a || f[0] === 0x0b) && f[1] === 0x13 && f[2] >= 18 && f[3] === 0 && isLevel(f[18]) ? { level: f[18], charging: f[17] === 1 && f[20] !== 1 } : null) });
// A receiver for a keyboard and a mouse (AJAZZ AJ179 PRO, Attack Shark R2): 00 <ready> <keyboard %> <mouse %> <keyboard
// gone> <mouse gone> <> <1: only a keyboard is paired>
mouse(0x3151, null, '', { page: 0xffff, usage: 2 }, {
  feature: true, send: [0, 0xf7, 0, 0, 0, 0, 0, 0, 8], id: 0, wait: 20, tries: 4,
  parse(f) {
    if (f[1] === 0xf7 || f.slice(1, 6).every((b) => b === 0)) return null;
    return f[7] === 1 || f[5] !== 0 ? OFF : isLevel(f[3]) ? { level: f[3] } : null;
  },
}, { has: [{ page: 0xffff, usage: 1 }], product: /^(?!.*(keyboard|\bkb\b))/i });
const bytech = {
  feature: true, send: [3, 0x22, 0x50, 0, 2, 0x4f, 0x81], id: 3, wait: 40, tries: 12,
  parse: (f) => (f[0] === 3 && f[4] === 2 && isLevel(f[6] & 0x7f) ? { level: f[6] & 0x7f, charging: f[6] >= 0x80 && (f[6] & 0x7f) < 100 } : null),
};
mouse(0x372e, null, '', { page: 0xff00, usage: 1 }, bytech, { has: [{ page: 0xff06 }], product: /^(?!.*(keyboard|\bkb\b))/i });
mouse(0x41e4, [0x1001, 0x1003, 0x1204], 'MCHOSE G7 Max', { page: 0xff00, usage: 1 }, bytech);
const aj179 = { send: [0, 0x10], parse: (f) => (f[0] === 0x10 && isLevel(f[13]) ? { level: f[13], charging: (f[12] & 1) === 1 } : null) };
mouse(0x249a, [0x5c2f], 'AJAZZ AJ179 V2', { mi: 2 }, aj179);
mouse(0x248a, [0x5c2e, 0x5d2e, 0x5e2e], 'AJAZZ AJ179 V2', { mi: 2 }, aj179, wired);
const aj159 = (cable) => ({
  send: [6, 5, 1],
  parse(f) {
    if (starts(f, 6, 0xfa, 3) && f[5] === 3) return isLevel(f[6]) ? { level: f[6], charging: cable && f[7] === 1 } : null;
    return starts(f, 6, 5) && (f[7] || f[8]) && isLevel(f[13]) ? { level: f[13] } : null;
  },
});
mouse(0x7768, { 0x6425: 'AJAZZ AJ159', 0x6426: 'AJAZZ AJ159', 0x642e: 'AJAZZ AJ179' }, null, { page: 0xffb2 }, aj159(false));
mouse(0x7768, { 0x6d25: 'AJAZZ AJ159', 0x6d26: 'AJAZZ AJ159', 0x6d2e: 'AJAZZ AJ179' }, null, { page: 0xffb2 }, aj159(true), wired);
function fusion2(register, parse) {
  const send = pad([0, 0, 8, register, 1], 65);
  const sum = send.slice(1, 63).reduce((a, b) => a + b, 0);
  send[63] = sum & 0xff;
  send[64] = sum >> 8;
  return { feature: true, send, id: 0, wait: 20, tries: 50, parse: (f) => (f[2] !== 8 || f[3] !== register ? null : f[1] === 5 ? OFF : f[1] === 1 ? parse(f[7]) : null) };
}
mouse(0x3710, [0x5402, 0x5403, 0x5404, 0x3401, 0x3409, 0x3410], 'Pulsar', { mi: 3 },
  [fusion2(0x81, (v) => (v === 0xff ? OFF : isLevel(v) ? { level: v } : null)), fusion2(0x83, (v) => ({ charging: v === 1 }))]);
const ninjutso = (command, parse) => ({ feature: true, send: [6, command, 0, 0, 1], id: 6, wait: 30, tries: 4, parse: (f) => (starts(f, 6, command) ? parse(f[8]) : null) });
const NINJUTSO_ON = [{ page: 0xff01 }, { page: 0xff00 }, { page: 0xff02 }];
const ninjutsoRead = [ninjutso(0x12, (v) => (isLevel(v) ? { level: v } : null)), ninjutso(0x11, (v) => ({ charging: v !== 0 }))];
mouse(0x093a, [0xe010], 'Ninjutso Sora V3', NINJUTSO_ON, ninjutsoRead, wired);
mouse(0x093a, { 0xeb01: 'Ninjutso TEN', 0xeb02: 'Ninjutso Sora V3', 0xeb03: 'Ninjutso Sora V3' }, null, NINJUTSO_ON, [ninjutso(0x13, (v) => (v === 1 ? {} : OFF)), ...ninjutsoRead]);
const nordic = (type, last) => ({ // all frames sum up to A1
  send: pad([0, type, 0, 0x81, 1], 64).concat(last),
  parse(f) {
    if (f.length < 64 || (f[0] & 0x3f) !== 1 || f[3] !== 1 || low(f.slice(0, 64)) !== 0xa1) return null;
    const level = f[6] === 0x15 && f[7] === 0x19 ? f[11] : f[6];
    return isLevel(level) ? { level } : null;
  },
});
mouse(0x1915, { 0x0728: 'Waizowl OGM', 0x0723: 'Darmoshark N5', 0x0725: 'Darmoshark M5 Pro' }, null, { page: 0xff0a, usage: 1 }, nordic(0x41, 0xde));
mouse(0x1915, [0x073c], 'Darmoshark N5', { page: 0xff0a, usage: 1 }, nordic(1, 0x1e), wired);

// ---- Keychron, MSI, NZXT, Cooler Master, VAXEE, ZOWIE, Bloody, EVGA
mouse(0x3434, [0xd030], 'Keychron', { page: 0x8c, usage: 1 },
  { feature: true, send: [0x51, 6], id: 0x51, wait: 200, tries: 4, parse: (f) => (starts(f, 0x51, 6) && isLevel(f[11]) ? { level: f[11], charging: (f[12] & 3) !== 0 } : null) });
const ultraLink = {
  send: [0xb3, 6],
  parse(f) {
    if (starts(f, 0xb6, 0xe2)) return f[3] === 1 && isLevel(f[5]) ? { level: f[5], charging: f[4] !== 0 } : null;
    return !starts(f, 0xb4, 6) ? null : isLevel(f[20] & 0x7f) ? { level: f[20] & 0x7f, charging: f[20] >= 0x80 } : OFF;
  },
};
mouse(0x3434, [0xd028], 'Keychron', { page: 0xffc1, usage: 1 }, ultraLink);
mouse(0x362d, [0xd028, 0xd107, 0xd108], 'Keychron', { page: 0xffc1, usage: 1 }, ultraLink);
mouse(0x391d, [0x103c, 0x103d, 0x1045, 0x1023, 0x1024, 0x1042, 0x1043, 0x1025, 0x1026, 0x1a35, 0x1a36, 0x1a3e, 0x1a20, 0x1a21, 0x1a3b, 0x1a3c, 0x1a22, 0x1a23], 'VGN', { page: 0xffc1, usage: 1 }, ultraLink);
const MSI = 0x0db0;
mouse(MSI, [0x1fc6], 'MSI VERSA PRO Wireless', { page: 0x00ff, usage: 1 },
  { send: [0, 0x0d, 0xb0, 1, 0, 0, 0, 5], parse: (f) => (f[6] === 5 && isLevel(f[8]) ? { level: f[8], charging: f[9] === 1 } : null) });
mouse(MSI, [0x9e22], 'MSI VERSA 300 Elite Wireless', { page: 0xff0d, usage: 0xb0 },
  { send: [0, 0x0f, 0x20], parse: (f) => (!starts(f, 0x0f, 0x20) || (f[14] & 0x7f) > 100 ? null : f[14] === 0 ? OFF : { level: f[14] & 0x7f, charging: (f[14] & 0x80) !== 0 }) });
mouse(0x1e71, [0x2101, 0x2129], 'NZXT Lift Elite Wireless', { page: 0xffca, usage: 1 },
  { send: [0x4e, 2, 0x81, 0, 0xb0], parse: (f) => (starts(f, 0x4e, 2, 0x97) && isLevel(u16le(f, 17)) ? { level: u16le(f, 17), charging: (f[22] & 1) === 1 } : null) });
mouse(0x2516, { 0x01b7: 'Cooler Master', 0x0169: 'Cooler Master', 0x0167: 'Cooler Master' }, null, { page: 0xff0a, mi: 3 },
  { send: [0, 0x46, 0x81, 0], parse: (f) => (starts(f, 0x47, 0x81) && isLevel(f[10]) ? { level: f[10], charging: !!f[11] } : null) });
const vaxee = (command, parse) => ({ feature: true, send: [0x0e, 0xa5, command, 1, 1], id: 0x0e, wait: 100, tries: 3, parse: (f) => (starts(f, 0x0e, 0xa5, command) ? parse(f[5]) : null) });
mouse(0x3057, [0x1001, 0x1002, 0x2001, 0x2002], 'VAXEE', { page: 0xff05 }, [vaxee(0x0b, (v) => (v >= 1 && v <= 20 ? { level: v * 5 } : null)), vaxee(0x10, (v) => ({ charging: v !== 0 }))]);
const ZOWIE_CURVE = curve([4200, 4000, 3890, 3760, 3680, 3500], [100, 75, 50, 25, 10, 0]);
mouse(0x04a5, { 0x800a: 'ZOWIE', 0x800d: 'ZOWIE EC-DW' }, null, { page: 0xff03 }, {
  send: [8, 0xb4, 0x15], answerOn: { page: 0xff04 },
  parse(f, ctx) {
    if (f[0] !== 9 || f[1] === 0xe6 || f[4] !== 0xc8) return null;
    const mv = u16be(f, 1) * 10;
    return mv === 0 ? OFF : { level: ofVoltage(mv, ZOWIE_CURVE), charging: ctx.pid === 0x800d || mv >= 4250 };
  },
});
mouse(0x1956, null, 'Bloody', { page: 0xff02, usage: 1 }, [
  { feature: true, send: [0, 0x80, 0, 0, 0, 0, 0, 0, 0x7f], quiet: true },
  { feature: true, send: [0, 0x80, 0xff, 0, 0, 0, 0, 0, 0x80], answerOn: { page: 0xff01, usage: 1 },
    parse: (f) => (!starts(f, 6, 0x56) ? null : f[2] === 0xff ? OFF : isLevel(f[2]) ? { level: f[2], charging: f[3] === 1 && f[2] < 100 } : null) },
], { has: [{ page: 0xff01 }] });
const evga = (end) => ({ feature: true, send: [0, 0, 0, end, 2, 0, 0x83], id: 0, wait: 20, tries: 10, parse: (f) => (f[1] === 0xa4 ? OFF : f[1] === 0xa1 && isLevel(f[8]) ? { level: f[8], charging: f[7] === 1 } : null) });
mouse(0x3842, [0x2402], 'EVGA X20', { page: 0xffff }, evga(2));
mouse(0x3842, [0x2420], 'EVGA X20', { page: 0xffff }, evga(0), wired);

// ---- Finding and asking
const fits = (rule, c) => (rule.page === undefined || c.page === rule.page) && (rule.usage === undefined || c.usage === rule.usage)
  && (rule.mi === undefined || c.mi === rule.mi) && (!rule.path || rule.path.test(c.path));
function channels(device, model) {
  if (!model.on) return device.channels.filter((c) => c.page >= 0xff00);
  const out = [];
  for (const rule of model.on) for (const c of device.channels) if (fits(rule, c) && !out.includes(c)) out.push(c);
  return out;
}
function match(device) {
  const model = MODELS.find((m) => m.vid === device.vid && (!m.pids || m.pids.includes(device.pid)) && (!m.product || m.product.test(device.product))
    && (!m.has || m.has.every((rule) => device.channels.some((c) => fits(rule, c)))) && channels(device, m).length);
  return model ? { model, kind: model.kind, name: (model.names && model.names[device.pid]) || model.name } : null;
}

const ANSWER_MS = 500;
const NO_ANSWER = 'no answer', REFUSED = 'refused';
function step(pipe, s, ctx, io, device) {
  const send = typeof s.send === 'function' ? s.send(ctx) : s.send;
  let other = null;
  if (s.answerOn && s.answerOn.page) { // opened first: Windows keeps reports only for who has the channel open
    const c = device.channels.find((x) => fits(s.answerOn, x));
    other = c && io.open(c);
    if (!other) return REFUSED;
  }
  try {
    if (send && !(s.feature ? pipe.setFeature(send) : pipe.write(send))) return REFUSED;
    if (s.quiet) return {};
    if (s.feature && !s.answerOn) {
      for (let i = 0; i < s.tries; i++) {
        io.sleep(s.wait);
        const f = pipe.getFeature(s.id);
        if (!f) return REFUSED;
        const a = s.parse(f, ctx);
        if (a) return a;
      }
      return NO_ANSWER;
    }
    return io.answer(other || pipe, ANSWER_MS, (f) => s.parse(f, ctx)) || NO_ANSWER;
  } finally {
    if (other) other.close();
  }
}
function run(pipe, steps, io, device) {
  const ctx = { pid: device.pid };
  for (const s of steps) {
    const a = step(pipe, s, ctx, io, device);
    if (a === OFF) return a;
    if (a === NO_ANSWER || a === REFUSED) {
      if (ctx.level === undefined) return a;
      break; // only "is it charging" was not answered: the charge itself is still worth showing
    }
    Object.assign(ctx, a);
  }
  return ctx.level === undefined ? {} : { level: ctx.level, charging: !!ctx.charging };
}
// -> null: no channel could be used; { silent }; { off }; { level, charging }; {}: awake, its charge not told.
function read(device, { model }, io, memo) {
  let silent = false;
  const all = channels(device, model);
  const known = all.find((c) => c.path === memo.path); // the one that answered last time goes first
  for (const c of known ? [known, ...all.filter((x) => x !== known)] : all) {
    const pipe = io.open(c);
    if (!pipe) continue;
    let a;
    try {
      a = run(pipe, model.steps, io, device);
      if ((a === NO_ANSWER || a === REFUSED) && model.other) {
        const b = run(pipe, model.other, io, device);
        if (b !== REFUSED) a = b;
      }
    } finally { pipe.close(); }
    if (a === NO_ANSWER) silent = true;
    if (a === NO_ANSWER || a === REFUSED) continue;
    memo.path = c.path;
    return a;
  }
  return silent ? { silent: true } : null;
}

const vendors = [...new Set(MODELS.map((m) => m.vid))];
module.exports = { MODELS, vendors, match, read, ofVoltage };
