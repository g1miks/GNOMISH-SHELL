// What the machine's internet connection is: wired (Ethernet), Wi-Fi, or something else (VPN,
// mobile…). Asks Windows which interface the route to the internet leaves by (GetBestInterface:
// that skips virtual adapters such as Hyper-V/WSL/VPN when they are not the way out), then reads
// that interface's type. Instant, no process is started. Behind a VPN or a virtual switch it is the adapter with the
// plug (or the antenna) that counts: a tunnel over a cable is still a cable.
const koffi = require('koffi');

const iphlpapi = koffi.load('iphlpapi.dll');
const GetBestInterface = iphlpapi.func('uint32 __stdcall GetBestInterface(uint32 destAddr, _Out_ uint32 *ifIndex)');
const GetIfTable2 = iphlpapi.func('uint32 __stdcall GetIfTable2(_Out_ void **table)');
const FreeMibTable = iphlpapi.func('void __stdcall FreeMibTable(void *table)');
const GetIfEntry2 = iphlpapi.func('uint32 __stdcall GetIfEntry2(void *row)');

// MIB_IF_ROW2 (x64): InterfaceIndex at 8; Description (257 UTF-16 chars) at 542; Type at 1128;
// OperStatus at 1156. The size is 1352 bytes.
const ROW_SIZE = 1352;
const OFF = { index: 8, description: 542, type: 1128, flags: 1152, oper: 1156 };
const HARDWARE = 1; // the first of the flags
const IF_TYPE_ETHERNET = 6;      // IF_TYPE_ETHERNET_CSMACD
const IF_TYPE_WIFI = 71;         // IF_TYPE_IEEE80211
const OPER_UP = 1;
const OPER_NOT_PRESENT = 6;

const KINDS = { [IF_TYPE_ETHERNET]: 'ethernet', [IF_TYPE_WIFI]: 'wifi' };
// links: the kinds of the real adapters that are connected. A cable goes before Wi-Fi, as in Windows.
function kindOf(type, hardware, links) {
  const own = KINDS[type] || 'other';
  return hardware ? own : ['ethernet', 'wifi'].find((k) => links().includes(k)) || own;
}
// The kinds of the adapters fn says yes to.
function adapters(fn) {
  const p = [null], out = [];
  try {
    if (GetIfTable2(p) !== 0) return out;
    const n = koffi.decode(p[0], 'uint32'); // MIB_IF_TABLE2: the rows begin at 8
    for (let i = 0; i < n; i++) {
      const row = 8 + i * ROW_SIZE, kind = KINDS[koffi.decode(p[0], row + OFF.type, 'uint32')];
      if (kind && fn(koffi.decode(p[0], row + OFF.oper, 'uint32'), koffi.decode(p[0], row + OFF.flags, 'uint8'))) out.push(kind);
    }
  } catch { /* none then */ } finally { if (p[0]) FreeMibTable(p[0]); }
  return out;
}
// (Looked up only behind a VPN, and then not at every look.)
const LINKS_MS = 15000;
let links = { at: -Infinity, kinds: [] };
function realLinks() {
  if (performance.now() - links.at > LINKS_MS) links = { at: performance.now(), kinds: adapters((oper, flags) => oper === OPER_UP && !!(flags & HARDWARE)) };
  return links.kinds;
}

// -> { kind: 'ethernet' | 'wifi' | 'other' | 'none', name }
function connection() {
  try {
    const best = [0];
    if (GetBestInterface(0x08080808, best) !== 0 || !best[0]) return { kind: 'none', name: '' };
    const row = Buffer.alloc(ROW_SIZE);
    row.writeUInt32LE(best[0], OFF.index);
    if (GetIfEntry2(row) !== 0) return { kind: 'none', name: '' };
    if (row.readUInt32LE(OFF.oper) !== OPER_UP) return { kind: 'none', name: '' };
    const type = row.readUInt32LE(OFF.type);
    const name = row.toString('utf16le', OFF.description, OFF.description + 514).replace(/\0[\s\S]*$/, '');
    return { kind: kindOf(type, !!(row[OFF.flags] & HARDWARE), realLinks), name, type };
  } catch {
    return { kind: 'none', name: '' };
  }
}

// Is there a Wi-Fi adapter, connected or not? (Whether Quick settings has something to show at all.)
const hasWifi = () => adapters((oper) => oper !== OPER_NOT_PRESENT).includes('wifi');

module.exports = { connection, hasWifi, kindOf };
