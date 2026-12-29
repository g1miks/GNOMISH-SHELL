// Makes an ordinary MP4 of a recording once it is over.
//
// Chromium's MediaRecorder writes a fragmented MP4: a header that knows nothing of what follows, then pieces of a
// second or two, each with a list of its own frames. Explorer adds the pieces up; Telegram and others believe
// the header, in which only the length of the first piece stands: 36 seconds were shown as 2.
// Here the lists of all pieces are put together into one proper header. The picture and the sound stay where they
// are in the file (nothing is copied or encoded again), so an hour takes no longer than a minute. The header goes to
// the front, into the room left there (reserve), where a player finds it before the rest has been downloaded; a
// very long one goes to the end. At every step the file can be played, should the computer go off.
const fs = require('fs');

const RESERVE = 1 << 20; // enough for about 20 minutes at 60 frames a second

const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const u32 = (...values) => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4));
  return b;
};

// The boxes in a buffer -> [{ type, at, body, end }]
function boxes(b, from = 0, to = b.length) {
  const out = [];
  for (let at = from; at + 8 <= to;) {
    let size = b.readUInt32BE(at), head = 8;
    if (size === 1) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; }
    if (size < head || at + size > to) break;
    out.push({ type: b.toString('latin1', at + 4, at + 8), at, body: at + head, end: at + size });
    at += size;
  }
  return out;
}
const child = (b, parent, ...path) => {
  let p = parent;
  for (const type of path) { p = p && boxes(b, p.body, p.end).find((x) => x.type === type); }
  return p;
};

// First data of a recording: room for the header after the file type.
function withRoom(first) {
  const [ftyp] = boxes(first);
  if (!ftyp || ftyp.type !== 'ftyp') return [first];
  const room = Buffer.alloc(RESERVE);
  room.writeUInt32BE(RESERVE, 0);
  room.write('free', 4, 'latin1');
  return [first.subarray(0, ftyp.end), room, first.subarray(ftyp.end)];
}

// One piece's lists, added to the tracks: a run is a stretch of frames that lie one after the other in the file.
function readPiece(b, start, tracks, fileSize) {
  const moof = boxes(b)[0];
  for (const traf of boxes(b, moof.body, moof.end).filter((x) => x.type === 'traf')) {
    const parts = boxes(b, traf.body, traf.end);
    const tfhd = parts.find((x) => x.type === 'tfhd');
    const track = tfhd && tracks.get(b.readUInt32BE(tfhd.body + 4));
    if (!track) continue;
    const flags = b.readUInt32BE(tfhd.body) & 0xffffff;
    let p = tfhd.body + 8, base = start;
    const usual = { ...track.usual };
    if (flags & 0x1) { base = Number(b.readBigUInt64BE(p)); p += 8; }
    if (flags & 0x2) p += 4;
    if (flags & 0x8) { usual.duration = b.readUInt32BE(p); p += 4; }
    if (flags & 0x10) { usual.size = b.readUInt32BE(p); p += 4; }
    if (flags & 0x20) usual.flags = b.readUInt32BE(p);
    const tfdt = parts.find((x) => x.type === 'tfdt');
    let time = tfdt ? (b[tfdt.body] ? Number(b.readBigUInt64BE(tfdt.body + 4)) : b.readUInt32BE(tfdt.body + 4)) : track.end;
    let offset = base;
    for (const trun of parts.filter((x) => x.type === 'trun')) {
      const has = b.readUInt32BE(trun.body) & 0xffffff;
      const n = b.readUInt32BE(trun.body + 4);
      let q = trun.body + 8, first = null;
      if (has & 0x1) { offset = base + b.readInt32BE(q); q += 4; }
      if (has & 0x4) { first = b.readUInt32BE(q); q += 4; }
      const run = { offset, count: 0 };
      for (let i = 0; i < n; i++) {
        let { duration, size, flags: f } = usual, shift = 0;
        if (has & 0x100) { duration = b.readUInt32BE(q); q += 4; }
        if (has & 0x200) { size = b.readUInt32BE(q); q += 4; }
        if (has & 0x400) { f = b.readUInt32BE(q); q += 4; } else if (i === 0 && first !== null) f = first;
        if (has & 0x800) { shift = b.readInt32BE(q); q += 4; }
        if (offset + size > fileSize) break; // cut off: the computer went off, or the disk was full
        track.times.push(time);
        track.sizes.push(size);
        track.shifts.push(shift);
        if (!(f & 0x10000)) track.keys.push(track.sizes.length);
        time += duration;
        track.end = time;
        offset += size;
        run.count++;
      }
      if (run.count) track.runs.push(run);
    }
  }
}

// [value, value, ...] -> the pairs (how many, value) MP4 keeps
function pairs(values) {
  const out = [];
  for (const v of values) {
    if (out.length && out[out.length - 1] === v) out[out.length - 2]++; else out.push(1, v);
  }
  return Buffer.concat([u32(out.length / 2), bigU32(out)]);
}
// (u32(...values) with hundreds of thousands of them would be too many arguments)
function bigU32(values) {
  const b = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) b.writeInt32BE(values[i] | 0, i * 4);
  return b;
}

function sampleTables(b, stbl, t) {
  const stsd = boxes(b, stbl.body, stbl.end).find((x) => x.type === 'stsd');
  const lengths = t.times.map((at, i) => (i + 1 < t.times.length ? t.times[i + 1] : t.end) - at);
  const out = [b.subarray(stsd.at, stsd.end), box('stts', u32(0), pairs(lengths))];
  if (t.shifts.some(Boolean)) out.push(box('ctts', u32(0x01000000), pairs(t.shifts)));
  if (t.keys.length !== t.sizes.length) out.push(box('stss', u32(0, t.keys.length), bigU32(t.keys)));
  const chunks = [];
  t.runs.forEach((r, i) => { if (!i || t.runs[i - 1].count !== r.count) chunks.push(i + 1, r.count, 1); });
  out.push(box('stsc', u32(0, chunks.length / 3), bigU32(chunks)));
  out.push(box('stsz', u32(0, 0, t.sizes.length), bigU32(t.sizes)));
  if (t.runs[t.runs.length - 1].offset > 0xffffffff) {
    const far = Buffer.alloc(t.runs.length * 8);
    t.runs.forEach((r, i) => far.writeBigUInt64BE(BigInt(r.offset), i * 8));
    out.push(box('co64', u32(0, t.runs.length), far));
  } else out.push(box('stco', u32(0, t.runs.length), bigU32(t.runs.map((r) => r.offset))));
  return box('stbl', ...out);
}

// A copy of a header box with its duration set. at: where that stands, in the short and in the long form.
function withDuration(b, x, [short, long], duration) {
  const c = Buffer.from(b.subarray(x.at, x.end));
  const body = x.body - x.at;
  if (c[body]) c.writeBigUInt64BE(BigInt(duration), body + long); else c.writeUInt32BE(Math.min(duration, 0xffffffff), body + short);
  return c;
}

function header(b, moov, tracks) {
  const mvhd = child(b, moov, 'mvhd');
  const scale = b.readUInt32BE(mvhd.body + (b[mvhd.body] ? 20 : 12));
  let whole = 0;
  const traks = [];
  for (const t of tracks.values()) {
    if (!t.sizes.length) continue;
    const inMovie = (v) => Math.round(v * scale / t.scale);
    const starts = t.times[0], lasts = t.end - starts, total = inMovie(t.end);
    whole = Math.max(whole, total);
    const mdia = child(b, t.trak, 'mdia'), minf = child(b, mdia, 'minf');
    // Began later than the other one: that much of nothing first.
    const edts = starts ? [box('edts', box('elst', u32(0, 2, inMovie(starts), 0xffffffff, 0x10000, inMovie(lasts), 0, 0x10000)))] : [];
    traks.push(box('trak',
      withDuration(b, child(b, t.trak, 'tkhd'), [20, 28], total), ...edts,
      box('mdia', ...boxes(b, mdia.body, mdia.end).map((x) => {
        if (x.type === 'mdhd') return withDuration(b, x, [16, 24], lasts);
        if (x.type !== 'minf') return b.subarray(x.at, x.end);
        return box('minf', ...boxes(b, minf.body, minf.end).map((y) => (y.type === 'stbl' ? sampleTables(b, y, t) : b.subarray(y.at, y.end))));
      }))));
  }
  return traks.length ? { data: box('moov', withDuration(b, mvhd, [16, 24], whole), ...traks), seconds: whole / scale } : null;
}

// -> the length in seconds; null when there was nothing to do (not a fragmented MP4)
async function finish(file) {
  const fd = await fs.promises.open(file, 'r+');
  try {
    const { size: fileSize } = await fd.stat();
    const read = async (at, n) => { const b = Buffer.alloc(n); await fd.read(b, 0, n, at); return b; };
    const pieces = [];
    let room = null, old = null, b = null, tracks = null;
    for (let at = 0; at + 8 <= fileSize;) {
      const h = await read(at, 16);
      const type = h.toString('latin1', 4, 8);
      let size = h.readUInt32BE(0);
      if (size === 1) size = Number(h.readBigUInt64BE(8));
      if (size === 0) size = fileSize - at;
      if (size < 8) break;
      if (type === 'free' && !old) room = { at, size };
      if ((type === 'moov' || type === 'moof') && at + size > fileSize) break;
      if (type === 'moov') {
        old = at;
        b = await read(at, size);
        const moov = boxes(b)[0];
        tracks = new Map();
        for (const trak of boxes(b, moov.body, moov.end).filter((x) => x.type === 'trak')) {
          const tkhd = child(b, trak, 'tkhd'), mdhd = child(b, trak, 'mdia', 'mdhd');
          tracks.set(b.readUInt32BE(tkhd.body + (b[tkhd.body] ? 20 : 12)), {
            trak, scale: b.readUInt32BE(mdhd.body + (b[mdhd.body] ? 20 : 12)),
            usual: { duration: 0, size: 0, flags: 0 }, times: [], sizes: [], shifts: [], keys: [], runs: [], end: 0,
          });
        }
        const mvex = child(b, moov, 'mvex');
        for (const x of mvex ? boxes(b, mvex.body, mvex.end) : []) {
          const t = x.type === 'trex' && tracks.get(b.readUInt32BE(x.body + 4));
          if (t) t.usual = { duration: b.readUInt32BE(x.body + 12), size: b.readUInt32BE(x.body + 16), flags: b.readUInt32BE(x.body + 20) };
        }
      } else if (type === 'moof' && tracks) {
        pieces.push(at);
        readPiece(await read(at, size), at, tracks, fileSize);
      }
      at += size;
    }
    if (!pieces.length) return null;
    const made = header(b, boxes(b)[0], tracks);
    if (!made) return null;
    const { data } = made;
    const left = room ? room.size - data.length : -1;
    if (left === 0 || left >= 8) {
      const rest = Buffer.alloc(left ? 8 : 0);
      if (left) { rest.writeUInt32BE(left, 0); rest.write('free', 4, 'latin1'); }
      await fd.write(Buffer.concat([data, rest]), 0, data.length + rest.length, room.at);
    } else await fd.write(data, 0, data.length, fileSize);
    // What told of the pieces is now nothing but filling.
    for (const at of [old, ...pieces]) await fd.write(Buffer.from('free', 'latin1'), 0, 4, at + 4);
    return made.seconds;
  } finally { await fd.close(); }
}

module.exports = { finish, withRoom };
