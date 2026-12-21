// Wi-Fi: what Windows answers (made-up answers in its own layout), the profile given to it, and joining a network.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { Worker } = require('worker_threads');
const wlan = require('../src/wlan');

const list = (size, all) => { const head = Buffer.alloc(8); head.writeUInt32LE(all.length); for (const b of all) assert.equal(b.length, size); return Buffer.concat([head, ...all]); };
function entry({ ssid, signal = 50, auth = 7, cipher = 4, secured = 1, flags = 0, profile = '', bss = 1 }) { // WLAN_AVAILABLE_NETWORK
  const b = Buffer.alloc(628), s = Buffer.from(ssid);
  b.write(profile, 0, 'utf16le');
  b.writeUInt32LE(s.length, 512);
  s.copy(b, 516);
  for (const [at, v] of [[548, bss], [604, signal], [608, secured], [612, auth], [616, cipher], [620, flags]]) b.writeUInt32LE(v, at);
  return b;
}
const parse = (...all) => wlan.parseNetworks(list(628, all.map(entry)));

test('adapters and their state', () => {
  const b = Buffer.alloc(532, 0);
  b[0] = 7;
  b.write('Intel(R) Wi-Fi 6', 16, 'utf16le');
  b.writeUInt32LE(1, 528);
  const [i] = wlan.parseInterfaces(list(532, [b]));
  assert.deepEqual([i.guid.length, i.guid[0], i.name, i.state], [16, 7, 'Intel(R) Wi-Fi 6', 'connected']);
  assert.deepEqual(wlan.parseInterfaces(list(532, [])), []);
});
test('networks: one entry a name, the one in use first, then the saved, then by strength', () => {
  const all = parse({ ssid: 'far', signal: 10 }, { ssid: 'near', signal: 90 }, { ssid: 'saved', signal: 20, flags: 2, profile: 'My saved' },
    { ssid: 'Дом', signal: 40 }, { ssid: 'Дом', signal: 60, flags: 3, profile: 'Дом' }, { ssid: '' }, { ssid: '\0\0\0' }, { ssid: 'printer', bss: 2 });
  assert.deepEqual(all.map((n) => [n.name, n.signal, n.connected, n.profile]), [['Дом', 60, true, 'Дом'], ['saved', 20, false, 'My saved'], ['near', 90, false, ''], ['far', 10, false, '']]);
  assert.equal(parse({ ssid: Buffer.from([0x63, 0xe9]) })[0].name, 'cé'); // not UTF-8
});
test('networks: which ask for a password', () => {
  const kind = (o) => parse({ ssid: 'x', ...o })[0].kind;
  assert.equal(kind({ secured: 0, auth: 1, cipher: 0 }), 'open');
  assert.equal(kind({ auth: 10 }), 'open');      // OWE
  assert.equal(kind({ auth: 7 }), 'password');
  assert.equal(kind({ auth: 9 }), 'password');   // WPA3
  assert.equal(kind({ auth: 6 }), 'settings');   // a company's: user name
  assert.equal(kind({ auth: 1, cipher: 1 }), 'settings'); // WEP
});
test('the radio', () => {
  const b = Buffer.alloc(4 + 24);
  [2, 0, 2, 1, 1, 1, 1].forEach((v, k) => b.writeUInt32LE(v, k * 4));
  const r = wlan.parseRadio(b);
  assert.equal(wlan.radioOn(r), true);
  b.writeUInt32LE(2, 20);
  assert.equal(wlan.radioOn(wlan.parseRadio(b)), false);
  assert.equal(wlan.radioOn(null), true); // not told: as if it were on
});
test('the profile: nothing in a name or password can break it', () => {
  const [n] = parse({ ssid: 'A&B <"\'>' });
  const x = wlan.profileXml(n, 'p<&>"\'word');
  assert.match(x, /<name>A&#38;B &#60;&#34;&#39;&#62;<\/name>/);
  assert.match(x, /<hex>412642203C22273E<\/hex>/);
  assert.match(x, /<authentication>WPA2PSK<\/authentication><encryption>AES</);
  assert.match(x, /<keyType>passPhrase<\/keyType><protected>false<\/protected><keyMaterial>p&#60;&#38;&#62;&#34;&#39;word</);
  assert.match(wlan.profileXml(n, 'a'.repeat(64)), /networkKey/);
  assert.match(wlan.profileXml(parse({ ssid: 'x', auth: 9 })[0], 'password'), /WPA3SAE/);
  const open = wlan.profileXml(parse({ ssid: 'x', secured: 0, auth: 1, cipher: 0 })[0]);
  assert.match(open, /<authentication>open<\/authentication><encryption>none</);
  assert.ok(!open.includes('sharedKey'));
  assert.deepEqual(['1234567', '12345678', 'a'.repeat(63), 'a'.repeat(64), 'z'.repeat(64), 'пароль12', undefined].map(wlan.goodPassword), [false, true, true, true, false, false, false]);
});
test('joining: when it is over', () => {
  const run = (...steps) => { const f = wlan.follow('me', 0); let r = null; for (const [t, state, id] of steps) if ((r = f(state, id, t)) !== null) break; return r; };
  assert.equal(run([300, 'connected', 'other'], [600, 'idle'], [900, 'joining'], [2000, 'connected', 'me']), true);
  assert.equal(run([300, 'joining'], [600, 'off'], [1000, 'joining'], [2000, 'connected', 'me']), true); // a second try of Windows'
  assert.equal(run([300, 'joining'], [600, 'off'], [2200, 'off']), false);
  assert.equal(run([300, 'joining'], [5000, 'connected', 'other']), false);
  assert.equal(run([300, 'off'], [3000, 'off']), null);
  assert.equal(run([300, 'off'], [6400, 'off']), false);
  assert.equal(run([300, 'joining'], [30500, 'joining']), false);
});

// wifi-worker.js with a pretended Windows: the password of "c" is "rightpass".
const FAKE = `
const { workerData, parentPort } = require('worker_threads');
const real = require(workerData + '/wlan.js');
const nets = [{ id: 'a', name: 'home', kind: 'password', auth: 7, profile: 'home', connected: true }, { id: 'c', name: 'cafe', kind: 'password', auth: 7, profile: '', connected: false }];
const log = [];
let state = 'connected', password = '';
const to = (id) => { for (const n of nets) n.connected = n.id === id; state = id ? 'connected' : 'off'; };
const fake = { ...real, open() {}, close() {}, adapter: () => ({ state }), radio: () => null, scan() {}, networks: () => nets.map((n) => ({ signal: 50, secured: true, ...n })),
  writeProfile(_i, x) { log.push('write'); password = (/<keyMaterial>(.*)<\\/keyMaterial>/.exec(x) || [])[1]; nets[1].profile = 'cafe'; },
  forget(_i, p) { log.push('forget ' + p); nets.find((n) => n.profile === p).profile = ''; },
  readProfile: () => null, leave() { to(''); },
  join(_i, p) { log.push('join ' + p); if (p === 'home') return to('a'); state = 'joining'; for (const n of nets) n.connected = false; setTimeout(() => to(password === 'rightpass' ? 'c' : ''), 400); } };
require.cache[require.resolve(workerData + '/wlan.js')].exports = fake;
require(workerData + '/wifi-worker.js');
parentPort.on('message', (m) => { if (m === 'log') parentPort.postMessage({ log }); });
`;
test('a wrong password is not kept, and the network from before comes back; the right one joins', async () => {
  const w = new Worker(FAKE, { eval: true, workerData: path.join(__dirname, '..', 'src').replace(/\\/g, '/') });
  const ask = (m, is) => new Promise((resolve, reject) => { const on = (x) => { if (x.error) reject(new Error(x.error)); else if (is(x)) { w.off('message', on); resolve(x); } }; w.on('message', on); w.postMessage(m); });
  let id = 0;
  const call = async (cmd, ...args) => { const mine = ++id; return (await ask({ id: mine, cmd, args }, (x) => x.id === mine)).result; };
  try {
    assert.deepEqual(await call('join', 'c', 'short'), { ok: false, password: true });
    const wrong = call('join', 'c', 'wrongpass');
    assert.equal((await call('state', { list: true })).joining, 'c'); // answered meanwhile
    assert.deepEqual(await wrong, { ok: false, password: true });
    let s = await call('state', { list: true });
    assert.deepEqual([s.name, s.joining, s.networks.map((n) => n.saved)], ['home', null, [true, false]]);
    assert.ok(!/wrongpass|profile/.test(JSON.stringify(s))); // the page is told no more than it needs
    assert.deepEqual(await call('join', 'c', 'rightpass'), { ok: true });
    s = await call('state', { list: true });
    assert.deepEqual([s.name, s.networks.map((n) => n.saved)], ['cafe', [true, true]]);
    assert.deepEqual((await ask('log', (x) => x.log)).log, ['write', 'join cafe', 'forget cafe', 'join home', 'write', 'join cafe']);
  } finally { await w.terminate(); }
});
