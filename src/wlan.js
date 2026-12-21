// Wi-Fi through Windows' own wlanapi.dll: the networks in reach, joining and leaving them, the radio.
// Everything here is synchronous and talks to a service, so it runs on a thread of its own (wifi-worker.js).
//
// Since Windows 11 24H2 the list of networks counts as location: Windows asks the user once, and answers
// "access denied" (5) while location is off for apps. The state of the adapter is free to read.
const ACCESS_DENIED = 5;
const STATES = { 1: 'connected', 4: 'off', 5: 'joining', 6: 'joining', 7: 'joining' }; // WLAN_INTERFACE_STATE; 3: leaving
const RADIO_ON = 1, RADIO_OFF = 2;
const OP_RADIO = 4; // wlan_intf_opcode_radio_state
const LIST_HEAD = 8; // dwNumberOfItems, dwIndex
const INTERFACE_SIZE = 532; // GUID, WCHAR[256], state
const NETWORK_SIZE = 628;   // WLAN_AVAILABLE_NETWORK
const NET = { profile: 0, ssidLength: 512, ssid: 516, bss: 548, connectable: 556, signal: 604, secured: 608, auth: 612, cipher: 616, flags: 620 };
const FLAG_CONNECTED = 1, FLAG_PROFILE = 2;
const INFRASTRUCTURE = 1;
const AUTH = { 4: 'WPAPSK', 7: 'WPA2PSK', 9: 'WPA3SAE' }; // DOT11_AUTH_ALGORITHM: those with a password
const OWE = 10;
const CIPHER_TKIP = 2;

const wide = (buf, at, chars) => buf.toString('utf16le', at, at + chars * 2).replace(/\0[\s\S]*$/, '');
const items = (buf, size) => Array.from({ length: buf.readUInt32LE(0) }, (_, i) => buf.subarray(LIST_HEAD + i * size, LIST_HEAD + (i + 1) * size));

function parseInterfaces(buf) {
  return items(buf, INTERFACE_SIZE).map((b) => ({ guid: Buffer.from(b.subarray(0, 16)), name: wide(b, 16, 256), state: STATES[b.readUInt32LE(528)] || 'idle' }));
}
// A name is bytes, nearly always UTF-8.
function ssidText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return bytes.toString('latin1'); }
}
// open: joined as it is; password; settings: needs what only Windows' own dialogs ask for (a user name, a WEP key)
function kindOf(secured, auth) {
  if (!secured || auth === OWE) return 'open';
  return AUTH[auth] ? 'password' : 'settings';
}
// One entry a name: Windows lists a known network twice, with its profile and without. Hidden ones have no name.
function parseNetworks(buf) {
  const byId = new Map();
  for (const b of items(buf, NETWORK_SIZE)) {
    const length = b.readUInt32LE(NET.ssidLength);
    if (!length || length > 32 || b.readUInt32LE(NET.bss) !== INFRASTRUCTURE) continue;
    const ssid = b.subarray(NET.ssid, NET.ssid + length);
    if (ssid.every((c) => c === 0)) continue;
    const flags = b.readUInt32LE(NET.flags), auth = b.readUInt32LE(NET.auth), secured = !!b.readUInt32LE(NET.secured);
    const n = {
      id: ssid.toString('hex'), name: ssidText(ssid), signal: Math.min(100, b.readUInt32LE(NET.signal)), secured, auth, cipher: b.readUInt32LE(NET.cipher),
      kind: kindOf(secured, auth), connected: !!(flags & FLAG_CONNECTED), profile: flags & FLAG_PROFILE ? wide(b, NET.profile, 256) : '',
    };
    const old = byId.get(n.id);
    if (!old) { byId.set(n.id, n); continue; }
    const best = rank(n) > rank(old) ? n : old;
    byId.set(n.id, { ...best, signal: Math.max(n.signal, old.signal), connected: n.connected || old.connected, profile: best.profile || n.profile || old.profile });
  }
  return [...byId.values()].sort((a, b) => rank(b) - rank(a) || b.signal - a.signal);
}
const rank = (n) => (n.connected ? 2 : 0) + (n.profile ? 1 : 0);

function parseRadio(buf) { // WLAN_RADIO_STATE -> { phys, software, hardware }
  const phys = Array.from({ length: Math.min(64, buf.readUInt32LE(0)) }, (_, i) => ({ index: buf.readUInt32LE(4 + i * 12), software: buf.readUInt32LE(8 + i * 12), hardware: buf.readUInt32LE(12 + i * 12) }));
  return { phys, software: phys.some((p) => p.software === RADIO_ON), hardware: phys.some((p) => p.hardware === RADIO_ON) };
}

const xml = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// What Windows keeps about a network it may join.
function profileXml(net, password) {
  const auth = net.auth === OWE ? 'OWE' : AUTH[net.auth] || 'open';
  const cipher = auth === 'open' ? 'none' : net.cipher === CIPHER_TKIP ? 'TKIP' : 'AES';
  const raw = /^[0-9a-f]{64}$/i.test(password || '') && auth !== 'WPA3SAE'; // the key itself instead of a passphrase
  const key = net.kind === 'password' ? `<sharedKey><keyType>${raw ? 'networkKey' : 'passPhrase'}</keyType><protected>false</protected><keyMaterial>${xml(password)}</keyMaterial></sharedKey>` : '';
  return `<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${xml(net.name)}</name><SSIDConfig><SSID><hex>${net.id.toUpperCase()}</hex></SSID></SSIDConfig>`
    + '<connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security>'
    + `<authEncryption><authentication>${auth}</authentication><encryption>${cipher}</encryption><useOneX>false</useOneX></authEncryption>${key}</security></MSM></WLANProfile>`;
}
const goodPassword = (p) => typeof p === 'string' && (/^[\x20-\x7e]{8,63}$/.test(p) || /^[0-9a-f]{64}$/i.test(p));

// Told the state again and again after a join was asked for -> true (joined), false (it failed), null (not yet).
// Windows says no more than "disconnected" about a wrong password, and may go back to another network by itself.
function follow(id, start) {
  const NO_START_MS = 6000, OFF_MS = 1500, GIVE_UP_MS = 30000;
  let tried = false, offSince = null;
  return (state, connectedId, now) => {
    if (state === 'connected' && connectedId === id) return true;
    if (now - start > GIVE_UP_MS) return false;
    if (state === 'joining') { tried = true; offSince = null; return null; }
    if (state === 'connected') return tried || now - start > NO_START_MS ? false : null; // to another one, or never left it
    if (state === 'off') {
      if (offSince === null) offSince = now;
      return now - offSince > (tried ? OFF_MS : NO_START_MS) ? false : null;
    }
    return null;
  };
}

// ---------------------------------------------------------------- Windows
let W = null;
function lib() {
  if (W) return W;
  const koffi = require('koffi');
  const dll = koffi.load('wlanapi.dll');
  const f = (s) => dll.func(s);
  W = {
    koffi,
    open: f('uint32 __stdcall WlanOpenHandle(uint32 version, void *reserved, _Out_ uint32 *negotiated, _Out_ intptr *handle)'),
    close: f('uint32 __stdcall WlanCloseHandle(intptr h, void *reserved)'),
    free: f('void __stdcall WlanFreeMemory(void *p)'),
    interfaces: f('uint32 __stdcall WlanEnumInterfaces(intptr h, void *reserved, _Out_ void **list)'),
    networks: f('uint32 __stdcall WlanGetAvailableNetworkList(intptr h, void *guid, uint32 flags, void *reserved, _Out_ void **list)'),
    scan: f('uint32 __stdcall WlanScan(intptr h, void *guid, void *ssid, void *data, void *reserved)'),
    query: f('uint32 __stdcall WlanQueryInterface(intptr h, void *guid, int32 op, void *reserved, _Out_ uint32 *size, _Out_ void **data, void *type)'),
    set: f('uint32 __stdcall WlanSetInterface(intptr h, void *guid, int32 op, uint32 size, void *data, void *reserved)'),
    disconnect: f('uint32 __stdcall WlanDisconnect(intptr h, void *guid, void *reserved)'),
    getProfile: f('uint32 __stdcall WlanGetProfile(intptr h, void *guid, str16 name, void *reserved, _Out_ void **xml, _Inout_ uint32 *flags, void *access)'),
    setProfile: f('uint32 __stdcall WlanSetProfile(intptr h, void *guid, uint32 flags, str16 xml, str16 security, int32 overwrite, void *reserved, _Out_ uint32 *reason)'),
    deleteProfile: f('uint32 __stdcall WlanDeleteProfile(intptr h, void *guid, str16 name, void *reserved)'),
  };
  // WLAN_CONNECTION_PARAMETERS: by the name of a profile
  W.Params = koffi.struct('GN_WLAN_CONNECTION_PARAMETERS', { mode: 'int32', profile: 'str16', ssid: 'void *', bssids: 'void *', bss: 'int32', flags: 'uint32' });
  W.connect = f('uint32 __stdcall WlanConnect(intptr h, void *guid, GN_WLAN_CONNECTION_PARAMETERS *params, void *reserved)');
  return W;
}
class WlanError extends Error { constructor(what, code) { super(what + ' ' + code); this.code = code; } }
const must = (what, code) => { if (code) throw new WlanError(what, code); };

let handle = 0;
function open() {
  if (handle) return handle;
  const h = [0];
  must('WlanOpenHandle', lib().open(2, null, [0], h));
  return handle = h[0];
}
function close() { if (handle) { lib().close(handle, null); handle = 0; } }
// Memory of Windows' copied into a Buffer: `size` bytes, or a list of items.
function copy(p, size, item) {
  const { koffi, free } = lib();
  try {
    const n = item ? LIST_HEAD + koffi.decode(p, 'uint32') * item : size;
    return Buffer.from(koffi.decode(p, 'uint8', n));
  } finally { free(p); }
}
// The adapter in use: the connected one of several. null: none.
function adapter() {
  const p = [null];
  let code = lib().interfaces(open(), null, p);
  if (code === 6 || code === 1062 || code === 1722) { handle = 0; code = lib().interfaces(open(), null, p); } // the service was restarted
  must('WlanEnumInterfaces', code);
  const all = parseInterfaces(copy(p[0], 0, INTERFACE_SIZE));
  return all.find((i) => i.state === 'connected') || all.find((i) => i.state === 'joining') || all[0] || null;
}
function radio(i) {
  const size = [0], p = [null];
  if (lib().query(handle, i.guid, OP_RADIO, null, size, p, null)) return null;
  return parseRadio(copy(p[0], size[0]));
}
const radioOn = (r) => !r || !r.phys.length || (r.software && r.hardware);
function networks(i) {
  const p = [null];
  must('WlanGetAvailableNetworkList', lib().networks(handle, i.guid, 0, null, p));
  return parseNetworks(copy(p[0], 0, NETWORK_SIZE));
}
const scan = (i) => lib().scan(handle, i.guid, null, null, null);
const join = (i, profile) => must('WlanConnect', lib().connect(handle, i.guid, { mode: 0, profile, ssid: null, bssids: null, bss: INFRASTRUCTURE, flags: 0 }, null));
const leave = (i) => must('WlanDisconnect', lib().disconnect(handle, i.guid, null));
const forget = (i, profile) => must('WlanDeleteProfile', lib().deleteProfile(handle, i.guid, profile, null));
function readProfile(i, name) { // the password in it stays encrypted; it can be put back as it is
  const p = [null], flags = [0];
  if (lib().getProfile(handle, i.guid, name, null, p, flags, null)) return null;
  try { return { xml: lib().koffi.decode(p[0], 'char16_t', -1), flags: flags[0] }; } finally { lib().free(p[0]); }
}
// For all users, as Windows' own menu does it; where that is not allowed, for this one.
function writeProfile(i, text, flags = 0) {
  const why = [0];
  let code = lib().setProfile(handle, i.guid, flags, text, null, 1, null, why);
  if (code === ACCESS_DENIED && !flags) code = lib().setProfile(handle, i.guid, 2, text, null, 1, null, why);
  must('WlanSetProfile (reason ' + why[0] + ')', code);
}
function setRadio(i, on) {
  const r = radio(i);
  if (!r) return false;
  let ok = false;
  for (const p of r.phys) {
    const b = Buffer.alloc(12);
    b.writeUInt32LE(p.index, 0);
    b.writeUInt32LE(on ? RADIO_ON : RADIO_OFF, 4);
    b.writeUInt32LE(p.hardware, 8);
    if (lib().set(handle, i.guid, OP_RADIO, 12, b, null) === 0) ok = true;
  }
  return ok;
}

module.exports = { ACCESS_DENIED, parseInterfaces, parseNetworks, parseRadio, profileXml, goodPassword, follow, open, close, adapter, radio, radioOn, networks, scan, join, leave, forget, readProfile, writeProfile, setRadio };
