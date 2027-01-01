// The header a recording gets once it is over (mp4-finish.js), on a small made-up fragmented MP4.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { finish, withRoom } = require('../src/mp4-finish');

const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const box = (type, ...parts) => { const b = Buffer.concat(parts); return Buffer.concat([u32(b.length + 8), Buffer.from(type, 'latin1'), b]); };
const zeros = (n) => Buffer.alloc(n);

// One video track, 1000 units a second, frames of 100; the header says 200 long, as Chromium's does.
const ftyp = box('ftyp', Buffer.from('isom'), u32(512));
const moov = box('moov',
  box('mvhd', u32(0, 0, 0, 1000, 0), zeros(80)),
  box('trak', box('tkhd', u32(0, 0, 0, 1, 0, 200), zeros(60)),
    box('mdia', box('mdhd', u32(0, 0, 0, 1000, 200, 0)), box('hdlr', zeros(24)),
      box('minf', box('vmhd', zeros(12)), box('stbl', box('stts', u32(0, 0)), box('stsd', u32(0, 0)))))),
  box('mvex', box('trex', u32(0, 1, 1, 100, 0, 0x10000))));
function piece(time, frames) {
  const make = (offset) => box('moof', box('mfhd', u32(0, 1)), box('traf', box('tfhd', u32(0x20000, 1)), box('tfdt', u32(0, time)),
    box('trun', u32(0x205, frames.length, offset, 0x2000000), ...frames.map((f) => u32(f.length)))));
  return Buffer.concat([make(make(0).length + 8), box('mdat', ...frames.map((f) => Buffer.from(f)))]);
}
const top = (b) => { const out = []; for (let at = 0; at < b.length; at += b.readUInt32BE(at)) out.push(b.toString('latin1', at + 4, at + 8)); return out; };
const field = (b, type, i) => b.readUInt32BE(b.indexOf(type, 0, 'latin1') + 4 + i * 4);

async function made(parts) {
  const file = path.join(os.tmpdir(), `gnomish-rec-${process.pid}-${Math.random().toString(36).slice(2)}.mp4`);
  fs.writeFileSync(file, Buffer.concat(parts));
  try { return { seconds: await finish(file), again: await finish(file), data: fs.readFileSync(file) }; } finally { fs.rmSync(file, { force: true }); }
}

test('a recording tells its whole length, and its frames are found', async () => {
  const { seconds, again, data } = await made([...withRoom(Buffer.concat([ftyp, moov])), piece(0, ['aa', 'bbb']), piece(200, ['c', 'dddd', 'ee'])]);
  assert.equal(seconds, 0.5);
  assert.equal(again, null, 'nothing left to do');
  assert.deepEqual(top(data), ['ftyp', 'moov', 'free', 'free', 'free', 'mdat', 'free', 'mdat'], 'the header is in front, the pieces are gone');
  assert.equal(field(data, 'mvhd', 4), 500);
  assert.equal(field(data, 'mdhd', 4), 500);
  assert.equal(field(data, 'tkhd', 5), 500);
  assert.deepEqual([1, 2, 3].map((i) => field(data, 'stts', i)), [1, 5, 100]);
  assert.deepEqual([1, 2, 3].map((i) => field(data, 'stss', i)), [2, 1, 3], 'where one can jump to');
  assert.deepEqual([3, 4, 5, 6, 7].map((i) => field(data, 'stsz', i)), [2, 3, 1, 4, 2]);
  assert.equal(data.toString('latin1', field(data, 'stco', 2), field(data, 'stco', 2) + 5), 'aabbb');
  assert.equal(data.toString('latin1', field(data, 'stco', 3), field(data, 'stco', 3) + 7), 'cddddee');
});

// As much of Electron as the recorder needs to start.
test('a recording cut off by a restart is finished at the next start', async () => {
  const Module = require('module'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gnomish-cut-')), load = Module._load;
  const file = path.join(dir, 'cut.mp4'), note = path.join(dir, 'recording.txt');
  fs.writeFileSync(file, Buffer.concat([...withRoom(Buffer.concat([ftyp, moov])), piece(0, ['aa', 'bbb']), piece(200, ['c'])]));
  fs.writeFileSync(note, file);
  Module._load = function (name, ...rest) { return name === 'electron' ? { app: { getPath: () => dir, getLocale: () => 'en' }, ipcMain: { on() {}, handle() {} } } : load.call(this, name, ...rest); };
  try {
    const recorder = require('../src/recorder');
    recorder.init('', () => {});
    for (let i = 0; i < 200 && fs.existsSync(note); i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(fs.existsSync(note), false, 'done, and forgotten');
    assert.equal(field(fs.readFileSync(file), 'mvhd', 4), 300);
    assert.equal(recorder.busy(), false);
  } finally { Module._load = load; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a recording without room in front, or cut off, is finished as well', async () => {
  const whole = piece(200, ['c', 'dddd', 'ee']);
  const { seconds, data } = await made([ftyp, moov, piece(0, ['aa', 'bbb']), whole.subarray(0, whole.length - 3)]);
  assert.equal(seconds, 0.3, 'only the frames that are there');
  assert.equal(field(data, 'stsz', 2), 3);
});
