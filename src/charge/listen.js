// Mice that tell their charge by themselves every now and then and take no question: Attack Shark, Delux, Inphic and
// others on a Beken receiver (every two seconds or so), Glorious Model O 2 / D 2 Wireless (about once a minute), MSI
// GM41. Their channel stays open, so that Windows keeps what comes in between two looks. Nothing is written to them.
const isLevel = (n) => n >= 1 && n <= 100;

const BEKEN = 0x1d57;
const FURY_QUARTERS = { 1: 25, 3: 50, 7: 75, 15: 100 };
// 03 <model> <40, 41> <1 in use, 2 on power, 3 charging> <level>
function beken(f, pid) {
  if (f[0] !== 3) return null;
  if (f[1] === 0 && f[2] === 0x40 && (f[3] & 3) === 3 && f[3] > 0x10) return { level: FURY_QUARTERS[f[3] >> 4] || 100, charging: false };
  if ((f[2] !== 0x40 && f[2] !== 0x41) || f[4] > 100) return null;
  if (pid === 0xfa65 && f[3] === 2) return { level: 100, charging: false };
  const level = f[1] === 0x10 && (pid === 0xfa60 || pid === 0xfa61) && f[4] <= 10 ? f[4] * 10 : f[4]; // X6, R1: in tens
  return isLevel(level) ? { level, charging: f[3] === 3 } : null;
}
const GLORIOUS2 = { 0x822d: 'Model O 2 Wireless', 0x822a: 'Model O 2 Wireless', 0x824d: 'Model D 2 Wireless', 0x824a: 'Model D 2 Wireless', 0x826d: 'Model O 2 Mini Wireless', 0x826a: 'Model O 2 Mini Wireless' };
const KINDS = [
  { vid: BEKEN, pids: { 0xfa60: '', 0xfa61: '', 0xfa55: '', 0xfa65: '', 0x2015: '' }, maker: 'Attack Shark', quietMs: 40000,
    channel: (d) => d.channels.find((c) => c.page === 0x0a) || d.channels.find((c) => c.page !== 1 && c.page !== 0x0c && c.input), parse: beken,
    // As its link comes up a mouse may say "100 %" once, wrongly.
    doubtful: (all) => all.length === 1 && all[0].level === 100 && !all[0].charging },
  { vid: 0x093a, pids: GLORIOUS2, maker: 'Glorious', quietMs: 200000,
    channel: (d) => d.channels.find((c) => c.page === 0xff00 && c.usage === 0xff00),
    parse: (f) => (f[0] === 6 && f[1] === 0xfb && isLevel(f[2]) ? { level: f[2], charging: f[3] !== 0 } : null) },
  { vid: 0x0db0, pids: { 0x0d4c: 'GM41 Wireless', 0x0d4b: 'GM41 Wireless' }, maker: 'MSI', quietMs: 120000,
    channel: (d) => d.channels.find((c) => c.page === 0xff10 && c.usage === 6),
    parse: (f, pid) => (f[0] !== 0xa0 ? null : { level: Math.min(100, Math.max(1, Math.trunc(((f[1] | (f[2] << 8)) - 1693) / 3.14))), charging: pid === 0x0d4b || f[3] > 0 }) },
];

function match(device) {
  const what = KINDS.find((k) => k.vid === device.vid && k.pids[device.pid] !== undefined && k.channel(device));
  return what ? { what, kind: 'mouse', name: (what.maker + ' ' + what.pids[device.pid]).trim(), looksEvery: true } : null;
}

const MOST = 64; // reports Windows may have kept
function read(device, { what }, io, memo) {
  if (!memo.pipe) memo.pipe = io.open(what.channel(device));
  if (!memo.pipe) return null;
  const heard = [];
  for (let i = 0; i < MOST; i++) {
    const f = memo.pipe.read(0);
    if (!f) break;
    const a = what.parse(f, device.pid);
    if (a) heard.push(a);
  }
  const now = io.now();
  if (!memo.since) memo.since = now;
  if (heard.length && !(what.doubtful && what.doubtful(heard))) {
    memo.since = now;
    return heard[heard.length - 1];
  }
  // Nothing for longer than it usually takes: asleep.
  return now - memo.since > what.quietMs ? { off: true } : {};
}
function forget(memo) { if (memo.pipe) { memo.pipe.close(); memo.pipe = null; } }

module.exports = { vendors: [...new Set(KINDS.map((k) => k.vid))], match, read, forget };
