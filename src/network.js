// What the machine's internet connection is: wired (Ethernet), Wi-Fi, or something else (VPN,
// mobile…). Asks Windows which interface the route to the internet leaves by (GetBestInterface:
// that skips virtual adapters such as Hyper-V/WSL/VPN when they are not the way out), then reads
// that interface's type. Instant, no process is started.
const koffi = require('koffi');

const iphlpapi = koffi.load('iphlpapi.dll');
const GetBestInterface = iphlpapi.func('uint32 __stdcall GetBestInterface(uint32 destAddr, _Out_ uint32 *ifIndex)');
const GetIfTable2 = iphlpapi.func('uint32 __stdcall GetIfTable2(_Out_ void **table)');
const FreeMibTable = iphlpapi.func('void __stdcall FreeMibTable(void *table)');
const GetIfEntry2 = iphlpapi.func('uint32 __stdcall GetIfEntry2(void *row)');

// MIB_IF_ROW2 (x64): InterfaceIndex at 8; Description (257 UTF-16 chars) at 542; Type at 1128;
// OperStatus at 1156. The size is 1352 bytes.
const ROW_SIZE = 1352;
const OFF = { index: 8, description: 542, type: 1128, oper: 1156 };
const IF_TYPE_ETHERNET = 6;      // IF_TYPE_ETHERNET_CSMACD
const IF_TYPE_WIFI = 71;         // IF_TYPE_IEEE80211
const OPER_UP = 1;
const OPER_NOT_PRESENT = 6;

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
    return { kind: type === IF_TYPE_ETHERNET ? 'ethernet' : type === IF_TYPE_WIFI ? 'wifi' : 'other', name, type };
  } catch {
    return { kind: 'none', name: '' };
  }
}

// Is there a Wi-Fi adapter, connected or not? (Whether Quick settings has something to show at all.)
function hasWifi() {
  const p = [null];
  try {
    if (GetIfTable2(p) !== 0) return false;
    const n = koffi.decode(p[0], 'uint32'); // MIB_IF_TABLE2: the rows begin at 8
    for (let i = 0; i < n; i++) {
      const row = 8 + i * ROW_SIZE;
      if (koffi.decode(p[0], row + OFF.type, 'uint32') === IF_TYPE_WIFI && koffi.decode(p[0], row + OFF.oper, 'uint32') !== OPER_NOT_PRESENT) return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    if (p[0]) FreeMibTable(p[0]);
  }
}

module.exports = { connection, hasWifi };
