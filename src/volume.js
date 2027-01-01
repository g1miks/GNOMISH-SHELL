// System master volume of the default playback device, and which device that is (speakers,
// headphones...), through the Windows Core Audio COM interfaces (IMMDeviceEnumerator -> IMMDevice ->
// IAudioEndpointVolume), called from koffi.
// Everything runs on the calling thread; every function returns null / false if audio is unavailable.
const koffi = require('koffi');
const { threadId, isMainThread } = require('worker_threads');
const { tr } = require('./i18n');

// koffi's type names are shared by all threads of the process, and audio-worker.js loads this file as well.
const N = isMainThread ? '' : '_t' + threadId;

const ole32 = koffi.load('ole32.dll');
const GUID = koffi.struct('GUID' + N, { Data1: 'uint32', Data2: 'uint16', Data3: 'uint16', Data4: koffi.array('uint8', 8) });
const CoInitializeEx = ole32.func('int32 __stdcall CoInitializeEx(void *reserved, uint32 flags)');
const CoCreateInstance = ole32.func(`int32 __stdcall CoCreateInstance(GUID${N} *clsid, void *outer, uint32 ctx, GUID${N} *iid, _Out_ void **out)`);

function guid(s) {
  const h = s.replace(/[{}-]/g, '');
  const b = Buffer.from(h.slice(16), 'hex');
  return { Data1: parseInt(h.slice(0, 8), 16), Data2: parseInt(h.slice(8, 12), 16), Data3: parseInt(h.slice(12, 16), 16), Data4: [...b] };
}
const CLSID_MMDeviceEnumerator = guid('BCDE0395-E52F-467C-8E3D-C4579291692E');
const IID_IMMDeviceEnumerator = guid('A95664D2-9614-4F35-A746-DE8DB63617E6');
const IID_IAudioEndpointVolume = guid('5CDF2C82-841E-4546-9722-0CF74078229A');
// Windows has no public call that changes the default device. This interface is the one its own sound
// settings use (and every audio switcher); unchanged since Windows 7.
const CLSID_PolicyConfigClient = guid('870AF99C-171D-4F9E-AF0D-E63DF40C2BC9');
const IID_IPolicyConfig = guid('F8679F50-850A-41CF-9C72-430F290290C8');
const CLSCTX_ALL = 23;
const CoTaskMemFree = ole32.func('void __stdcall CoTaskMemFree(void *p)');
const PropVariantClear = ole32.func('int32 __stdcall PropVariantClear(void *pv)');
const PROPERTYKEY = koffi.struct('PROPERTYKEY' + N, { fmtid: GUID, pid: 'uint32' });
const PKEY_DeviceDesc = { fmtid: guid('A45C254E-DF1C-4EFD-8020-67D146A850E0'), pid: 2 };         // "Speakers"
const PKEY_InterfaceName = { fmtid: guid('026E516E-B814-414B-83CD-856D6FEF4822'), pid: 2 };      // "Realtek(R) Audio"
const PKEY_FormFactor = { fmtid: guid('1DA5D803-D492-4EDD-8C23-E0C0FFEE7F0E'), pid: 0 };

// Method pointers of a COM object are read from its vtable and called as plain functions.
const proto = (text) => koffi.proto(text);
const PROTOS = {
  release: proto(`uint32 __stdcall Release${N}(void *self)`),
  getDefaultEndpoint: proto(`int32 __stdcall GetDefaultAudioEndpoint${N}(void *self, int32 flow, int32 role, _Out_ void **dev)`),
  activate: proto(`int32 __stdcall Activate${N}(void *self, GUID${N} *iid, uint32 ctx, void *params, _Out_ void **out)`),
  setScalar: proto(`int32 __stdcall SetMasterVolumeLevelScalar${N}(void *self, float level, void *ctx)`),
  getScalar: proto(`int32 __stdcall GetMasterVolumeLevelScalar${N}(void *self, _Out_ float *level)`),
  setMute: proto(`int32 __stdcall SetMute${N}(void *self, int32 mute, void *ctx)`),
  enumEndpoints: proto(`int32 __stdcall EnumAudioEndpoints${N}(void *self, int32 flow, uint32 states, _Out_ void **list)`),
  getCount: proto(`int32 __stdcall GetCount${N}(void *self, _Out_ uint32 *n)`),
  item: proto(`int32 __stdcall Item${N}(void *self, uint32 i, _Out_ void **dev)`),
  openStore: proto(`int32 __stdcall OpenPropertyStore${N}(void *self, uint32 access, _Out_ void **store)`),
  getId: proto(`int32 __stdcall GetId${N}(void *self, _Out_ void **id)`),
  getValue: proto(`int32 __stdcall GetValue${N}(void *self, PROPERTYKEY${N} *key, void *pv)`),
  setDefault: proto(`int32 __stdcall SetDefaultEndpoint${N}(void *self, str16 id, int32 role)`),
  getMute: proto(`int32 __stdcall GetMute${N}(void *self, _Out_ int32 *mute)`),
};
// (Making a function of an address is the dear part, and leaves memory behind: done once for each.)
const made = new Map(); // proto -> address -> function
function method(obj, index, proto) {
  const at = koffi.decode(BigInt(koffi.decode(obj, 'uintptr')), index * 8, 'uintptr');
  let known = made.get(proto);
  if (!known) made.set(proto, known = new Map());
  let fn = known.get(at);
  if (!fn) known.set(at, fn = koffi.decode(BigInt(at), proto));
  return fn;
}
const release = (obj) => { try { method(obj, 2, PROTOS.release)(obj); } catch { /* already gone */ } };

let comReady = false;
let endpoint = null;   // IAudioEndpointVolume of the default device
let endpointId = null; // ...and which device that is

function create(clsid, iid) {
  if (!comReady) { CoInitializeEx(null, isMainThread ? 2 : 0 /* apartment threaded, a worker free threaded; "already initialised" results are fine */); comReady = true; }
  const out = [null];
  return CoCreateInstance(clsid, null, CLSCTX_ALL, iid, out) < 0 ? null : out[0];
}
// fn gets the device enumerator / the default playback device; null when there is none.
function withEnumerator(fn) {
  const en = create(CLSID_MMDeviceEnumerator, IID_IMMDeviceEnumerator);
  if (!en) return null;
  try { return fn(en); } finally { release(en); }
}
const PLAYBACK = 0, CAPTURE = 1; // EDataFlow
function withDefaultDevice(en, fn, flow = PLAYBACK) {
  const dev = [null];
  if (method(en, 4, PROTOS.getDefaultEndpoint)(en, flow, 1 /* eMultimedia */, dev) < 0 || !dev[0]) return null;
  try { return fn(dev[0]); } finally { release(dev[0]); }
}
function deviceId(dev) {
  const p = [null];
  if (method(dev, 5, PROTOS.getId)(dev, p) < 0 || !p[0]) return null;
  try { return koffi.decode(p[0], 'char16_t', -1); } finally { CoTaskMemFree(p[0]); }
}
const defaultId = () => withEnumerator((en) => withDefaultDevice(en, deviceId));

function acquire() {
  return withEnumerator((en) => withDefaultDevice(en, (dev) => {
    const vol = [null];
    if (method(dev, 3, PROTOS.activate)(dev, IID_IAudioEndpointVolume, CLSCTX_ALL, null, vol) < 0 || !vol[0]) return null;
    endpointId = deviceId(dev);
    return vol[0];
  }));
}

// When a call fails (the device is gone), it is looked up again once.
function withEndpoint(fn) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (!endpoint) endpoint = acquire();
      if (!endpoint) return null;
      const r = fn(endpoint);
      if (r !== null) return r;
    } catch { /* fall through and re-acquire */ }
    if (endpoint) release(endpoint);
    endpoint = null;
  }
  return null;
}

// -> { level: 0..1, muted: bool } or null
function getVolume() {
  // Another device may be the default one by now (headphones plugged in, chosen in Windows): the old
  // one keeps answering, so the slider would go on moving the volume of something nobody hears.
  if (endpoint) { try { if (defaultId() !== endpointId) release_(); } catch { release_(); } }
  return withEndpoint((e) => {
    const level = [0], muted = [0];
    if (method(e, 9, PROTOS.getScalar)(e, level) < 0) return null;
    if (method(e, 15, PROTOS.getMute)(e, muted) < 0) return null;
    return { level: level[0], muted: !!muted[0] };
  });
}

function setVolume(level) {
  const v = Math.max(0, Math.min(1, Number(level) || 0));
  return !!withEndpoint((e) => (method(e, 7, PROTOS.setScalar)(e, v, null) < 0 ? null : true));
}

function setMuted(muted) {
  return !!withEndpoint((e) => (method(e, 14, PROTOS.setMute)(e, muted ? 1 : 0, null) < 0 ? null : true));
}

// ---- playback devices
function property(store, key) {
  const pv = Buffer.alloc(24); // PROPVARIANT: type at 0, value at 8
  if (method(store, 5, PROTOS.getValue)(store, key, pv) < 0) return null;
  try {
    const vt = pv.readUInt16LE(0);
    if (vt === 19) return pv.readUInt32LE(8);                                            // VT_UI4
    if (vt === 31 && pv.readBigUInt64LE(8)) return koffi.decode(pv, 8, 'str16');         // VT_LPWSTR
    return null;
  } finally { PropVariantClear(pv); }
}
// EndpointFormFactor, as far as it matters for the icon.
const KINDS = { 3: 'headphones', 5: 'headphones', 9: 'display' };

// fn(device) for every device of that kind that can be used now.
function eachDevice(en, flow, fn) {
  const list = [null], n = [0];
  if (method(en, 3, PROTOS.enumEndpoints)(en, flow, 1 /* active */, list) < 0 || !list[0]) return;
  try {
    method(list[0], 3, PROTOS.getCount)(list[0], n);
    for (let i = 0; i < n[0]; i++) {
      const dev = [null];
      if (method(list[0], 4, PROTOS.item)(list[0], i, dev) < 0 || !dev[0]) continue;
      try { fn(dev[0]); } finally { release(dev[0]); }
    }
  } finally { release(list[0]); }
}

// Every playback device (or microphone) that can be used now -> [{ id, name, detail, kind, current }]
function listDevices(flow = PLAYBACK) {
  try {
    return withEnumerator((en) => {
      const now = withDefaultDevice(en, deviceId, flow);
      const out = [];
      eachDevice(en, flow, (dev) => {
        const store = [null];
        const id = deviceId(dev);
        if (!id || method(dev, 4, PROTOS.openStore)(dev, 0 /* read */, store) < 0 || !store[0]) return;
        try {
          const detail = property(store[0], PKEY_InterfaceName) || '';
          const name = property(store[0], PKEY_DeviceDesc) || detail || tr(flow === CAPTURE ? 'microphone' : 'outputDevice');
          const kind = KINDS[property(store[0], PKEY_FormFactor)] || (flow === CAPTURE ? 'mic' : 'speakers');
          out.push({ id, name, detail: detail === name ? '' : detail, kind, current: id === now });
        } finally { release(store[0]); }
      });
      return out;
    }) || [];
  } catch (e) { console.error('audio devices', e.message); return []; }
}

// Makes it the device everything plays on, calls included (as choosing it in Windows does).
function selectDevice(id, flow = PLAYBACK) {
  if (!listDevices(flow).some((d) => d.id === id)) return false; // unplugged meanwhile
  try {
    const pc = create(CLSID_PolicyConfigClient, IID_IPolicyConfig);
    if (!pc) return false;
    try {
      // eConsole, eMultimedia, eCommunications
      return [0, 1, 2].map((role) => method(pc, 13, PROTOS.setDefault)(pc, id, role) >= 0).every(Boolean);
    } finally { release(pc); release_(); }
  } catch (e) { console.error('audio device select', e.message); return false; }
}

function release_() {
  if (endpoint) release(endpoint);
  endpoint = null;
  endpointId = null;
}

module.exports = {
  getVolume, setVolume, setMuted, listDevices, selectDevice, release: release_,
  // for sound-sessions.js
  com: { N, guid, proto, method, release, withEnumerator, withDefaultDevice, eachDevice, deviceId, PROTOS, CLSCTX_ALL, IID_IAudioEndpointVolume, PLAYBACK, CAPTURE },
};
