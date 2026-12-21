// npm test. Charge of mice and headsets: receivers played by the test, with answers as the real ones give them
// (recorded or documented by the projects in THIRD-PARTY.md). Needs no devices; nothing is sent to any.
process.env.APPDATA = require('path').join(require('os').tmpdir(), 'gnomish-test-none'); // the default settings, not those of this computer
const test = require('node:test');
const assert = require('node:assert');
const { makeWatch, DRIVERS, VENDORS } = require('../src/charge/watch');
const models = require('../src/charge/models');
const compx = require('../src/charge/compx');
const razer = require('../src/charge/razer');
const logitech = require('../src/charge/logitech');
const bluetooth = require('../src/charge/bluetooth');
const battery = require('../src/battery');

const hex = (t) => t.trim().split(/\s+/).map((b) => parseInt(b, 16));
const at = (size, bytes) => { const f = new Array(size).fill(0); for (const [i, b] of Object.entries(bytes)) f[i] = b; return f; };
const padded = (bytes, size) => bytes.concat(new Array(Math.max(0, size - bytes.length)).fill(0));

// channels: [page, usage, interface, { input, output, feature }]; answer(bytes, feature, channel) -> a report, several, or nothing.
let count = 0;
function device(vid, pid, channels, answer, product = 'Receiver') {
  const id = `${vid.toString(16)}:${pid.toString(16)}:${++count}`;
  return {
    id, vid, pid, product, answer,
    channels: channels.map(([page, usage, mi = 0, size = {}], i) => ({ path: `#${id}#mi_0${mi}&col0${i + 1}`, page, usage, mi, input: 64, output: 64, feature: 64, product, ...size })),
  };
}
// The computer of the test: its clock runs only while something is waited for.
function computer(devices, saved) {
  let clock = 1000000;
  const queues = new Map();
  const queue = (path) => { if (!queues.has(path)) queues.set(path, []); return queues.get(path); };
  const pc = {
    devices, errors: [], asked: 0, opened: 0, bt: [],
    queue,
    open(channel) {
      if (pc.busy) return null;
      const d = pc.devices.find((x) => x.channels.includes(channel));
      let kept = null;
      pc.opened++;
      const hear = (bytes, feature) => {
        pc.asked++;
        const a = d.answer(bytes, feature, channel);
        if (a === undefined) return true;
        if (a === false) return false;
        for (const f of Array.isArray(a[0]) ? a : [a]) {
          const to = f.to === undefined ? channel : d.channels[f.to];
          if (feature && f.to === undefined) kept = [...f]; else queue(to.path).push([...f]);
        }
        return true;
      };
      return {
        write: (bytes) => (channel.output ? hear(padded(bytes, channel.output).slice(0, channel.output), false) : false),
        read(ms) { const f = queue(channel.path).shift(); if (!f) clock += ms; return f || null; },
        setFeature: (bytes) => (channel.feature ? hear(padded(bytes, channel.feature).slice(0, channel.feature), true) : false),
        getFeature(id) { if (!kept || kept[0] !== id) hear([id], 'get'); return kept && padded(kept, channel.feature); },
        close() { pc.opened--; queue(channel.path).length = 0; },
      };
    },
  };
  const watch = makeWatch({ devices: () => pc.devices, open: pc.open, bluetooth: () => pc.bt, sleep: (ms) => { clock += ms; }, now: () => clock }, saved, (...a) => pc.errors.push(a.join(' ')));
  pc.look = (n = 1) => { let r; for (let i = 0; i < n; i++) { r = watch.check(); clock += r.next; } assert.deepEqual(pc.errors, []); return r.state; };
  pc.next = () => { const r = watch.check(); clock += r.next; return r.next; };
  pc.wait = (ms) => { clock += ms; };
  return pc;
}
const short = (d) => d && [d.name, d.level, d.charging, d.off];

// ---- One question, one answer: [name, level, charging] shown for what the receiver says.
// [vendor, product, channel, [[question begins with, answer], ...], kind, name, level, charging]
const V = { feature: true };
const T = [
  // SteelSeries
  [0x1038, 0x12b3, [0xff43, 0x202, 3], [['06 12', '06 12 02 50']], 'headset', 'SteelSeries Arctis 1', 80, false],
  [0x1038, 0x12ad, [0xff43, 0x202, 5], [['06 18', '06 18 41']], 'headset', 'SteelSeries Arctis 7', 65, false],
  [0x1038, 0x220e, [0xffc0, 1, 3], [['00 b0', 'b0 00 03 01']], 'headset', 'SteelSeries Arctis 7+', 75, true],
  [0x1038, 0x12c2, [0xffc0, 1, 0], [['00 20', 'aa 00 00 7f 01']], 'headset', 'SteelSeries Arctis 9', 50, true],
  [0x1038, 0x2232, [0xffc0, 1, 3], [['00 b0', 'b0 03 00 48 00']], 'headset', 'SteelSeries Arctis Nova 5', 72, false],
  [0x1038, 0x2202, [0xffc0, 1, 3], [['00 b0', 'b0 00 03 03']], 'headset', 'SteelSeries Arctis Nova 7', 75, false],
  [0x1038, 0x227e, [0xffc0, 1, 3], [['00 b0', 'b0 00 29 01']], 'headset', 'SteelSeries Arctis Nova 7', 41, true],
  [0x1038, 0x12e0, [0xffc0, 1, 4], [['06 b0', at(64, { 0: 6, 1: 0xb0, 6: 6, 15: 8 })]], 'headset', 'SteelSeries Arctis Nova Pro Wireless', 75, false],
  [0x1038, 0x2290, [0xffc0, 1, 3], [['01 b0', at(64, { 0: 1, 1: 0xb0, 6: 31, 15: 2 })]], 'headset', 'SteelSeries Arctis Nova Elite', 31, true],
  [0x1038, 0x230a, [0xffc0, 1, 3], [['00 b0', 'b0 00 00 03 03 50 40']], 'headset', 'SteelSeries Arctis GameBuds', 64, false],
  [0x1038, 0x1830, [0xffc0, 1, 3], [['00 aa 01', '36 00 01']], 'mouse', 'SteelSeries Rival 3 Wireless', 54, true],
  [0x1038, 0x1838, [0xffc0, 1, 3], [['00 d2', 'd2 0f']], 'mouse', 'SteelSeries Aerox 3 Wireless', 70, false],
  [0x1038, 0x183a, [0xffc0, 1, 3], [['00 92', '92 95']], 'mouse', 'SteelSeries Aerox 3 Wireless', 100, true],
  [0x1038, 0x1890, [0xffc0, 1, 3], [['00 d2', 'd2 00 61 00']], 'mouse', 'SteelSeries Aerox 3 Wireless', 97, false],
  [0x1038, 0x1880, [0xffc0, 1, 2], [['00 92', '92 00 4d']], 'mouse', 'SteelSeries Rival Pro', 77, false],
  // HyperX
  [0x03f0, 0x098d, [0xff00, 1], [['21 bb 03', '21 bb 03 02'], ['21 bb 0c', '21 bb 0c 01'], ['21 bb 0b', '21 bb 0b 42']], 'headset', 'HyperX Cloud Alpha Wireless', 66, true],
  [0x0951, 0x16c4, [0xff00, 1], [['21 ff 05', '21 ff 05 0e d8']], 'headset', 'HyperX Cloud Flight', 50, false],
  [0x0951, 0x16ea, [0xff13, 1], [['06 00 02 00 9a 00 00 68 4a 8e 0a 00 00 00 bb 02', '0b 00 bb 02 00 00 00 49']], 'headset', 'HyperX Cloud Flight S', 73, false],
  [0x03f0, 0x05b7, [0xff13, 1], [['66 89', ['66 0d 0f 53 49', '66 89 00 00 48']]], 'headset', 'HyperX Cloud III Wireless', 72, false],
  [0x03f0, 0x06be, [0x01c0, 1], [['0c 02 03 01 00 06', '0c 02 03 01 00 06 28']], 'headset', 'HyperX Cloud III S Wireless', 40, false],
  [0x03f0, 0x0d93, [0xff90, 0x303], [['06 ff bb 02', '06 ff bb 02 00 00 00 57'], ['06 ff bb 03', '06 ff bb 03 01']], 'headset', 'HyperX Cloud Stinger 2 Wireless', 87, true],
  [0x03f0, 0x08be, [0xff13, 0xff00], [['52 01', '53 01 01'], ['50 02', '51 02 5b 01']], 'headset', 'HyperX Cloud Alpha 2 Wireless', 91, true],
  [0x03f0, 0x0f98, [0xff00, 1], [['52 01', '53 01 01'], ['50 02', '51 02 50 00']], 'mouse', 'HyperX Pulsefire Haste 2 Wireless', 80, false],
  [0x0951, 0x16e1, [0xff00, 1], [['00 51', '51 00 00 03 2d 01']], 'mouse', 'HyperX Pulsefire Dart', 45, true],
  [0x0951, 0x173f, [0xff00, 1], [['ff 07 00 fd 04 0c', 'ff 12 05 fe 00 00 00 00 00 05 00 2c 0f']], 'headset', 'HyperX Cloud Core Wireless', 75, true, V],
  // Corsair
  [0x1b1c, 0x2a08, [0xff42, 1], [['02 08 02 13', '01 00 02 00 13 01'], ['02 08 02 12', '01 00 02 00 01'], ['02 09 02 12', '01 01 02 00 01'], ['02 09 02 0f', ['01 01 06 00', '01 01 02 00 52 03']]], 'headset', 'Corsair Void Wireless v2', 85, false],
  [0x1b1c, 0x0a40, [0xff42, 1], [['02 09 02 0f', '01 01 02 00 5a 00']], 'headset', 'Corsair Virtuoso SE', 9, false],
  [0x1b1c, 0x0a14, [0xffc5, 1, 3], [['c9 64', '64 00 b9 b1 01']], 'headset', 'Corsair', 57, false],
  [0x1b1c, 0x1bdc, [0xff42, 1], [['00 09 02 0f', '01 02 00 52 03']], 'mouse', 'Corsair', 85, false],
  [0x1b1c, 0x2b42, [0xff42, 1], [['00 01 01 01 02 0f', '01 00 01 02 00 ac 03']], 'mouse', 'Corsair SABRE v3 PRO', 94, false],
  // ASUS
  [0x0b05, 0x1a1a, [0xff01, 1, 0], [['00 12 07', '12 07 00 00 40 00 00 00 00 01']], 'mouse', 'ROG Chakram X', 64, true],
  [0x0b05, 0x18e5, [0xff01, 1, 0], [['00 12 07', '12 07 00 00 03']], 'mouse', 'ROG Chakram', 75, false],
  [0x0b05, 0x1ad0, [0xff01, 1, 0], [['03 12 07', '03 12 07 00 00 35 02 14 fd 0e 00']], 'mouse', 'ROG Harpe II Ace', 53, false],
  [0x0b05, 0x18d6, [0xff00, 1], [['ff 08 00 fd', 'ff 1b 00 00 00 00 00 00 00 03 00 0a 0f']], 'headset', 'ROG Strix Go 2.4', 75, false, V],
  [0x0b05, 0x1afa, [0xff00, 1], [['cc 12 07', 'cc 12 07 00 00 00 3c'], ['cc 12 08', 'cc 12 08 00 00 01']], 'headset', 'ROG Delta II', 60, true],
  // Logitech headsets
  [0x046d, 0x0a5c, [0xff43, 0x202], [['11 ff 08 0a', '11 ff 08 0a 0e a6 03']], 'headset', 'Logitech G633', 40, true],
  [0x046d, 0x0ab5, [0xff43, 0x202], [['11 ff 08 0a', ['11 ff ff 08 1c 05', '11 ff 04 0a 0f a0 01', '11 ff 08 0a 0f a1 01']]], 'headset', 'Logitech G733', 80, false],
  [0x046d, 0x0b21, [0xffa0, 1, 3], [['50 23 0b 00 03 1a 00 03 00 07 0a', ['50 23 03 00 03 1a', '50 23 0b 00 03 10 00 06 00 07 0a b4 48 02']]], 'headset', 'Logitech G325', 72, true],
  [0x046d, 0x0af7, [0xffa0, 1, 3], [['51 0a 00 03 1a 00 05 00 00 0a 01 04', '51 0b 00 03 10 00 05 00 00 0a 06'], ['51 08 00 03 1a 00 03 00 06 0a', '51 0b 00 03 10 00 05 00 06 0a 4b 00 00']], 'headset', 'Logitech G PRO X 2', 75, false],
  [0x9886, 0x002c, [0xff32, 0x74], [['02 54', '02 02 01 02'], ['02 7c', '02 02 01 c0']], 'headset', 'ASTRO A50', 64, true],
  // Razer headsets
  [0x1532, 0x0577, [0xff14, 1], [['02 00 60 00 00 00 04 00 00 80 21', '02 02 60 00 00 00 05 00 00 80 21 01 01 23']], 'headset', 'Razer BlackShark V3', 35, false],
  [0x1532, 0x0574, [0xff14, 1], [['02 00 60 00 00 00 04 00 00 80 21', '02 02 60 00 00 00 05 00 80 80 21 01 01 5f'], ['02 00 60 00 00 00 04 00 00 80 2a', '02 02 60 00 00 00 05 00 80 80 2a 01 01 01']], 'headset', 'Razer Barracuda X Chroma', 95, true],
  [0x1532, 0x0528, [0xff00, 1], [['ff 0a 00 fd 04 12 f1 02 05', 'ff 0f 05 fe 12 04 1f 08 05 00 00 09 0f 3c']], 'headset', 'Razer BlackShark V2 Pro', 70, true, V],
  // MCHOSE and the same chip
  [0x3837, 0x6011, [0xff07, 0x222, 3], [['55 aa 01 00 01 00 01 0b 00', '55 aa 01 00 03 00 01 0b 01 50']], 'headset', 'MCHOSE V9 Pro 2', 80, false],
  [0x3837, 0x6045, [0xff90, 1], [['55 65 01', '55 65 32 03']], 'headset', 'MCHOSE X9', 50, true],
  [0x3142, 0x00c3, [0xff90, 1], [['55 65 01', '55 65 50 02']], 'headset', 'FIFINE HT6', 80, false],
  [0x3837, 0x101d, [0xff01, 1], [['4d 01 01 00 00 09 00 00 08', at(64, { 0: 0x4d, 1: 1, 2: 1, 3: 0x10, 5: 9, 8: 0x37, 19: 1, 20: 64 })]], 'mouse', 'MCHOSE', 64, true],
  [0x3837, 0x100a, [0xff01, 1], [['11 f9', at(21, { 0: 0x11, 1: 0xf9, 11: 62 ^ 0xff, 12: 1 ^ 0xff })]], 'mouse', 'MCHOSE', 62, true, V],
  [0x41e4, 0x1001, [0xff00, 1], [['03 22 50 00 02 4f 81', '03 00 00 00 02 00 40']], 'mouse', 'MCHOSE G7 Max', 64, false, V],
  // Others
  [0x0ecb, 0x2069, [0xff13, 1], [['68', '68 01'], ['49', '49 55']], 'headset', 'JBL Quantum 810', 85, false, V],
  [0x0b0e, 0x2e51, [0xff00, 1], [['05 04 00 5a 46 12 02', '05 01 04 5a c6 12 02 01 42']], 'headset', 'Jabra', 66, true],
  [0x258a, 0x2022, [0xffff, 0, 2], [['00 00 00 02 02 00 83', '00 a1 00 02 02 00 83 00 39']], 'mouse', 'Glorious Model O', 57, false, V],
  [0x373b, 0x108b, [0xffb2, 1], [['04 01 00 1a', '04 01 00 1a 00 00 00 00 47 01']], 'mouse', 'ATK X1', 71, true],
  [0x373b, 0x108c, [0xffb2, 1], [['05 01 00 1a', []], ['04 01 00 1a', '04 01 00 1a 00 00 00 00 47 00']], 'mouse', 'ATK X1', 71, false],
  [0x373b, 0x1196, [0xffa0, 2], [['0b 14', '0b 14 00 00 01'], ['0b 13', at(64, { 0: 0x0b, 1: 0x13, 17: 1, 18: 88 })]], 'mouse', 'ATK A9 PRO MAX', 88, true],
  [0x373b, 0x1283, [0xff02, 2], [['02 0e 81 01', '02 0e 81 01 03 4d 00']], 'mouse', 'ATK Duckbill ELITE', 77, false, V],
  [0x373b, 0x11dc, [0xff05, 1], [['08 7d 72 02 00 01 07 01', '09 00 00 00 00 07 00 40'], ['08 85 72 02 00 01 0f 01', '09 00 00 00 00 0f 00 01']], 'mouse', 'ATK', 64, true],
  [0x391d, 0x1a18, [0xffa0, 2], [['a0 02 25', 'a0 02 25 5b']], 'mouse', 'VGN Dragonfly F1 V2 Extreme', 91, false],
  [0x3710, 0x5403, [0xff00, 1, 3], [['00 00 08 81 01', '00 01 08 81 00 00 00 58'], ['00 00 08 83 01', '00 01 08 83 00 00 00 01']], 'mouse', 'Pulsar', 88, true, { feature: true, size: 65 }],
  [0x093a, 0xeb02, [0xff01, 1], [['06 13', '06 13 00 00 01 00 00 00 01'], ['06 12', '06 12 00 00 00 00 00 00 5a'], ['06 11', '06 11 00 00 00 00 00 00 00']], 'mouse', 'Ninjutso Sora V3', 90, false, V],
  [0x3434, 0xd028, [0xffc1, 1], [['b3 06', 'b4 06 00 44 44 04 90 01 20 03 40 06 80 0c 88 13 15 05 04 0a 63 00']], 'mouse', 'Keychron', 99, false],
  [0x0db0, 0x1fc6, [0x00ff, 1], [['00 0d b0 01 00 00 00 05', '00 00 00 00 00 00 05 00 58 01']], 'mouse', 'MSI VERSA PRO Wireless', 88, true],
  [0x1e71, 0x2101, [0xffca, 1], [['4e 02 81 00 b0', at(64, { 0: 0x4e, 1: 2, 2: 0x97, 17: 72, 22: 1 })]], 'mouse', 'NZXT Lift Elite Wireless', 72, true],
  [0x2516, 0x01b7, [0xff0a, 1, 3], [['00 46 81', '47 81 50 00 00 00 00 00 00 00 42 00']], 'mouse', 'Cooler Master', 66, false],
  [0x3057, 0x1001, [0xff05, 1], [['0e a5 0b 01 01', '0e a5 0b 00 00 11'], ['0e a5 10 01 01', '0e a5 10 00 00 01']], 'mouse', 'VAXEE', 85, true, V],
];
test('every receiver in the list is asked rightly and understood', () => {
  for (const [vid, pid, [page, usage, mi = 0], talk, kind, name, level, charging, how = {}] of T) {
    const what = name + ' ' + pid.toString(16);
    const bytes = (a) => (Array.isArray(a) ? a : padded(hex(a), 64));
    const pc = computer([device(vid, pid, [[1, 2, 0, { input: 8, output: 0, feature: 0 }], [page, usage, mi, how.size ? { feature: how.size } : {}], [0x0c, 1, 9]], (q, feature, c) => {
      assert.equal(c.page, page, what + ': asked on another channel');
      assert.equal(!!feature, !!how.feature, what);
      const found = talk.find(([begins]) => hex(begins).every((b, i) => q[i] === b));
      assert.ok(found, what + ': unexpected question ' + q.slice(0, 20).map((b) => b.toString(16)).join(' '));
      const a = found[1];
      return Array.isArray(a) && !a.length ? undefined : Array.isArray(a) && typeof a[0] === 'string' ? a.map(bytes) : bytes(a);
    })]);
    const other = kind === 'mouse' ? 'headset' : 'mouse';
    const s = pc.look();
    assert.deepEqual([short(s[kind]), s[other]], [[name, level, charging, false], null], what);
    assert.equal(pc.opened, 0, what + ': a channel was left open');
  }
});

test('receivers that say "nothing is there": no made-up level', () => {
  for (const [vid, pid, channel, answer, feature] of [
    [0x1038, 0x2202, [0xffc0, 1, 3], 'b0 00 00 00'], [0x1038, 0x1838, [0xffc0, 1, 3], 'd2 00'], [0x1b1c, 0x0a40, [0xff42, 1], '01 00 02 05 00 00'],
    [0x046d, 0x0ab5, [0xff43, 0x202], '11 ff ff 08 0a 05'], [0x0b05, 0x1a1a, [0xff01, 1, 0], 'ff aa'], [0x3837, 0x6011, [0xff07, 0x222, 3], '55 aa 01 00 03 00 01 0b 00 00'],
    [0x258a, 0x2022, [0xffff, 0, 2], '00 a4 00 02 02 00 83 00 00', true], [0x1532, 0x0577, [0xff14, 1], '02 02 60 00 00 00 05 00 00 80 21 01 01 ff'],
  ]) {
    const pc = computer([device(vid, pid, [channel], (q, f) => { assert.equal(!!f, !!feature); return padded(hex(answer), 64); })]);
    assert.deepEqual(pc.look(3), { mouse: null, headset: null }, pid.toString(16));
  }
});

test('Sony INZONE: numbered questions, a checksum in the answer', () => {
  const sum = (b) => b.reduce((a, x) => a + x, 0) & 0xff;
  const pc = computer([device(0x054c, 0x0ebf, [[0xff04, 1]], (q) => {
    assert.equal(q[13], sum(q.slice(6, 13)));
    const f = padded([2, 0x0e, 4, 0xff, 0x0b, 0, 0x96, 0xc3, 0x14, 4, 0x10, q[11], q[12], 0, 50], 64);
    f[15] = sum(f.slice(5, 15));
    const old = [...f]; old[11]--; old[14] = 99; // an answer to somebody else
    return [old, f];
  })]);
  assert.deepEqual(short(pc.look().headset), ['Sony INZONE H5', 50, false, false]);
});

test('answers on another channel: ZOWIE, Bloody', () => {
  const zowie = device(0x04a5, 0x800a, [[0xff03, 1], [0xff04, 1]], () => Object.assign(hex('09 01 85 00 c8'), { to: 1 }));
  assert.deepEqual(short(computer([zowie]).look().mouse), ['ZOWIE', 50, false, false]);
  const bloody = device(0x1956, 0x1234, [[0xff02, 1], [0xff01, 1]], (q) => (q[2] === 0xff ? Object.assign(hex('06 56 3c 00'), { to: 1 }) : undefined));
  assert.deepEqual(short(computer([bloody]).look().mouse), ['Bloody', 60, false, false]);
});

// ---- CompX
const vxe = (state, extra = [[0xff04, 2, 1]]) => device(0x373b, 0x1085, [[0xff02, 2, 1, { input: 17, output: 17, feature: 0 }], [1, 2, 1], ...extra], (q) => {
  assert.equal(q.length, 17);
  assert.equal(q[16], (0x55 - q[0] - q[1]) & 0xff);
  if (state.mute) return undefined;
  if (q[1] === 3) return at(17, { 0: 8, 1: 3, 6: state.awake ? 1 : 0 });
  state.asked = (state.asked || 0) + 1;
  return at(17, { 0: 8, 1: 4, 5: 2, 6: state.level, 7: state.charging ? 1 : 0, 8: 0x0f, 9: 0xeb });
}, 'Wireless mouse -1k dongle');

test('VXE: read, falls asleep, wakes', () => {
  const m = { awake: true, level: 95 };
  const pc = computer([vxe(m)]);
  assert.deepEqual(short(pc.look().mouse), ['VXE R1 SE+', 95, false, false]);
  m.awake = false;
  m.asked = 0;
  assert.deepEqual(short(pc.look(5).mouse), ['VXE R1 SE+', 95, false, true]);
  assert.equal(m.asked, 0); // a sleeping mouse is not asked for its charge
  m.awake = true;
  m.level = 94;
  assert.deepEqual(short(pc.look().mouse), ['VXE R1 SE+', 94, false, false]);
  m.asked = 0;
  pc.look(6);
  assert.ok(m.asked >= 1 && m.asked <= 3, 'once a minute, was ' + m.asked);
});
test('VXE: a level of 0 is "not known yet"', () => {
  assert.equal(computer([vxe({ awake: true, level: 0 })]).look(3).mouse, null);
});
test('CompX receivers with other ways to answer', () => {
  const feature = device(0x3554, 0xf58a, [[0xff02, 2, 1, { input: 0, output: 0, feature: 17 }], [0xff04, 2, 1]], (q, f) => {
    if (f === 'get') return undefined;
    return q[1] === 3 ? at(17, { 0: 8, 1: 3, 6: 1 }) : at(17, { 0: 8, 1: 4, 6: 40, 7: 1 });
  }, 'VGN F1 MOBA');
  assert.deepEqual(short(computer([feature]).look().mouse), ['VGN F1 MOBA', 40, true, false]);
  const split = device(0x25a7, 0xfa3f, [[0xff02, 2, 1, { input: 0, output: 17, feature: 0 }], [0xff01, 1, 1]],
    (q) => Object.assign(q[1] === 3 ? at(17, { 0: 9, 1: 3, 6: 1 }) : at(17, { 0: 9, 1: 4, 6: 7 }), { to: 1 }), '2.4G Wireless Receiver');
  assert.deepEqual(short(computer([split]).look().mouse), ['Wireless mouse', 70, false, false]);
});
test('CompX: the level by voltage, as the makers\' programs count it', () => {
  const f = (mv) => at(17, { 0: 8, 1: 4, 6: 33, 8: mv >> 8, 9: mv & 0xff });
  assert.equal(compx.parseCharge(f(4150), '3710:5406').level, 100);
  assert.equal(compx.parseCharge(f(3860), '3710:5406').level, 48);
  assert.equal(compx.parseCharge(f(2900), '3710:5406').level, 33);
  assert.equal(compx.parseCharge(f(3860), '373b:1085').level, 33);
});

// ---- Razer
const razerMouse = (m, pid = 0x00a6) => device(0x1532, pid, [[1, 2, 0, { input: 8, output: 0, feature: 91 }], [1, 6, 1, { output: 0, feature: 0 }]], (q, f) => {
  if (f === 'get') return undefined;
  const r = q.slice(1);
  assert.equal(r[88], r.slice(2, 88).reduce((x, b) => x ^ b, 0));
  assert.equal(r[1], 0x1f);
  const a = [...r];
  a[0] = m.status || 2;
  a[9] = r[7] === 0x80 ? m.raw : r[7] === 0x84 ? (m.charging ? 1 : 0) : 0;
  return [0, ...a];
});
test('Razer mice', () => {
  const m = { raw: 128, charging: true };
  const pc = computer([razerMouse(m)]);
  assert.deepEqual(short(pc.look().mouse), ['Razer Viper V2 Pro', 50, true, false]);
  m.status = 4; // the receiver does not reach it
  assert.deepEqual(short(pc.look(3).mouse), ['Razer Viper V2 Pro', 50, false, true]);
  assert.equal(computer([razerMouse({ raw: 128 }, 0x0259)]).look().mouse, null); // a keyboard
  assert.deepEqual(razer.question(0x1f, 0x80).slice(0, 8), [0, 0x1f, 0, 0, 0, 2, 7, 0x80]);
  assert.equal(razer.question(0x1f, 0x80)[88], 2 ^ 7 ^ 0x80);
});

// ---- Logitech
// slots: { n: { name, type, feature, data } } speak HID++ 2.0; { n: { old: { register: [...] }, kind, name } } do not.
const receiver = (slots, pid = 0xc547, channels = [[0xff00, 1, 2], [0xff00, 2, 2]]) => device(0x046d, pid, channels, (q, f, c) => {
  const [, n, place, what] = q;
  const long = (...b) => Object.assign(padded([0x11, n, ...b], 20), { to: channels.length - 1 });
  const error = (code) => Object.assign([0x10, n, 0x8f, place, what, code, 0], { to: 0 });
  if (c.usage === 1) { // registers
    const s = slots[n === 0xff ? (q[4] & 0x0f) + 1 : n];
    if (n === 0xff) {
      if (!s) return error(3);
      if (q[4] >= 0x40) return long(0x83, 0xb5, q[4], s.name.length, ...Buffer.from(s.name));
      return long(0x83, 0xb5, q[4], 8, 8, 0x40, 0x9f, 0x11, 0, s.kind || 2);
    }
    const value = s && s.old && s.old[q[3]];
    return value ? Object.assign([0x10, n, 0x81, q[3], ...value], { to: 0 }) : error(2);
  }
  const s = slots[n];
  if (!s) return error(8);
  if (s.away) return error(9);
  if (s.old) return undefined; // says nothing at all
  if (place === 0) {
    const id = (q[4] << 8) | q[5];
    return long(0, what, id === 5 ? 3 : id === s.feature ? 6 : 0);
  }
  if (place === 3 && what === 0x2b) return long(3, what, s.type);
  if (place === 3 && what === 0x0b) return long(3, what, s.name.length);
  if (place === 3 && what === 0x1b) return long(3, what, ...Buffer.from(s.name).subarray(q[4], q[4] + 16));
  if (place === 6) return [long(6, (what & 0xf0) | 3, 99), long(6, what, ...s.data)]; // the first is an answer to G HUB
  return undefined;
}, 'USB Receiver');

test('Logitech: the mouse is found next to a keyboard, and its name read', () => {
  const slots = {
    1: { name: 'G913 TKL', type: 0, feature: 0x1004, data: [50, 4, 0] },
    2: { name: 'G502 X LIGHTSPEED Wireless Gaming Mouse', type: 3, feature: 0x1004, data: [73, 4, 0] },
  };
  const pc = computer([receiver(slots)]);
  assert.deepEqual(short(pc.look().mouse), ['Logitech G502 X', 73, false, false]);
  pc.asked = 0;
  slots[2].data = [72, 4, 1];
  assert.deepEqual(short(pc.look(4).mouse), ['Logitech G502 X', 72, true, false]); // a minute later
  assert.ok(pc.asked <= 2, 'known places are not searched again: ' + pc.asked);
  slots[2].away = true;
  assert.deepEqual(short(pc.look(4).mouse), ['Logitech G502 X', 72, false, true]);
});
test('Logitech: the other ways to tell the charge', () => {
  const one = (feature, data) => short(computer([receiver({ 1: { name: 'G305', type: 3, feature, data } })]).look().mouse);
  assert.deepEqual(one(0x1004, [0, 2, 1]), ['Logitech G305', 20, true, false]);
  assert.deepEqual(one(0x1000, [50, 30, 0]), ['Logitech G305', 50, false, false]);
  assert.deepEqual(one(0x1001, [0x0f, 0x00, 0]), ['Logitech G305', 53, false, false]);
  assert.deepEqual(one(0x1001, [0x10, 0x00, 0x80]), ['Logitech G305', 93, true, false]);
  assert.equal(one(0x9999, []), null); // a mouse without a battery
});
test('Logitech: older mice by registers', () => {
  const old = (registers, kind) => short(computer([receiver({ 2: { old: registers, name: 'MX Revolution', kind } }, 0xc52b)]).look().mouse);
  assert.deepEqual(old({ 0x0d: [50, 0, 0x30] }), ['Logitech MX Revolution', 50, false, false]);
  assert.deepEqual(old({ 0x07: [3, 0x21, 0] }), ['Logitech MX Revolution', 20, true, false]);
  assert.equal(old({ 0x0d: [50, 0, 0x30] }, 1), null); // a keyboard
});
test('Logitech: a receiver with nothing behind it is left alone after a while', () => {
  const pc = computer([receiver({})]);
  pc.look(6);
  pc.asked = 0;
  pc.look(9); // three minutes
  assert.ok(pc.asked <= 24, 'asked ' + pc.asked + ' times');
});
test('Logitech: names', () => {
  assert.equal(logitech.nameOf('Wireless Mouse MX Master 3'), 'Logitech MX Master 3');
  assert.equal(logitech.nameOf('PRO X SUPERLIGHT'), 'Logitech PRO X SUPERLIGHT');
});

// ---- Those that speak by themselves
test('Attack Shark: only listened to', () => {
  const d = device(0x1d57, 0xfa60, [[1, 2], [0x0a, 0]], () => assert.fail('something was sent'));
  const pc = computer([d]);
  const say = (...frames) => pc.queue(d.channels[1].path).push(...frames.map(hex));
  assert.equal(pc.look().mouse, null);
  say('03 55 40 01 64'); // one lone 100 %
  assert.equal(pc.look().mouse, null);
  say('03 55 01 00 00', '03 55 40 01 4d', '03 55 40 03 4d');
  assert.deepEqual(short(pc.look().mouse), ['Attack Shark', 77, true, false]);
  assert.deepEqual(short(pc.look(4).mouse), ['Attack Shark', 77, false, true]);
  pc.devices = [];
  pc.look();
  assert.equal(pc.opened, 0);
});
test('Glorious Model O 2, MSI GM41: their messages', () => {
  const o2 = device(0x093a, 0x822d, [[0xff00, 0xff00]], () => {});
  let pc = computer([o2]);
  pc.look();
  pc.queue(o2.channels[0].path).push(hex('06 fb 37 00'));
  assert.deepEqual(short(pc.look().mouse), ['Glorious Model O 2 Wireless', 55, false, false]);
  const gm41 = device(0x0db0, 0x0d4c, [[0xff10, 6]], () => {});
  pc = computer([gm41]);
  pc.look();
  pc.queue(gm41.channels[0].path).push([0xa0, 1850 & 0xff, 1850 >> 8, 0]);
  assert.deepEqual(short(pc.look().mouse), ['MSI GM41 Wireless', 50, false, false]);
});

// ---- Bluetooth
test('Bluetooth: a headset and a mouse, not a speaker, a phone or a keyboard', () => {
  const p = (name, o = {}) => ({ name, ...o });
  const all = {
    'BTHENUM\\DEV_AABBCCDDEEFF\\1': p('WH-1000XM5', { bluetoothClass: 0x240418, connected: 1 }),
    'BTHENUM\\{0000111E-0000-1000-8000-00805F9B34FB}_VID\\7&1&0&AABBCCDDEEFF_C00000000': p('Hands-Free', { battery: 70 }),
    'BTHENUM\\DEV_112233445566\\1': p('JBL Flip', { bluetoothClass: 0x240414, battery: 60, connected: 1 }),
    'BTHENUM\\DEV_665544332211\\1': p('Phone', { bluetoothClass: 0x5a020c, battery: 50, connected: 1 }),
    'BTHLE\\DEV_A1A2A3A4A5A6\\1': p('MX Master 3', { battery: 45, connected: 0, container: 'm' }),
    'BTHLE\\DEV_B1B2B3B4B5B6\\1': p('MX Keys', { battery: 45, connected: 1, container: 'k' }),
    'HID\\mouse': p('HID mouse', { container: 'm' }), 'HID\\keys': p('HID mouse', { container: 'k' }),
  };
  const list = bluetooth.list({
    ofBus: (bus) => Object.keys(all).filter((id) => id.startsWith(bus + '\\')),
    ofClass: () => ['HID\\mouse', 'HID\\keys'],
    container: (id) => all[id].container,
    text: (id) => all[id].name,
    property(id, what) {
      const v = all[id][what];
      if (v === undefined) return null;
      if (what !== 'bluetoothClass') return Buffer.from([v]);
      const b = Buffer.alloc(4); b.writeUInt32LE(v); return b;
    },
  });
  assert.deepEqual(list.map((d) => [d.id, d.kind, d.name, d.level, d.off]),
    [['bt:aabbccddeeff', 'headset', 'WH-1000XM5', 70, false], ['bt:a1a2a3a4a5a6', 'mouse', 'MX Master 3', 45, true]]);
});
test('Bluetooth: paired but away is not shown, unless it was shown before', () => {
  const away = { id: 'bt:1', kind: 'headset', name: 'WH-1000XM5', level: 70, charging: false, off: true };
  let pc = computer([]);
  pc.bt = [away];
  assert.equal(pc.look().headset, null);
  pc = computer([], { headset: { id: 'bt:1', name: 'WH-1000XM5', level: 70 } });
  pc.bt = [away];
  assert.deepEqual(short(pc.look().headset), ['WH-1000XM5', 70, false, true]);
  pc.bt = [{ ...away, off: false, level: 69 }];
  assert.deepEqual(short(pc.look().headset), ['WH-1000XM5', 69, false, false]);
  pc.bt = [];
  assert.notEqual(pc.look().headset, null);
  assert.equal(pc.look(6).headset, null);
});

// ---- What is shown, and for how long
test('asleep when the shell starts: the charge saved last time', () => {
  for (const id of [undefined, 'same']) {
    const d = vxe({ awake: false });
    const pc = computer([d], { mouse: { ...(id && { id: d.id }), name: id ? 'old name' : 'VXE R1 SE+', level: 60 } });
    assert.deepEqual(short(pc.look().mouse), ['VXE R1 SE+', 60, false, true]);
  }
  assert.equal(computer([vxe({ awake: false })], { mouse: { name: 'Another', level: 60 } }).look().mouse, null);
  assert.equal(computer([vxe({ awake: false })], { mouse: { name: 'VXE R1 SE+', level: 'x' } }).look().mouse, null);
  assert.equal(computer([vxe({ awake: false })]).look(3).mouse, null);
  assert.equal(computer([], { mouse: { name: 'VXE R1 SE+', level: 60 } }).look().mouse, null);
});
test('a receiver missed for a moment stays; one pulled out goes, and comes back', () => {
  const m = { awake: true, level: 80 };
  const d = vxe(m);
  const pc = computer([d]);
  pc.look();
  pc.devices = [];
  assert.deepEqual(short(pc.look(2).mouse), ['VXE R1 SE+', 80, false, false]);
  pc.devices = [d];
  pc.busy = true; // the maker's own program holds it
  assert.deepEqual(short(pc.look(5).mouse), ['VXE R1 SE+', 80, false, false]);
  pc.busy = false;
  pc.devices = [];
  assert.equal(pc.look(4).mouse, null);
  m.awake = false;
  pc.devices = [d];
  assert.deepEqual(short(pc.look().mouse), ['VXE R1 SE+', 80, false, true]);
});
test('a receiver that stops answering: asleep after three times, not at once', () => {
  const m = { awake: true, level: 80 };
  const pc = computer([vxe(m)]);
  pc.look();
  m.mute = true;
  assert.equal(pc.look(2).mouse.off, false);
  assert.equal(pc.look(3).mouse.off, true);
});
test('two mice: the awake one is shown, and the bar does not jump between two awake', () => {
  const a = { awake: true, level: 80 }, b = { raw: 128 };
  const pc = computer([vxe(a), razerMouse(b)]);
  const first = pc.look().mouse.name;
  for (let i = 0; i < 10; i++) assert.equal(pc.look().mouse.name, first);
  a.awake = false;
  b.status = 2;
  assert.equal(pc.look(4).mouse.name, 'Razer Viper V2 Pro');
});
test('unknown devices and keyboards are left alone', () => {
  const no = () => assert.fail('something was sent');
  const pc = computer([
    device(0x258a, 0x010c, [[1, 6], [0xff00, 1, 1], [1, 2, 1]], no, 'Gaming Keyboard'),
    device(0x3554, 0xfa09, [[0xff02, 2], [0xff04, 2]], no), device(0x373b, 0x9999, [[0xff02, 2], [0xff04, 2]], no, 'ATK keyboard'),
    device(0x1038, 0x0001, [[0xffc0, 1, 3]], no), device(0x3151, 0x4026, [[0xffff, 1], [0xffff, 2]], no, 'Wireless Keyboard'),
  ]);
  assert.deepEqual(pc.look(3), { mouse: null, headset: null });
});
test('a failure with one device leaves the others working, and is said once', () => {
  const pc = computer([device(0x3142, 0x00c3, [[0xff90, 1]], () => { throw new Error('broken'); }), vxe({ awake: true, level: 80 })]);
  for (let i = 0; i < 4; i++) pc.next();
  assert.equal(pc.errors.length, 1);
  pc.errors.length = 0;
  assert.equal(pc.look().mouse.level, 80);
});

test('the list itself', () => {
  for (const m of models.MODELS) {
    assert.ok(m.steps.length && (m.kind === 'mouse' || m.kind === 'headset'));
    for (const s of [...m.steps, ...(m.other || [])]) assert.ok(s.quiet || typeof s.parse === 'function', m.name);
    assert.ok(VENDORS.has(m.vid));
  }
  const seen = new Set();
  for (const m of models.MODELS.filter((x) => x.pids && !x.product)) {
    for (const pid of m.pids) {
      const key = m.vid + ':' + pid;
      assert.ok(Number.isInteger(pid) && !seen.has(key), m.name + ' ' + pid.toString(16) + ' is there twice');
      seen.add(key);
    }
  }
  assert.equal(DRIVERS.length, 5);
});

test('low charge is said once, and the id is saved', () => {
  const saved = {};
  const low = (level, o = {}) => battery.update(saved, { mouse: { id: 'x', name: 'M', level, charging: false, off: false, ...o }, headset: null }).devices.length;
  assert.equal(low(40), 0);
  assert.deepEqual(saved.mouse, { id: 'x', name: 'M', level: 40 });
  assert.equal(low(15), 1);
  assert.equal(low(14), 0);
  assert.equal(low(60, { charging: true }), 0);
  assert.equal(low(12), 1);
});
