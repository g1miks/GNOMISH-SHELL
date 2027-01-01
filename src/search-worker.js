// The thread of "Search Windows" (see syssearch.js): the names of the settings and the index Windows keeps of the files,
// the one its own search asks. Both can take their time, and none of it may hold up the shell.
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');
const koffi = require('koffi');
const { com: { N, guid, proto, method, release } } = require('./volume');
const { parse, tidy, finder, fold } = require('./settings-list');

const ole32 = koffi.load('ole32.dll'), oleaut32 = koffi.load('oleaut32.dll'), advapi32 = koffi.load('advapi32.dll');
const CoInitializeEx = ole32.func('int32 __stdcall CoInitializeEx(void *reserved, uint32 flags)');
const CoUninitialize = ole32.func('void __stdcall CoUninitialize()');
const CoCreateInstance = ole32.func(`int32 __stdcall CoCreateInstance(GUID${N} *clsid, void *outer, uint32 ctx, GUID${N} *iid, _Out_ void **out)`);
const SysAllocString = oleaut32.func('void * __stdcall SysAllocString(str16 s)');
const SysFreeString = oleaut32.func('void __stdcall SysFreeString(void *s)');
const SysStringLen = oleaut32.func('uint32 __stdcall SysStringLen(void *s)');
const SHLoadIndirectString = koffi.load('shlwapi.dll').func('int32 __stdcall SHLoadIndirectString(str16 source, void *out, uint32 size, intptr reserved)');
const GetUserDefaultUILanguage = koffi.load('kernel32.dll').func('uint16 __stdcall GetUserDefaultUILanguage()');
const GetPackagesByPackageFamily = koffi.load('kernel32.dll').func('int32 __stdcall GetPackagesByPackageFamily(str16 family, _Inout_ uint32 *count, void *names, _Inout_ uint32 *length, void *buffer)');
const RegGetValueW = advapi32.func('int32 __stdcall RegGetValueW(uintptr key, str16 sub, str16 name, uint32 flags, void *type, void *data, _Inout_ uint32 *size)');
CoInitializeEx(null, 2); // the thread is ADO's alone

const tell = (...a) => parentPort.postMessage({ error: a.join(' ') });
const check = (hr, what) => { if (hr < 0) throw new Error(what + ' answered 0x' + (hr >>> 0).toString(16)); };
function create(clsid, iid, ctx) {
  const out = [null];
  check(CoCreateInstance(guid(clsid), null, ctx, guid(iid), out), clsid);
  return out[0];
}

// ---------------------------------------------------------------- files
const P = {
  open: proto(`int32 __stdcall AdoOpen${N}(void *self, void *source, void *user, void *password, int32 options)`),
  execute: proto(`int32 __stdcall AdoExecute${N}(void *self, void *text, void *affected, int32 options, _Out_ void **rows)`),
  string: proto(`int32 __stdcall AdoGetString${N}(void *self, int32 format, int32 rows, void *column, void *row, void *none, _Out_ void **out)`),
  flag: proto(`int32 __stdcall AdoFlag${N}(void *self, _Out_ int16 *on)`),
  number: proto(`int32 __stdcall AdoNumber${N}(void *self, int32 n)`),
  close: proto(`int32 __stdcall AdoClose${N}(void *self)`),
  activate: proto(`int32 __stdcall Activate2${N}(void *self, str16 id, str16 args, int32 options, _Out_ uint32 *pid)`),
};
// _Connection: 11 CommandTimeout, 15 Close, 16 Execute, 20 Open; _Recordset: 20 EOF, 32 Close, 75 GetString
function withStrings(texts, fn) {
  const made = texts.map((t) => SysAllocString(t));
  try { return fn(...made); } finally { made.forEach((s) => SysFreeString(s)); }
}
let index = null;
function openIndex() {
  const c = create('00000514-0000-0010-8000-00AA006D2EA4', '00001550-0000-0010-8000-00AA006D2EA4', 1);
  try {
    method(c, 11, P.number)(c, 2);
    withStrings(["Provider=Search.CollatorDSO;Extended Properties='Application=Windows';", ''], (source, none) => check(method(c, 20, P.open)(c, source, none, none, -1), 'the index'));
  } catch (e) { release(c); throw e; }
  return c;
}
function closeIndex() {
  if (!index) return;
  method(index, 15, P.close)(index);
  release(index);
  index = null;
}
function rowsOf(sql, max) {
  if (!index) index = openIndex();
  const rows = [null];
  withStrings([sql], (text) => check(method(index, 16, P.execute)(index, text, Buffer.alloc(24), 1, rows), 'a question to the index'));
  const r = rows[0];
  try {
    const over = [0];
    check(method(r, 20, P.flag)(r, over), 'the answer');
    if (over[0]) return [];
    const out = [null];
    withStrings(['\t', '\n', ''], (column, row, none) => check(method(r, 75, P.string)(r, 2, max, column, row, none, out), 'the answer'));
    try { return koffi.decode(out[0], 'char16_t', SysStringLen(out[0])).split('\n').filter(Boolean).map((l) => l.split('\t')); } finally { SysFreeString(out[0]); }
  } finally { method(r, 32, P.close)(r); release(r); }
}
const LOOK_AT = 40; // the newest of those that fit; the best of them are shown
const HOME = os.homedir().toLowerCase() + '\\';
function findFiles(text, max = 8) {
  const words = fold(text).trim().split(' ').filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  // (Only letters and digits are left of what was typed: nothing in it can end the quotes.)
  const found = rowsOf('SELECT TOP ' + LOOK_AT + ' System.ItemNameDisplay, System.ItemUrl, System.ItemFolderPathDisplay, System.ItemType FROM SystemIndex'
    + ` WHERE SCOPE='file:' AND CONTAINS(System.ItemNameDisplay, '${words.map((w) => `"${w}*"`).join(' AND ')}')`
    + " AND System.ItemType <> '.lnk' AND System.ItemType <> '.url' AND NOT System.ItemUrl LIKE '%/AppData/%' ORDER BY System.DateModified DESC", LOOK_AT);
  const q = ' ' + words.join(' ');
  return found.map(([name, url, folder, type]) => {
    const file = url.replace(/^file:/, '').replace(/\//g, '\\');
    const parts = (folder || '').split('\\').filter(Boolean);
    return { name, file, folder: type === 'Directory', where: (file.toLowerCase().startsWith(HOME) ? parts.slice(3) : parts).join(' › ') };
  }).map((x) => [fold(x.name).startsWith(q) ? 0 : 1, x]).sort((a, b) => a[0] - b[0]).slice(0, max).map((x) => x[1]);
}

// ---------------------------------------------------------------- settings
const LISTS = path.join(process.env.WINDIR || 'C:\\Windows', 'ImmersiveControlPanel', 'Settings');
const ROOTS = { HKEY_LOCAL_MACHINE: 0x80000002, HKEY_CURRENT_USER: 0x80000001 };
function registry(key, name) { // -> the value as text, '' for another kind; null: not there
  const cut = key.indexOf('\\'), b = Buffer.alloc(1024), size = [1024], type = Buffer.alloc(4);
  if (RegGetValueW(ROOTS[key.slice(0, cut)] || 0, key.slice(cut + 1), name, 0xffff, type, b, size)) return null;
  const kind = type.readUInt32LE(0);
  return kind === 4 ? String(b.readUInt32LE(0)) : kind === 1 ? b.toString('utf16le', 0, size[0]).replace(/\0+$/, '') : '';
}
const RegOpenKeyExW = advapi32.func('int32 __stdcall RegOpenKeyExW(uintptr key, str16 sub, uint32 options, uint32 access, _Out_ uintptr *out)');
const RegCloseKey = advapi32.func('int32 __stdcall RegCloseKey(uintptr key)');
function keyThere(key) {
  const cut = key.indexOf('\\'), h = [0];
  if (RegOpenKeyExW(ROOTS[key.slice(0, cut)] || 0, key.slice(cut + 1), 0, 0x20019 /* KEY_READ */, h)) return false;
  RegCloseKey(h[0]);
  return true;
}
// "shcond://v1#RegvalEquals;1;Regkey;...;Regval;...;RegvalExpected;...": 0 asks for a yes, 1 for a no. What is not known
// here (a pen, a domain...) is taken as not there.
function holds(condition) {
  const [what, wanted, ...rest] = condition.replace(/^.*#/, '').split(';');
  const of = (name) => rest[rest.indexOf(name) + 1];
  let yes = false;
  if (what === 'RegkeyExists') yes = keyThere(of('Regkey'));
  else if (what === 'RegvalExists') yes = registry(of('Regkey'), of('Regval')) !== null;
  else if (what === 'RegvalEquals') yes = registry(of('Regkey'), of('Regval')) === of('RegvalExpected');
  else if (!/^Is(Server|MachineOnDomain)$/.test(what)) return false;
  return yes === (wanted === '0');
}
const there = (x) => x.kind !== 'run' || fs.existsSync(x.to.replace(/%windir%/i, process.env.WINDIR || 'C:\\Windows'));

const text = Buffer.alloc(32768);
const packages = new Map();
function fullName(family) { // Windows looks texts up by the name with the version in it; the list has the one without
  if (!packages.has(family)) {
    const names = Buffer.alloc(8 * 8), chars = Buffer.alloc(4096);
    const ok = GetPackagesByPackageFamily(family, [8], names, [chars.length / 2], chars) === 0;
    packages.set(family, (ok && chars.toString('utf16le').split('\0')[0]) || family);
  }
  return packages.get(family);
}
function lookUp(s) { // "@{package?ms-resource://...}" -> the text in the language of Windows
  if (s[0] !== '@') return s;
  s = s.replace(/^@\{([^?}]+_[a-z0-9]{13})\?/i, (_m, family) => '@{' + fullName(family) + '?');
  if (SHLoadIndirectString(s, text, text.length / 2, 0) < 0) return '';
  let end = 0;
  while (end < text.length - 2 && text.readUInt16LE(end)) end += 2;
  return text.toString('utf16le', 0, end);
}
let findSetting = null;
let stopped = false;
// Looking up the names takes seconds the first time (Windows reads them one by one), so they are kept, until an update
// brings another list or Windows speaks another language. Questions are answered in between.
async function readSettings() {
  const lists = fs.readdirSync(LISTS).filter((f) => /^AllSystemSettings.*\.xml$/i.test(f)).map((f) => ({ f: path.join(LISTS, f), st: fs.statSync(path.join(LISTS, f)) }));
  const stamp = ['3', GetUserDefaultUILanguage(), ...lists.map((l) => l.f.slice(-12) + l.st.size + '@' + Math.round(l.st.mtimeMs))].join('|');
  try {
    const kept = JSON.parse(fs.readFileSync(workerData.keep, 'utf8'));
    if (kept.stamp === stamp) { findSetting = finder(kept.list); return; }
  } catch { /* the first time */ }
  const t0 = Date.now();
  // Of the several lists that Windows brings along, the one with pages is the one of this version.
  const xml = lists.map((l) => fs.readFileSync(l.f, 'utf8')).find((s) => s.includes('<Node Type="Page">'));
  if (!xml) throw new Error('no list of settings');
  const items = parse(xml, holds).filter(there), known = new Map();
  let n = 0;
  for (const x of items) {
    for (const key of ['name', 'words']) {
      if (!known.has(x[key])) {
        known.set(x[key], lookUp(x[key]));
        if (++n % 20 === 0) await new Promise((r) => setImmediate(r));
        if (stopped) return;
      }
      x[key] = known.get(x[key]);
    }
  }
  const list = tidy(items);
  findSetting = finder(list);
  fs.writeFileSync(workerData.keep, JSON.stringify({ stamp, list }));
  parentPort.postMessage({ note: `read the names of ${list.length} settings in ${Date.now() - t0} ms` });
  parentPort.postMessage('ready'); // (kept ones are there before the first question)
}

// Opens a page of Settings as Windows' own search does it, with the setting picked out.
function openPage(args) {
  const m = create('45BA127D-10A8-46EA-8AB7-56EA9078943C', '2e941141-7f97-4756-ba1d-9decde894a3d', 5);
  try { check(method(m, 3, P.activate)(m, 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel', args, 0, [0]), 'Settings'); } finally { release(m); }
}

const failed = new Set();
function guarded(what, fn, otherwise) {
  try { return fn(); } catch (e) {
    const t = what + ': ' + e.message;
    if (!failed.has(t)) { failed.add(t); tell(t); }
    return otherwise;
  }
}
parentPort.on('message', (m) => {
  if (m === 'stop') {
    stopped = true;
    guarded('closing the index', closeIndex);
    CoUninitialize();
    return parentPort.close();
  }
  if (m.page) return parentPort.postMessage({ id: m.id, answer: guarded('opening ' + m.page, () => { openPage(m.page); return true; }, false) });
  parentPort.postMessage({
    id: m.id,
    answer: {
      settings: findSetting ? findSetting(m.text) : [],
      files: guarded('files', () => findFiles(m.text), []),
      reading: !findSetting,
    },
  });
});
guarded('files', () => { index = openIndex(); });
readSettings().catch((e) => {
  findSetting = () => [];
  if (!stopped) { tell('settings: ' + e.message); parentPort.postMessage('ready'); }
});
