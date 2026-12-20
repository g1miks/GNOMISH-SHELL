// Razer mice: one 90-byte feature report for everything. 0 status, 1 "transaction id" (differs by model),
// 5 length, 6 class, 7 command, 8... the data, 88 all of 2-87 XORed. Class 07, command 80: the charge 0-255,
// command 84: is it charging. The ids are OpenRazer's.
const RAZER = 0x1532;
const LENGTH = 90;
const MICE = new Map([
  [0xff, { 0x1f: 'Naga Epic', 0x24: 'Mamba', 0x25: 'Mamba', 0x32: 'Ouroboros', 0x3e: 'Naga Epic Chroma', 0x3f: 'Naga Epic Chroma', 0x44: 'Mamba', 0x45: 'Mamba', 0x7a: 'Viper Ultimate', 0x7b: 'Viper Ultimate', 0x83: 'Basilisk X HyperSpeed' }],
  [0x3f, { 0x59: 'Lancehead', 0x5a: 'Lancehead', 0x6f: 'Lancehead Wireless', 0x70: 'Lancehead Wireless', 0x72: 'Mamba Wireless', 0x73: 'Mamba Wireless', 0x7c: 'DeathAdder V2 Pro', 0x7d: 'DeathAdder V2 Pro' }],
  [0x1f, {
    0x62: 'Atheris', 0x77: 'Pro Click', 0x80: 'Pro Click', 0x86: 'Basilisk Ultimate', 0x88: 'Basilisk Ultimate', 0x8f: 'Naga Pro', 0x90: 'Naga Pro', 0x94: 'Orochi V2', 0x9a: 'Pro Click Mini',
    0x9c: 'DeathAdder V2 X HyperSpeed', 0x9e: 'Viper Mini SE', 0x9f: 'Viper Mini SE', 0xa4: 'Mouse Dock Pro', 0xa5: 'Viper V2 Pro', 0xa6: 'Viper V2 Pro', 0xa7: 'Naga V2 Pro', 0xa8: 'Naga V2 Pro',
    0xaa: 'Basilisk V3 Pro', 0xab: 'Basilisk V3 Pro', 0xaf: 'Cobra Pro', 0xb0: 'Cobra Pro', 0xb3: 'HyperPolling', 0xb4: 'Naga V2 HyperSpeed', 0xb6: 'DeathAdder V3 Pro', 0xb7: 'DeathAdder V3 Pro',
    0xb8: 'Viper V3 HyperSpeed', 0xb9: 'Basilisk V3 X HyperSpeed', 0xbe: 'DeathAdder V4 Pro', 0xbf: 'DeathAdder V4 Pro', 0xc0: 'Viper V3 Pro', 0xc1: 'Viper V3 Pro', 0xc2: 'DeathAdder V3 Pro', 0xc3: 'DeathAdder V3 Pro',
    0xc4: 'DeathAdder V3 HyperSpeed', 0xc5: 'DeathAdder V3 HyperSpeed', 0xc7: 'Pro Click V2 Vertical', 0xc8: 'Pro Click V2 Vertical', 0xcc: 'Basilisk V3 Pro 35K', 0xcd: 'Basilisk V3 Pro 35K',
    0xd0: 'Pro Click V2', 0xd1: 'Pro Click V2', 0xd3: 'Basilisk Mobile', 0xd4: 'Basilisk Mobile', 0xd6: 'Basilisk V3 Pro 35K', 0xd7: 'Basilisk V3 Pro 35K', 0xda: 'Cobra HyperSpeed', 0xdb: 'Cobra HyperSpeed',
    0xde: 'Viper V3 Pro SE', 0xdf: 'Viper V3 Pro SE', 0xe0: 'Orochi V2', 0xe2: 'Basilisk V4 Pro', 0xe3: 'Basilisk V4 Pro', 0xe5: 'Viper V4 Pro', 0xe6: 'Viper V4 Pro', 0xe7: 'Naga V3 Pro', 0xe8: 'Naga V3 Pro',
    0xea: 'Basilisk V4 HyperSpeed', 0xeb: 'Basilisk V4 HyperSpeed',
  }],
]);

// The report lives on one of the device's channels, often the mouse's own one, which Windows opens only
// without reading and writing: enough for a feature report.
const channels = (device) => device.channels.filter((c) => c.feature === LENGTH + 1)
  .sort((a, b) => a.mi - b.mi || (b.page === 1 && b.usage === 2) - (a.page === 1 && a.usage === 2));
function match(device) {
  if (device.vid !== RAZER || !channels(device).length) return null;
  for (const [transaction, names] of MICE) if (names[device.pid]) return { transaction, kind: 'mouse', name: 'Razer ' + names[device.pid] };
  return null;
}

function question(transaction, command) {
  const r = new Array(LENGTH).fill(0);
  r[1] = transaction;
  r[5] = 2;
  r[6] = 7;
  r[7] = command;
  r[88] = r.slice(2, 88).reduce((x, b) => x ^ b, 0);
  return r;
}
// -> the data; null: this is not the channel; 'away': the receiver does not reach the mouse; 'silent'.
const BUSY = 1, DONE = 2, FAILED = 3, TIMEOUT = 4;
function ask(pipe, transaction, command, io) {
  for (let sent = 0; sent < 3; sent++) {
    if (!pipe.setFeature([0, ...question(transaction, command)])) return null;
    for (let i = 0; i < 8; i++) {
      io.sleep(40);
      const r = pipe.getFeature(0);
      if (!r) return null;
      const a = r.slice(1);
      if (a[0] === BUSY || a[0] === 0) continue;
      if (a[6] !== 7 || a[7] !== command || a[0] === FAILED) break; // Razer's own program asked in between: once more
      if (a[0] === DONE) return a.slice(8);
      return a[0] === TIMEOUT ? 'away' : null; // "not supported"
    }
  }
  return 'silent';
}

function read(device, { transaction }, io, memo) {
  let silent = false;
  const all = channels(device);
  const known = all.find((c) => c.path === memo.path);
  for (const c of known ? [known] : all) {
    const pipe = io.open(c);
    if (!pipe) continue;
    try {
      const level = ask(pipe, transaction, 0x80, io);
      if (level === 'away') return { off: true };
      if (level === 'silent') silent = true;
      if (!Array.isArray(level)) continue;
      memo.path = c.path;
      if (level[1] === 0) return { off: true }; // asleep: the receiver answers with an empty charge
      const charging = ask(pipe, transaction, 0x84, io);
      return { level: Math.max(1, Math.round((level[1] * 100) / 255)), charging: Array.isArray(charging) && charging[1] === 1 };
    } finally { pipe.close(); }
  }
  memo.path = null;
  return silent ? { silent: true } : null;
}

module.exports = { vendors: [RAZER], match, read, question };
