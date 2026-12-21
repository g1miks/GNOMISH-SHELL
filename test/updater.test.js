// Updates: which version is newer, the signed note, and a download that is cut short, damaged or held up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { create, newer, readNote, updateDir, Paused, Busy } = require('../src/updater');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const sign = (note, key = privateKey) => {
  const payload = JSON.stringify(note);
  return JSON.stringify({ payload, signature: crypto.sign(null, Buffer.from(payload), key).toString('base64') });
};

// A folder with a small "setup" zip and a server that hands it out like GitHub. The name has letters
// outside the code page, as a user's folder may.
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'gnomish-upd-Ж漢-'));
const TAR = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
function makeZip(version) {
  const top = path.join(box, 'zip-' + version, 'Gnomish Shell Setup');
  fs.mkdirSync(path.join(top, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(top, 'Gnomish Setup.exe'), crypto.randomBytes(400000));
  fs.writeFileSync(path.join(top, 'Read me.txt'), 'x');
  fs.writeFileSync(path.join(top, 'resources', 'app', 'package.json'), JSON.stringify({ version }));
  execFileSync(TAR, ['-a', '-c', '-f', 'z.zip', 'Gnomish Shell Setup'], { cwd: path.dirname(top) });
  return fs.readFileSync(path.join(path.dirname(top), 'z.zip'));
}
const zip = makeZip('1.2.0');
const noteFor = (over = {}) => ({ app: 'gnomish-shell', version: '1.2.0', file: 'Setup-1.2.0.zip', size: zip.length, sha256: crypto.createHash('sha256').update(zip).digest('hex'), notes: { ru: ['a'] }, ...over });
let served = { note: sign(noteFor()), body: zip, cutAt: 0 };
let asked = [];
const server = http.createServer((q, r) => {
  asked.push(q.url + (q.headers.range ? ' ' + q.headers.range : ''));
  if (/update\.json\?t=\d+$/.test(q.url)) { r.statusCode = served.note ? 200 : 404; return r.end(served.note || ''); }
  const from = q.headers.range ? Number(q.headers.range.match(/\d+/)[0]) : 0;
  r.writeHead(from ? 206 : 200, { 'content-length': served.body.length - from });
  if (served.cutAt) { r.write(served.body.subarray(from, served.cutAt), () => setTimeout(() => r.destroy(), 50)); return; }
  r.end(served.body.subarray(from));
});
let releases;
test.before(() => new Promise((ok) => { server.listen(0, '127.0.0.1', () => { releases = `http://127.0.0.1:${server.address().port}`; ok(); }); }));
test.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(box, { recursive: true, force: true }); });
let n = 0;
function copy(current = '1.1.0') {
  const dir = path.join(box, 'copy' + ++n, 'Gnomish Shell');
  fs.mkdirSync(dir, { recursive: true });
  asked = [];
  served = { note: sign(noteFor()), body: zip, cutAt: 0 };
  return create({ dir, current, fetch, releases, publicKey: PUB });
}

test('newer compares numbers, not letters', () => {
  assert.ok(newer('0.10.0', '0.9.9'));
  assert.ok(newer('1.0.0', '0.99.99'));
  assert.ok(!newer('0.4.2', '0.4.2'));
  assert.ok(!newer('0.4.1', '0.4.2'));
  assert.ok(!newer('nonsense', '0.0.1'));
});
test('a note counts only with the right signature, and only a sensible one', () => {
  assert.equal(readNote(sign(noteFor()), PUB).version, '1.2.0');
  assert.throws(() => readNote(sign(noteFor(), crypto.generateKeyPairSync('ed25519').privateKey), PUB), /signature/);
  const altered = JSON.parse(sign(noteFor()));
  altered.payload = altered.payload.replace('1.2.0', '1.3.0');
  assert.throws(() => readNote(JSON.stringify(altered), PUB), /signature/);
  assert.throws(() => readNote(sign(noteFor())), /signature/); // the author's own key is another one
  assert.throws(() => readNote(sign(noteFor({ file: '../x.zip' })), PUB), /understood/);
  assert.throws(() => readNote(sign(noteFor({ version: '1.2.0/..' })), PUB), /understood/);
});
test('a new version is fetched, checked and laid out like an installed one', async () => {
  const u = copy();
  assert.equal((await u.check()).version, '1.2.0');
  assert.equal(await u.download(), '1.2.0');
  assert.equal(u.ready(), '1.2.0');
  assert.deepEqual(fs.readdirSync(path.join(u.root, 'app')).sort(), ['Gnomish Shell.exe', 'resources']);
  assert.deepEqual(fs.readdirSync(u.root).sort(), ['app', 'state.json']);
  asked = [];
  assert.equal(await u.download(), '1.2.0'); // not twice
  assert.deepEqual(asked, []);
});
test('the same or an older version, or a release without a note, is no update', async () => {
  assert.equal(await copy('1.2.0').check(), null);
  assert.equal(await copy('1.3.0').check(), null);
  const u = copy();
  served.note = null;
  assert.equal(await u.check(), null);
  assert.ok(u.view().checked);
});
test('a download cut short goes on where it stopped', async () => {
  const u = copy();
  await u.check();
  served.cutAt = 150000;
  await assert.rejects(u.download());
  served.cutAt = 0;
  assert.equal(await u.download(), '1.2.0');
  assert.match(asked.at(-1), /bytes=150000-/);
});
test('a damaged package is thrown away', async () => {
  const u = copy();
  await u.check();
  served.body = Buffer.from(zip);
  served.body[1000] ^= 1;
  await assert.rejects(u.download(), /damaged/);
  assert.equal(u.ready(), null);
  assert.deepEqual(fs.readdirSync(u.root), ['state.json']);
});
test('a package of another version than the note says is not used', async () => {
  const u = copy();
  served.note = sign(noteFor({ version: '1.4.0' }));
  await u.check();
  await assert.rejects(u.download(), /package is version/);
  assert.equal(u.ready(), null);
});
test('a game holds the download up; two do not download at once', async () => {
  const u = copy();
  await u.check();
  await assert.rejects(u.download({ paused: () => true }), Paused);
  const [a, b] = await Promise.allSettled([u.download(), u.download()]);
  assert.equal(a.value, '1.2.0');
  assert.ok(b.reason instanceof Busy);
});
test('the daily look: once a day, not again and again after a failure', async () => {
  const u = copy();
  await u.auto(() => false);
  assert.equal(u.ready(), '1.2.0');
  asked = [];
  await u.auto(() => false);
  assert.deepEqual(asked, []);
  const bad = copy();
  served.note = '{"payload":"x","signature":"eA=="}';
  await bad.auto(() => false);
  asked = [];
  await bad.auto(() => false);
  assert.deepEqual(asked, []);
});
test('a version that was taken back is not offered again', async () => {
  const u = copy();
  await u.check();
  await u.download();
  fs.writeFileSync(path.join(u.root, 'gave-up'), '1.2.0\r\n');
  assert.deepEqual(u.atStart({ auto: true }), { failed: '1.2.0' });
  assert.equal(u.ready(), null);
  assert.equal(u.available(), null);
});
test('nothing is swapped when switched off, or while Gnomish Center is open', async () => {
  const u = copy();
  await u.check();
  await u.download();
  assert.deepEqual(u.atStart({ auto: false }), {});
  assert.deepEqual(u.atStart({ auto: true, mayLeave: () => false }), {});
  assert.equal(updateDir('C:\\P\\Gnomish Shell'), 'C:\\P\\Gnomish Shell Update');
});
