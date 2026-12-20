// Mice on a CompX receiver: VXE, ATK, VGN, Pulsar, Redragon, Scyrox, DAREU, HATOR, Endgame Gear, AJAZZ and more.
// 17-byte reports, id 8: [1] the question (3: is the mouse there, 4: its charge), [16] a checksum. The answer:
// [6] yes/no or the level, [7] 1 charging, [8-9] millivolts. Checked on a VXE R1 SE+.
const compxFrame = (command) => {
  const f = new Array(17).fill(0);
  f[0] = 8;
  f[1] = command;
  f[16] = (0x55 - f[0] - f[1]) & 0xff;
  return f;
};
const ONLINE = 3, CHARGE = 4;
const ANSWER_MS = 500;

const NAMES = { '373b:1085': 'VXE R1 SE+' };
const BRANDS = { 0x373b: 'ATK', 0x260d: 'DAREU', 0x379a: 'HATOR', 0x391d: 'VGN', 0x3710: 'Pulsar', 0x33e4: 'G-Wolves', 0x3367: 'Endgame Gear', 0x35bb: 'HECATE' };
// These makers have devices with other protocols too: theirs is this one only if both channels of the chip are there.
const BY_LAYOUT = new Set([0x373b, 0x25a7, 0x260d, 0x379a]);
const BY_ID = new Set(['3710:5406', '3710:3414', '3710:3510', '3710:3527', '3710:5504', '3710:7507', '33e4:3854', '3367:1961', '14a5:c009', '14a5:c010', '35bb:d3fb',
  ...['1005', '1a05', '101d', '1a1a', '1032', '102d', '1034', '1a2f', '1035', '1a30', '1036', '1a31', '1038', '1a32', '1039', '1a33'].map((p) => '391d:' + p)]);
// Keyboards on the same chip, and a receiver that answers with something else.
const NOT_MICE = new Set(['3554:fa09', '3554:fa0a', '3554:fc0a', '379a:a006', '379a:0921', '25a7:2420', '260d:0042', '260d:0037', '373b:11ff']);
const KEYBOARD = /keyboard|\bkb\b/i;
// Their makers' programs take the level from the voltage, 5 % a step.
const BY_VOLTAGE = new Set(['3554:f54c', '3554:f54f', '3554:f54d', '3554:f517', '3554:f5f4', '3554:f5f7', '3554:f515', '3554:f5f6']);
const VOLTS = [3050, 3420, 3480, 3540, 3600, 3660, 3720, 3760, 3800, 3840, 3880, 3920, 3940, 3960, 3980, 4000, 4020, 4040, 4060, 4080, 4110];
// Tell the level as 0-10.
const IN_TENS = new Set(['25a7:fa3f', '25a7:fa07', '25a7:fa08', '25a7:fa4a']);

const hex = (n) => n.toString(16).padStart(4, '0');
const idOf = (d) => hex(d.vid) + ':' + hex(d.pid);
const commandChannel = (d) => d.channels.find((c) => c.page === 0xff02 && c.usage === 2);
const answerChannel = (d) => d.channels.find((c) => c.page === 0xff01 && c.input > 0);

// What a receiver calls itself says the model only now and then ("VXE Mouse 1K Dongle", "2.4G Receiver").
function nameOf(d) {
  if (NAMES[idOf(d)]) return NAMES[idOf(d)];
  const own = d.product.replace(/2\.4\s*g(hz)?|\b(wireless|receiver|dongle|usb|nano|device|compx|\d+k)\b/gi, ' ').replace(/[\s_-]+/g, ' ').trim();
  return /[a-z]{2,}.*\d|\d.*[a-z]{2,}/i.test(own) ? own : BRANDS[d.vid] || '';
}
function match(d) {
  const id = idOf(d);
  if (NOT_MICE.has(id) || KEYBOARD.test(d.product) || !commandChannel(d)) return null;
  const ours = d.vid === 0x3554 || BY_ID.has(id)
    || (BY_LAYOUT.has(d.vid) && d.channels.some((c) => c.page === 0xff04 && c.usage === 2))
    || (d.vid === 0x25a7 && !!answerChannel(d));
  return ours ? { kind: 'mouse', name: nameOf(d), looksEvery: true } : null;
}

const parseOnline = (f) => ((f[0] === 8 || f[0] === 9) && f[1] === ONLINE && f[6] <= 1 ? { off: f[6] !== 1 } : null);
function levelByVoltage(mv, charging) {
  const step = VOLTS.findIndex((top) => mv < top);
  if (step === 0) return null;
  if (step < 0) return charging ? 99 : 100;
  return Math.max(1, Math.round(5 * (step - 1) + ((mv - VOLTS[step - 1]) * 5) / (VOLTS[step] - VOLTS[step - 1])));
}
function parseCharge(f, id) {
  if ((f[0] !== 8 && f[0] !== 9) || f[1] !== CHARGE) return null;
  // Report 9: the top bit of the level says "charging" too, and the level may be 0-10, which [5] or [4] tells.
  let level = f[0] === 9 ? f[6] & 0x7f : f[6];
  let charging = f[7] === 1 || (id.startsWith('260d:') && f[7] === 2);
  if (f[0] === 9) charging = !!f[7] || (f[6] & 0x80) !== 0;
  if (level <= 10 && (IN_TENS.has(id) || (f[0] === 9 && (f[5] === 1 || f[4] === 0x0a)))) level *= 10;
  if (level < 1 || level > 100) return null; // 0: "not known yet"
  if (f[0] === 8 && (id.startsWith('3710:') || BY_VOLTAGE.has(id))) level = levelByVoltage((f[8] << 8) | f[9], charging) || level;
  return { level, charging };
}

// Three kinds of receivers: the answer comes on the same channel; on a second one (report 9); or is read back
// as a feature report. The lengths of the reports tell which.
function asker(device, io) {
  const command = commandChannel(device);
  const second = !command.input && answerChannel(device);
  const pipe = io.open(command);
  const from = second ? io.open(second) : pipe;
  if (!pipe || !from) { if (pipe) pipe.close(); return null; }
  return {
    ask(question, parse) { // -> null: could not be sent; { silent }; what parse gives
      const f = compxFrame(question);
      if (!command.input && !second) {
        if (!pipe.setFeature(f)) return null;
        for (let i = 0; i < 4; i++) {
          io.sleep(150);
          const r = pipe.getFeature(8);
          const a = r && !f.every((b, n) => r[n] === b) && parse(r); // our own question read back is no answer
          if (a) return a;
        }
        return { silent: true };
      }
      const sent = second && command.feature ? pipe.setFeature(f) || pipe.write(f) : pipe.write(f);
      return sent ? io.answer(from, ANSWER_MS, parse) || { silent: true } : null;
    },
    close() { if (from !== pipe) from.close(); pipe.close(); },
  };
}
// chargeDue false: only look whether the mouse is awake. The receiver answers that itself; the mouse is asked
// for its charge only while it is.
function read(device, found, io, memo, chargeDue) {
  const a = asker(device, io);
  if (!a) return null;
  try {
    const online = a.ask(ONLINE, parseOnline);
    if (!online) return null;
    if (online.off) return { off: true };
    if (!chargeDue && !online.silent) return {};
    const charge = a.ask(CHARGE, (f) => parseCharge(f, idOf(device)));
    if (charge && charge.silent && !online.silent) return {}; // awake, but did not tell
    return charge;
  } finally { a.close(); }
}

module.exports = { vendors: [0x3554, ...BY_LAYOUT, ...new Set([...BY_ID].map((id) => parseInt(id, 16)))], match, read, compxFrame, parseCharge, nameOf };
