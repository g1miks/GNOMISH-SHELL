// Windows' own list of devices (cfgmgr32): which there are, and what Windows knows about each.
const koffi = require('koffi');

const cfgmgr = koffi.load('cfgmgr32.dll');
const CM_Get_Device_ID_List_SizeW = cfgmgr.func('uint32 __stdcall CM_Get_Device_ID_List_SizeW(_Out_ uint32 *length, str16 filter, uint32 flags)');
const CM_Get_Device_ID_ListW = cfgmgr.func('uint32 __stdcall CM_Get_Device_ID_ListW(str16 filter, _Out_ uint8 *buffer, uint32 length, uint32 flags)');
const CM_Locate_DevNodeW = cfgmgr.func('uint32 __stdcall CM_Locate_DevNodeW(_Out_ uint32 *node, str16 id, uint32 flags)');
const CM_Get_DevNode_PropertyW = cfgmgr.func('uint32 __stdcall CM_Get_DevNode_PropertyW(uint32 node, const uint8 *key, _Out_ uint32 *type, _Out_ uint8 *buffer, _Inout_ uint32 *size, uint32 flags)');

// DEVPROPKEY: a GUID and a number.
function key(guid, pid) {
  const [a, b, c, d, e] = guid.split('-');
  const k = Buffer.alloc(20);
  k.writeUInt32LE(parseInt(a, 16), 0);
  k.writeUInt16LE(parseInt(b, 16), 4);
  k.writeUInt16LE(parseInt(c, 16), 6);
  Buffer.from(d + e, 'hex').copy(k, 8);
  k.writeUInt32LE(pid, 16);
  return k;
}
const KEYS = {
  name: key('b725f130-47ef-101a-a5f1-02608c9eebac', 10),
  container: key('8c7ed206-3f8a-4827-b3ab-ae9e1faefc6c', 2),
  battery: key('104ea319-6ee2-4701-bd47-8ddbf425bbe5', 2),       // percent, of Bluetooth devices
  connected: key('83da6326-97a6-4088-9453-a1923f573b29', 15),
  bluetoothClass: key('2bd67d8b-8beb-48d5-87e0-6cda3428040a', 10), // "class of device"
};

const BY_ENUMERATOR = 0x1, BY_CLASS = 0x200, PRESENT = 0x100;
function list(filter, by) {
  const n = [0];
  if (CM_Get_Device_ID_List_SizeW(n, filter, by | PRESENT) !== 0 || n[0] <= 1) return [];
  const b = Buffer.alloc((n[0] + 64) * 2); // a device may have come in between
  if (CM_Get_Device_ID_ListW(filter, b, n[0] + 64, by | PRESENT) !== 0) return [];
  return b.toString('utf16le').split('\0').filter(Boolean);
}
const ofBus = (name) => list(name, BY_ENUMERATOR);
const ofClass = (guid) => list(guid, BY_CLASS);

// -> Buffer, or null if Windows does not know this about the device.
function property(id, what) {
  const node = [0];
  if (CM_Locate_DevNodeW(node, id, 0) !== 0) return null;
  const b = Buffer.alloc(512);
  const size = [b.length];
  return CM_Get_DevNode_PropertyW(node[0], KEYS[what], [0], b, size, 0) === 0 ? b.subarray(0, size[0]) : null;
}
const container = (id) => { const b = property(id, 'container'); return b && b.length === 16 ? b.toString('hex') : null; };
const text = (id, what) => { const b = property(id, what); return b ? b.toString('utf16le').split('\0')[0] : ''; };
// \\?\hid#vid_046d&pid_c52b&mi_02&col01#7&1a2b3c&0&0000#{guid} -> HID\VID_046D&...\7&1a2b3c&0&0000
const idOfPath = (path) => path.replace(/^\\\\[?.]\\/, '').split('#').slice(0, 3).join('\\');

module.exports = { ofBus, ofClass, property, container, text, idOfPath };
