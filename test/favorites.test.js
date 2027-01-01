// The pinned apps: what the user pinned stays pinned, also while a program is away for a moment.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gnomish-pins-'));
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'electron' ? { app: { getPath: () => dir, getLocale: () => 'en' }, nativeImage: {}, shell: {} } : load.call(this, name, ...rest); };
const apps = require('../src/apps');
Module._load = load;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const file = path.join(dir, 'favorites.json');
const pins = (...ids) => fs.writeFileSync(file, JSON.stringify(ids.map((n) => 'lnk:' + n)));
const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')).map((id) => id.slice(4));
// The programs Windows has just now.
function there(...names) {
  fs.writeFileSync(path.join(dir, 'catalog-cache.json'), JSON.stringify(names.map((n) => ({ id: 'lnk:' + n.toLowerCase(), name: n, launch: n, iconSource: null, aliases: [] }))));
  apps.loadCachedCatalog();
  return apps.loadFavorites().map((id) => id.slice(4));
}

test('a pinned app that is away comes back to its place', () => {
  pins('discord', 'firefox', 'steam');
  assert.deepEqual(there('Firefox', 'Steam'), ['firefox', 'steam']);
  assert.deepEqual(saved(), ['discord', 'firefox', 'steam']);
  assert.deepEqual(there('Discord', 'Firefox', 'Steam'), ['discord', 'firefox', 'steam']);
});

test('what the user does meanwhile holds, and the one that is away is kept', () => {
  pins('firefox', 'discord', 'steam');
  there('Firefox', 'Steam', 'Telegram');
  apps.saveFavorites(['lnk:telegram', 'lnk:firefox']); // Steam unpinned, Telegram pinned
  assert.deepEqual(saved(), ['telegram', 'firefox', 'discord']);
  apps.saveFavorites(['lnk:telegram', 'lnk:firefox'], ['lnk:discord']); // removed from the computer
  assert.deepEqual(saved(), ['telegram', 'firefox']);
});

test('the same program by another shortcut', () => {
  pins('c:\\users\\me\\desktop\\steam.lnk');
  assert.deepEqual(there('Firefox', 'Steam'), ['steam']);
});

test('a damaged file is not written over', () => {
  fs.writeFileSync(file, '["lnk:fire');
  there('Firefox', 'Steam');
  assert.equal(fs.readFileSync(file, 'utf8'), '["lnk:fire');
});
