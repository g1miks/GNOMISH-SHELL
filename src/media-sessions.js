// Windows' media sessions (what its own volume flyout shows: browsers, Spotify, players), called from koffi.
// They are WinRT (see winrt.js). Loaded in media-worker.js, never on the shell's main thread.
const koffi = require('koffi');
const { createHash } = require('crypto');
const { com } = require('./volume');
const { pick } = require('./media-pick');
const winrt = require('./winrt');
const { N, guid, proto, method, release } = com;
const { ask, flag, text, using, holding, each, finish, factory, sleep } = winrt;

const shcore = koffi.load('shcore.dll');
const CreateStreamOverRandomAccessStream = shcore.func(`int32 __stdcall CreateStreamOverRandomAccessStream(void *stream, GUID${N} *iid, _Out_ void **out)`);

const SHCreateItemFromParsingName = koffi.load('shell32.dll').func(`int32 __stdcall SHCreateItemFromParsingName(str16 name, void *ctx, GUID${N} *iid, _Out_ void **out)`);
const CoTaskMemFree = koffi.load('ole32.dll').func('void __stdcall CoTaskMemFree(void *p)');

const MANAGER = 'Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager';
const IID_ManagerStatics = guid('2050c4ee-11a0-57de-aed7-c97c70338245');
const IID_IStream = guid('0000000c-0000-0000-C000-000000000046');
const IID_IShellItem = guid('43826D1E-E718-42EE-BC55-A1E261C37BFE');
const P = {
  ...winrt.P,
  name: proto(`int32 __stdcall MName${N}(void *self, int32 form, _Out_ void **out)`),
  double: proto(`int32 __stdcall MDouble${N}(void *self, _Out_ double *n)`),
  raw: proto(`int32 __stdcall MRaw${N}(void *self, void *out)`),
  read: proto(`int32 __stdcall MRead${N}(void *self, void *buf, uint32 size, _Out_ uint32 *got)`),
};
const STATUS = ['closed', 'opened', 'changing', 'stopped', 'playing', 'paused'];
const COVER_MAX = 4 << 20;

// "308046B0AF4A39CB" -> "Firefox": as the Start menu calls it; '' when it is not there.
const names = new Map();
function nameOf(app) {
  if (names.has(app)) return names.get(app);
  const item = [null], out = [null];
  let name = '';
  if (app && SHCreateItemFromParsingName('shell:AppsFolder\\' + app, null, IID_IShellItem, item) >= 0 && item[0]) {
    try {
      if (method(item[0], 5, P.name)(item[0], 0, out) >= 0 && out[0]) {
        name = koffi.decode(out[0], 'char16_t', -1);
        CoTaskMemFree(out[0]);
      }
    } finally { release(item[0]); }
  }
  names.set(app, name);
  return name;
}

let manager = null;
async function getManager() {
  manager ||= await holding(factory(MANAGER, IID_ManagerStatics), (f) => finish(f, 6, P.object));
  return manager;
}
function forget() {
  if (manager) release(manager);
  manager = null;
}

const statusOf = (session) => using(session, 9, (info) => STATUS[ask(info, 7, P.uint)]) || 'closed';
// fn(session, its id) for the one to show; null when there is none
async function withSession(stick, fn) {
  const m = await getManager();
  const all = [];
  try {
    using(m, 7, (list) => each(list, (s) => all.push(s)));
    const seen = all.map((s) => ({ app: text(s, 6), status: statusOf(s) }));
    const current = using(m, 6, (s) => text(s, 6)) || '';
    const i = pick(seen, seen.findIndex((s) => s.app === current), stick);
    return i < 0 ? null : await fn(all[i], seen[i].app);
  } finally { for (const s of all) release(s); }
}

const ticks = (n) => Number(n) / 1e7; // TimeSpan -> seconds
function timeline(session) {
  try {
    return using(session, 8, (t) => {
      const start = ticks(ask(t, 6, P.long));
      const when = Buffer.alloc(16); // DateTimeOffset: 100 ns since 1601, and the zone
      method(t, 11, P.raw)(t, when);
      return {
        duration: Math.max(0, ticks(ask(t, 7, P.long)) - start),
        position: Math.max(0, ticks(ask(t, 10, P.long)) - start),
        updated: Math.max(0, Math.round(Number(when.readBigInt64LE(0)) / 1e4 - 11644473600000)),
      };
    });
  } catch { return null; }
}
async function readCover(props) {
  const ref = ask(props, 15, P.object);
  if (!ref) return null;
  let ras = null;
  const stream = [null];
  try {
    ras = await finish(ref, 6, P.object);
    if (!ras || CreateStreamOverRandomAccessStream(ras, IID_IStream, stream) < 0) return null;
    const parts = [];
    let size = 0;
    for (;;) {
      const buf = Buffer.alloc(65536), got = [0];
      if (method(stream[0], 3, P.read)(stream[0], buf, buf.length, got) < 0 || !got[0]) break;
      parts.push(buf.subarray(0, got[0]));
      size += got[0];
      if (size > COVER_MAX) return null;
    }
    return size ? Buffer.concat(parts) : null;
  } finally {
    if (stream[0]) release(stream[0]);
    if (ras) release(ras);
    release(ref);
  }
}
const typeOf = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : 'image/png');

// The cover is read when the track changes and once more a little later: browsers name the new video
// first and give its picture afterwards.
const COVER_AGAIN_MS = [700, 2500];
let cover = { track: null, key: '', url: null, again: [] };
const lookAtCoverAgain = () => { cover.again = COVER_AGAIN_MS.map((ms) => Date.now() + ms); };
async function coverOf(track, props) {
  const changed = track !== cover.track;
  if (changed) { cover.track = track; lookAtCoverAgain(); }
  if (!changed && !(cover.again[0] <= Date.now())) return;
  if (!changed) cover.again.shift();
  let bytes = null;
  try { bytes = await readCover(props); } catch { /* none, or gone with the track */ }
  const key = bytes ? createHash('sha1').update(bytes).digest('hex') : '';
  if (key === cover.key) return;
  cover.key = key;
  cover.url = bytes ? `data:${typeOf(bytes)};base64,` + bytes.toString('base64') : null;
}

// -> { app, name, title, artist, status, canPrev, canNext, canPlayPause, duration, position, updated, rate, artKey, art } or null
async function state(stick) {
  return withSession(stick, async (session, app) => {
    const props = await finish(session, 7, P.object);
    try {
      const out = { app, name: nameOf(app), title: text(props, 6), artist: text(props, 9) };
      using(session, 9, (info) => {
        out.status = STATUS[ask(info, 7, P.uint)];
        using(info, 6, (c) => {
          out.canPrev = flag(c, 13);
          out.canNext = flag(c, 12);
          out.canPlayPause = flag(c, 16) || flag(c, 6) || flag(c, 7);
        });
        out.rate = using(info, 10, (r) => ask(r, 6, P.double)) || 1;
      });
      Object.assign(out, timeline(session) || { duration: 0, position: 0, updated: 0 });
      await coverOf([app, out.title, out.artist, text(props, 10)].join('|'), props);
      return { ...out, artKey: cover.key, art: cover.url };
    } finally { release(props); }
  });
}

const COMMANDS = { toggle: 20, next: 16, prev: 17 };
// -> the id of the program that got it, or null
async function control(cmd, stick) {
  return withSession(stick, async (session, app) => {
    const before = statusOf(session);
    await finish(session, COMMANDS[cmd], P.byte);
    // The answer comes before the program has done it.
    if (cmd === 'toggle') for (const until = Date.now() + 1000; Date.now() < until && statusOf(session) === before;) await sleep(25);
    return app;
  });
}

module.exports = { state, control, forget, lookAtCoverAgain };
