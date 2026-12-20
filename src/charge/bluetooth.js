// Bluetooth mice and headsets: Windows reads their charge itself, it only has to be looked up.
// It never says whether one is charging.
const devnode = require('./devnode');

const MOUSE_CLASS = '{4d36e96f-e325-11ce-bfc1-08002be10318}';
const KEYBOARD_NAME = /keyboard|keys\b|клавиатур/i;

// What a classic Bluetooth device says it is (its "class of device"). Speakers, phones and cars have a charge
// too, but they are neither.
function kindOfClass(cod) {
  const major = (cod >> 8) & 0x1f;
  const minor = (cod >> 2) & 0x3f;
  if (major === 4) return [1, 2, 6].includes(minor) ? 'headset' : null; // headset, hands-free, headphones
  if (major === 5) return (minor >> 4) === 2 ? 'mouse' : null;          // pointing device, not with a keyboard
  return null;
}

// nodes: what devnode gives; another one in the tests.
function list(nodes = devnode) {
  const out = [];
  const add = (id, kind, name, battery, off) => {
    if (kind && battery && battery.length && battery[0] >= 1 && battery[0] <= 100) out.push({ id: 'bt:' + id, kind, name, level: battery[0], charging: false, off });
  };
  const classic = nodes.ofBus('BTHENUM');
  for (const id of classic) {
    const address = /^BTHENUM\\DEV_([0-9A-F]{12})\\/i.exec(id);
    if (!address) continue;
    const cod = nodes.property(id, 'bluetoothClass');
    const kind = cod && cod.length >= 4 ? kindOfClass(cod.readUInt32LE(0)) : null;
    if (!kind) continue;
    // The charge of a headset is kept on its hands-free part; the name and the connection on the device.
    const parts = classic.filter((p) => p !== id && p.toUpperCase().includes('&' + address[1].toUpperCase() + '_C'));
    const battery = [id, ...parts].map((p) => nodes.property(p, 'battery')).find((b) => b && b.length);
    const connected = nodes.property(id, 'connected');
    add(address[1].toLowerCase(), kind, nodes.text(id, 'name'), battery, !!connected && !connected[0]);
  }
  // Bluetooth Low Energy: no class; a mouse is what Windows has made a mouse of.
  let mice = null;
  for (const id of nodes.ofBus('BTHLE')) {
    const address = /^BTHLE\\DEV_([0-9A-F]{12})\\/i.exec(id);
    const battery = address && nodes.property(id, 'battery');
    if (!battery) continue;
    if (!mice) mice = new Set(nodes.ofClass(MOUSE_CLASS).map((m) => nodes.container(m)));
    const name = nodes.text(id, 'name');
    const kind = mice.has(nodes.container(id)) && !KEYBOARD_NAME.test(name) ? 'mouse' : null;
    const connected = nodes.property(id, 'connected');
    add(address[1].toLowerCase(), kind, name, battery, !!connected && !connected[0]);
  }
  return out;
}

module.exports = { list, kindOfClass };
