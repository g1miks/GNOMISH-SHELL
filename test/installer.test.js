const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const load = Module._load;
Module._load = (name, ...rest) => (name === 'electron' ? { app: { getPath: () => os.tmpdir(), getLocale: () => 'en' }, shell: {} } : load(name, ...rest));
const { swapIn } = require('../src/center/installer');
Module._load = load;

const make = (dir, text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'version'), text); };
const read = (dir) => fs.readFileSync(path.join(dir, 'version'), 'utf8');
const inTemp = async (fn) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-install-'));
  try { await fn(path.join(root, 'Shell'), path.join(root, 'Shell.new')); } finally { fs.rmSync(root, { recursive: true, force: true }); }
};
// Windows refuses to move the folder `held`, `times` times.
async function holding(held, times, fn) {
  const real = fs.promises.rename;
  let left = times;
  fs.promises.rename = (from, to) => (from === held && left-- > 0 ? Promise.reject(Object.assign(new Error('held'), { code: 'EPERM' })) : real(from, to));
  try { await fn(); } finally { fs.promises.rename = real; }
}

test('the new copy takes the place of the old one, also when Windows holds it for a moment', () => inTemp(async (dir, staging) => {
  make(staging, 'new');
  await swapIn(staging, dir); // the first time there is no old one
  assert.equal(read(dir), 'new');
  make(staging, 'newer');
  await holding(staging, 2, () => swapIn(staging, dir));
  assert.equal(read(dir), 'newer');
}));
test('a new copy that cannot be moved leaves the old one as it was', () => inTemp(async (dir, staging) => {
  make(dir, 'old');
  make(staging, 'new');
  await holding(staging, Infinity, () => assert.rejects(swapIn(staging, dir, 2), /held/));
  assert.equal(read(dir), 'old');
}));
test('over a folder a program sits in, the files are copied', () => inTemp(async (dir, staging) => {
  make(dir, 'old');
  make(staging, 'new');
  await holding(dir, Infinity, () => swapIn(staging, dir));
  assert.equal(read(dir), 'new');
}));
