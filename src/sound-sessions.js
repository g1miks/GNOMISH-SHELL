// Who plays and who listens: the sound sessions Windows keeps for every program. From them come the
// volume of each program, and whether some program is using the microphone right now.
// Loaded in audio-worker.js, not on the shell's main thread: a look at all devices takes some milliseconds.
const koffi = require('koffi');
const { listDevices, selectDevice, com } = require('./volume');
const { tr } = require('./i18n');
const { N, guid, proto, method, release, withEnumerator, withDefaultDevice, eachDevice, deviceId, PROTOS, CLSCTX_ALL, IID_IAudioEndpointVolume, PLAYBACK, CAPTURE } = com;

const IID_IAudioSessionManager2 = guid('77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F');
const IID_IAudioSessionControl2 = guid('BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D');
const IID_IAudioMeterInformation = guid('C02216F6-8C67-4B5B-9D00-D008E73E0064');
const IID_ISimpleAudioVolume = guid('87CE5498-68D6-44E5-9215-6DA47EF883D8');
const P = {
  query: proto(`int32 __stdcall QueryInterface${N}(void *self, GUID${N} *iid, _Out_ void **out)`),
  getObject: proto(`int32 __stdcall GetObject${N}(void *self, _Out_ void **out)`),
  getNumber: proto(`int32 __stdcall GetNumber${N}(void *self, _Out_ uint32 *n)`),
  ask: proto(`int32 __stdcall Ask${N}(void *self)`),
};
const ACTIVE = 1, EXPIRED = 2; // AudioSessionState

// ---- the program behind a process id
const kernel32 = koffi.load('kernel32.dll');
const versionDll = koffi.load('version.dll');
const OpenProcess = kernel32.func('intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 flags, void *buf, _Inout_ uint32 *size)');
const GetFileVersionInfoSizeW = versionDll.func('uint32 __stdcall GetFileVersionInfoSizeW(str16 file, void *zero)');
const GetFileVersionInfoW = versionDll.func('bool __stdcall GetFileVersionInfoW(str16 file, uint32 zero, uint32 size, void *data)');
const VerQueryValueW = versionDll.func('bool __stdcall VerQueryValueW(void *data, str16 what, _Out_ void **value, _Out_ uint32 *size)');

function exeOf(pid) {
  const h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
  if (!Number(h)) return null;
  try {
    const buf = Buffer.alloc(65536), n = [32767];
    return QueryFullProcessImageNameW(h, 0, buf, n) ? buf.toString('utf16le', 0, n[0] * 2) : null;
  } finally { CloseHandle(h); }
}
// What the program calls itself ("Firefox", "Counter-Strike 2"), else its file name.
const names = new Map(); // exe -> name
function nameOf(exe) {
  if (names.has(exe)) return names.get(exe);
  let name = '';
  try {
    const size = GetFileVersionInfoSizeW(exe, null);
    const data = Buffer.alloc(size || 1);
    if (size && GetFileVersionInfoW(exe, 0, size, data)) {
      const value = [null], n = [0];
      const langs = ['040904b0', '040904e4', '000004b0'];
      if (VerQueryValueW(data, '\\VarFileInfo\\Translation', value, n) && n[0] >= 4) {
        const [lang, page] = koffi.decode(value[0], 'uint16', 2);
        langs.unshift(lang.toString(16).padStart(4, '0') + page.toString(16).padStart(4, '0'));
      }
      for (const field of ['FileDescription', 'ProductName']) {
        for (const l of langs) {
          if (name || !VerQueryValueW(data, `\\StringFileInfo\\${l}\\${field}`, value, n) || n[0] < 2) continue;
          name = koffi.decode(value[0], 'char16_t', -1).trim();
        }
      }
    }
  } catch { /* unreadable: the file name will do */ }
  if (!name) name = exe.slice(exe.lastIndexOf('\\') + 1).replace(/\.exe$/i, '');
  names.set(exe, name);
  return name;
}

// ---- sessions
function query(obj, iid, fn) {
  const out = [null];
  if (method(obj, 0, P.query)(obj, iid, out) < 0 || !out[0]) return null;
  try { return fn(out[0]); } finally { release(out[0]); }
}
// fn({ state, pid, system }, control) for every session on the device that has not ended.
function eachSession(dev, fn) {
  const mgr = [null], list = [null], n = [0];
  if (method(dev, 3, PROTOS.activate)(dev, IID_IAudioSessionManager2, CLSCTX_ALL, null, mgr) < 0 || !mgr[0]) return;
  try {
    if (method(mgr[0], 5, P.getObject)(mgr[0], list) < 0 || !list[0]) return;
    try {
      method(list[0], 3, PROTOS.getCount)(list[0], n);
      for (let i = 0; i < n[0]; i++) {
        const s = [null];
        if (method(list[0], 4, PROTOS.item)(list[0], i, s) < 0 || !s[0]) continue;
        try {
          const state = [0], pid = [0];
          method(s[0], 3, P.getNumber)(s[0], state);
          if (state[0] === EXPIRED) continue;
          const system = query(s[0], IID_IAudioSessionControl2, (c) => {
            method(c, 14, P.getNumber)(c, pid);
            return method(c, 15, P.ask)(c) === 0;
          });
          fn({ state: state[0], pid: pid[0], system: !!system }, s[0]);
        } finally { release(s[0]); }
      }
    } finally { release(list[0]); }
  } finally { release(mgr[0]); }
}

// ---- volume of each program
const SYSTEM = 'system';
const own = process.execPath.toLowerCase();
// A program often has several sessions (one for each of its processes or devices): they are one entry, by
// the program's file. fn(key, exe, session, volume control)
function eachProgram(fn) {
  withEnumerator((en) => eachDevice(en, PLAYBACK, (dev) => eachSession(dev, (s, control) => {
    const exe = s.system ? null : exeOf(s.pid);
    if (!s.system && (!exe || exe.toLowerCase() === own)) return;
    query(control, IID_ISimpleAudioVolume, (vol) => fn(s.system ? SYSTEM : exe.toLowerCase(), exe, s, vol));
  })));
}
// -> [{ key, name, exe, level, muted, active }], those playing first
function listPrograms() {
  const found = new Map();
  eachProgram((key, exe, s, vol) => {
    const level = [0], muted = [0];
    if (method(vol, 4, PROTOS.getScalar)(vol, level) < 0 || method(vol, 6, PROTOS.getMute)(vol, muted) < 0) return;
    const active = s.state === ACTIVE;
    const p = found.get(key);
    // The session that plays says what the volume is.
    if (p && (p.active || !active)) { p.muted = p.muted && !!muted[0]; return; }
    found.set(key, { key, name: key === SYSTEM ? tr('systemSounds') : nameOf(exe), exe, level: level[0], muted: !!muted[0] && (!p || p.muted), active });
  });
  return [...found.values()].sort((a, b) => (a.key === SYSTEM) - (b.key === SYSTEM) || b.active - a.active || a.name.localeCompare(b.name));
}
// what: { level } and / or { muted }. Windows remembers it for the program, as its own mixer's settings.
function setProgram(wanted, what) {
  let done = false;
  eachProgram((key, _exe, _s, vol) => {
    if (key !== wanted) return;
    if (typeof what.level === 'number') done = method(vol, 3, PROTOS.setScalar)(vol, Math.max(0, Math.min(1, what.level)), null) >= 0 || done;
    if (typeof what.muted === 'boolean') done = method(vol, 5, PROTOS.setMute)(vol, what.muted ? 1 : 0, null) >= 0 || done;
  });
  return done;
}

// ---- microphone
function withEndpointVolume(dev, fn) {
  const vol = [null];
  if (method(dev, 3, PROTOS.activate)(dev, IID_IAudioEndpointVolume, CLSCTX_ALL, null, vol) < 0 || !vol[0]) return null;
  try { return fn(vol[0]); } finally { release(vol[0]); }
}
// Programs need not use the microphone chosen in Windows. The one that matters is the one being listened
// to; the chosen one while nobody listens. fn(device, users) for each of those.
function eachMicInQuestion(fn) {
  withEnumerator((en) => {
    const now = withDefaultDevice(en, deviceId, CAPTURE);
    const mics = [];
    eachDevice(en, CAPTURE, (dev) => {
      const users = [];
      eachSession(dev, (s) => { if (s.state === ACTIVE && !s.system && s.pid) users.push(s.pid); });
      mics.push({ id: deviceId(dev), users });
    });
    const used = mics.some((m) => m.users.length);
    eachDevice(en, CAPTURE, (dev) => {
      const m = mics.find((x) => x.id === deviceId(dev));
      if (m && (used ? m.users.length : m.id === now)) fn(dev, m.users);
    });
  });
}
// How loud the microphone is. Windows measures it anyway while a program listens; the shell only asks for
// the number and never opens the microphone itself.
const meters = new Map(); // device id -> IAudioMeterInformation, for those listened to and not muted
let metering = false;
function dropMeter(id) { release(meters.get(id)); meters.delete(id); }
function dropMeters() { for (const id of [...meters.keys()]) dropMeter(id); }
function setMetering(on) { metering = on; if (!on) dropMeters(); }
function meterFor(dev, id) {
  const out = [null];
  if (method(dev, 3, PROTOS.activate)(dev, IID_IAudioMeterInformation, CLSCTX_ALL, null, out) >= 0 && out[0]) meters.set(id, out[0]);
}
// -> the loudest peak since the last question, 0..1; null when there is nothing to measure
function micPeak() {
  let loudest = null;
  for (const [id, meter] of [...meters]) {
    const peak = [0];
    if (method(meter, 3, PROTOS.getScalar)(meter, peak) < 0) dropMeter(id); // unplugged
    else loudest = Math.max(loudest || 0, peak[0]);
  }
  return loudest;
}
// -> { available, muted, users: [program names] }
function micState() {
  const st = { available: false, muted: true, users: [] };
  const measured = new Set();
  eachMicInQuestion((dev, pids) => {
    const muted = [0];
    if (withEndpointVolume(dev, (v) => method(v, 15, PROTOS.getMute)(v, muted)) === null) return;
    st.available = true;
    if (!muted[0]) st.muted = false;
    if (metering && pids.length && !muted[0]) {
      const id = deviceId(dev);
      measured.add(id);
      if (!meters.has(id)) meterFor(dev, id);
    }
    for (const pid of pids) {
      const exe = exeOf(pid);
      const name = exe ? nameOf(exe) : tr('aProgram');
      if (!st.users.includes(name)) st.users.push(name);
    }
  });
  for (const id of [...meters.keys()]) if (!measured.has(id)) dropMeter(id);
  if (!st.available) st.muted = false;
  st.users.sort();
  return st;
}
function setMicMuted(muted) {
  eachMicInQuestion((dev) => withEndpointVolume(dev, (v) => method(v, 14, PROTOS.setMute)(v, muted ? 1 : 0, null)));
  return micState();
}
const listMics = () => listDevices(CAPTURE);
// Muted stays muted with another microphone, and the other way round: what the user sees is one switch.
function selectMic(id) {
  const mute = (value) => withEnumerator((en) => withDefaultDevice(en, (dev) => withEndpointVolume(dev, (v) => {
    const m = [0];
    if (value !== undefined) return method(v, 14, PROTOS.setMute)(v, value ? 1 : 0, null);
    return method(v, 15, PROTOS.getMute)(v, m) < 0 ? null : !!m[0];
  }), CAPTURE));
  const before = mute();
  const ok = selectDevice(id, CAPTURE);
  if (ok && before !== null) mute(before);
  return ok;
}

module.exports = { listPrograms, setProgram, micState, micPeak, setMetering, setMicMuted, listMics, selectMic };
