// HID devices through Windows itself: which are there, and reports to and from them. Everything waits with a
// time limit, so this runs on the battery worker's thread only.
const koffi = require('koffi');
const devnode = require('./devnode');

const hid = koffi.load('hid.dll');
const setupapi = koffi.load('setupapi.dll');
const kernel32 = koffi.load('kernel32.dll');
const HidD_GetHidGuid = hid.func('void __stdcall HidD_GetHidGuid(_Out_ uint8 *guid)');
const HidD_GetPreparsedData = hid.func('uint8 __stdcall HidD_GetPreparsedData(intptr h, _Out_ void **data)');
const HidD_FreePreparsedData = hid.func('uint8 __stdcall HidD_FreePreparsedData(void *data)');
const HidP_GetCaps = hid.func('int32 __stdcall HidP_GetCaps(void *data, _Out_ uint8 *caps)');
const HidD_GetProductString = hid.func('uint8 __stdcall HidD_GetProductString(intptr h, _Out_ uint8 *text, uint32 size)');
const HidD_SetFeature = hid.func('uint8 __stdcall HidD_SetFeature(intptr h, uint8 *data, uint32 size)');
const HidD_GetFeature = hid.func('uint8 __stdcall HidD_GetFeature(intptr h, _Inout_ uint8 *data, uint32 size)');
const SetupDiGetClassDevsW = setupapi.func('void * __stdcall SetupDiGetClassDevsW(const uint8 *guid, void *enumerator, void *hwnd, uint32 flags)');
const SetupDiEnumDeviceInterfaces = setupapi.func('bool __stdcall SetupDiEnumDeviceInterfaces(void *set, void *info, const uint8 *guid, uint32 index, _Inout_ uint8 *data)');
const SetupDiGetDeviceInterfaceDetailW = setupapi.func('bool __stdcall SetupDiGetDeviceInterfaceDetailW(void *set, const uint8 *data, _Inout_ uint8 *detail, uint32 size, _Out_ uint32 *needed, void *info)');
const SetupDiDestroyDeviceInfoList = setupapi.func('bool __stdcall SetupDiDestroyDeviceInfoList(void *set)');
const CreateFileW = kernel32.func('intptr __stdcall CreateFileW(str16 name, uint32 access, uint32 share, void *sa, uint32 disposition, uint32 flags, void *tmpl)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr h)');
const CreateEventW = kernel32.func('intptr __stdcall CreateEventW(void *sa, bool manual, bool initial, void *name)');
const WaitForSingleObject = kernel32.func('uint32 __stdcall WaitForSingleObject(intptr h, uint32 ms)');
const ReadFile = kernel32.func('bool __stdcall ReadFile(intptr h, void *buf, uint32 size, void *got, void *overlapped)');
const WriteFile = kernel32.func('bool __stdcall WriteFile(intptr h, void *buf, uint32 size, void *written, void *overlapped)');
const GetOverlappedResult = kernel32.func('bool __stdcall GetOverlappedResult(intptr h, void *overlapped, _Out_ uint32 *n, bool wait)');
const CancelIoEx = kernel32.func('bool __stdcall CancelIoEx(intptr h, void *overlapped)');

const GENERIC_READ = 0x80000000, GENERIC_WRITE = 0x40000000;
const WRITE_MS = 500;

const sleep = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

function paths() {
  const DIGCF_PRESENT_DEVICEINTERFACE = 0x12;
  const guid = Buffer.alloc(16);
  HidD_GetHidGuid(guid);
  const set = SetupDiGetClassDevsW(guid, null, null, DIGCF_PRESENT_DEVICEINTERFACE);
  const out = [];
  for (let i = 0; ; i++) {
    const data = Buffer.alloc(32);
    data.writeUInt32LE(32, 0);
    if (!SetupDiEnumDeviceInterfaces(set, null, guid, i, data)) break;
    const detail = Buffer.alloc(1024);
    detail.writeUInt32LE(8, 0); // sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W)
    if (SetupDiGetDeviceInterfaceDetailW(set, data, detail, detail.length, [0], null)) out.push(detail.toString('utf16le', 4).split('\0')[0]);
  }
  SetupDiDestroyDeviceInfoList(set);
  return out;
}

const openFile = (path, access) => {
  const SHARE_READ_WRITE = 3, OPEN_EXISTING = 3, FILE_FLAG_OVERLAPPED = 0x40000000;
  const h = CreateFileW(path, access, SHARE_READ_WRITE, null, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, null);
  return Number(h) === -1 ? null : h;
};

// One collection of a device ("channel" here): its usage, and how long its reports are (the report id is
// counted in). Asking for these needs no right to read or write, so nothing else is disturbed by it.
function channelOf(path) {
  const h = openFile(path, 0);
  if (!h) return null;
  const data = [null];
  try {
    if (!HidD_GetPreparsedData(h, data)) return null;
    const caps = Buffer.alloc(64);
    HidP_GetCaps(data[0], caps);
    const name = Buffer.alloc(254);
    const named = HidD_GetProductString(h, name, name.length);
    const mi = /&mi_([0-9a-f]{2})/i.exec(path);
    return {
      path,
      usage: caps.readUInt16LE(0), page: caps.readUInt16LE(2),
      input: caps.readUInt16LE(4), output: caps.readUInt16LE(6), feature: caps.readUInt16LE(8),
      mi: mi ? parseInt(mi[1], 16) : 0,
      product: named ? name.toString('utf16le').split('\0')[0].trim() : '',
    };
  } finally {
    if (data[0]) HidD_FreePreparsedData(data[0]);
    CloseHandle(h);
  }
}

// Receivers and cables of the makers asked for (vendor ids), each with all its channels. What has been looked
// at once is remembered: later only the list of paths is read again. Bluetooth devices are not here (their
// paths have no "vid_"): Windows tells the charge of those itself.
const looked = new Map(); // path -> { channel, key }
function devices(vendors) {
  const now = paths();
  for (const p of looked.keys()) if (!now.includes(p)) looked.delete(p);
  const found = new Map();
  for (const path of now) {
    const id = /#vid_([0-9a-f]{4})&pid_([0-9a-f]{4})/i.exec(path);
    if (!id) continue;
    const vid = parseInt(id[1], 16), pid = parseInt(id[2], 16);
    if (!vendors.has(vid)) continue;
    let l = looked.get(path);
    if (!l) {
      const channel = channelOf(path);
      if (!channel) continue; // not ready yet: looked at again next time
      // The same container for all parts of one device: tells two receivers of one model apart.
      l = { channel, key: id[1] + ':' + id[2] + ':' + (devnode.container(devnode.idOfPath(path)) || '') };
      looked.set(path, l);
    }
    if (!found.has(l.key)) found.set(l.key, { id: l.key.toLowerCase(), vid, pid, product: '', channels: [] });
    const d = found.get(l.key);
    d.channels.push(l.channel);
    if (!d.product) d.product = l.channel.product;
  }
  return [...found.values()];
}

// One read or write with a time limit. The memory is native: Windows writes into it after the call itself
// has returned. Read -> the bytes; write -> true; null if it did not happen in time.
function transfer(fn, h, size, data, ms) {
  const bytes = koffi.array('uint8', size);
  const buf = koffi.alloc('uint8', size);
  const ov = koffi.alloc('uint8', 32); // OVERLAPPED, hEvent at 24
  const ev = CreateEventW(null, true, false, null);
  try {
    koffi.encode(buf, bytes, Array.from({ length: size }, (_, i) => (data && data[i]) || 0));
    const o = Buffer.alloc(32);
    o.writeBigInt64LE(BigInt(ev), 24);
    koffi.encode(ov, koffi.array('uint8', 32), [...o]);
    fn(h, buf, size, null, ov);
    const n = [0];
    const inTime = WaitForSingleObject(ev, ms) === 0;
    if (!inTime) CancelIoEx(h, ov);
    const ok = GetOverlappedResult(h, ov, n, !inTime) && n[0] > 0; // waits for the cancelling, too
    if (!ok) return null;
    return data ? true : [...koffi.decode(buf, bytes)];
  } finally {
    CloseHandle(ev);
    koffi.free(buf);
    koffi.free(ov);
  }
}

// A channel to talk through, or null if it cannot be opened. Windows keeps the mouse and keyboard channels to
// itself: those open without reading and writing, which is enough for feature reports (Razer).
// Reports are given and returned with the report id first; a report without an id is written with a 0 in its
// place and comes back without it.
function open(channel) {
  let can = 'rw';
  let h = openFile(channel.path, GENERIC_READ + GENERIC_WRITE);
  if (!h) { can = 'r'; h = openFile(channel.path, GENERIC_READ); }
  if (!h) { can = ''; h = openFile(channel.path, 0); }
  if (!h) return null;
  return {
    // The report is made as long as this channel wants it.
    write: (bytes) => can === 'rw' && channel.output > 0 && transfer(WriteFile, h, channel.output, bytes, WRITE_MS) === true,
    read(ms) {
      const r = can && channel.input > 0 ? transfer(ReadFile, h, channel.input, null, ms) : null;
      return r && r[0] === 0 ? r.slice(1) : r;
    },
    setFeature(bytes) {
      if (!channel.feature) return false;
      const b = Buffer.alloc(channel.feature);
      Buffer.from(bytes.slice(0, b.length)).copy(b);
      return HidD_SetFeature(h, b, b.length) !== 0;
    },
    getFeature(id) { // with the id first, also when it is 0
      if (!channel.feature) return null;
      const b = Buffer.alloc(channel.feature);
      b[0] = id;
      return HidD_GetFeature(h, b, b.length) ? [...b] : null;
    },
    close: () => CloseHandle(h),
  };
}

module.exports = { devices, open, sleep };
