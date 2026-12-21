// The texts of the shell and of Gnomish Center: complete in both languages, and no Russian in the English ones.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const texts = require('../src/renderer/texts');

const src = path.join(__dirname, '..', 'src');
const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');
const RUSSIAN = /[а-яё]/i;
const page = {};
new Function('window', read('center/i18n.js'))(page);
// Every text of a table with sample values, as [key, text].
const said = (table) => Object.entries(table).map(([k, v]) => [k, JSON.stringify(typeof v === 'function' ? v('1', '2', '3', 'off') : v)]);

for (const [name, table] of [['shell', texts.LANGS], ['Gnomish Center', page.I18N]]) {
  test(name + ': both languages have the same texts', () => {
    assert.deepEqual(Object.keys(table.en).sort(), Object.keys(table.ru).sort());
    for (const k of Object.keys(table.en)) assert.equal(typeof table.en[k], typeof table.ru[k], k);
  });
  test(name + ': the English is English', () => assert.deepEqual(said(table.en).filter(([, t]) => RUSSIAN.test(t)), []));
}

test('every text the shell asks for exists', () => {
  const missing = [];
  for (const f of fs.readdirSync(src, { recursive: true }).filter((x) => /\.(js|html)$/.test(x) && !/^center|texts\.js$/.test(x))) {
    const s = read(f);
    const keys = [...s.matchAll(/data-t(?:-\w+)?="(\w+)"/g)].map((m) => m[1]);
    for (const m of s.matchAll(/\btr\(([^)]*)\)/g)) keys.push(...[...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]));
    for (const k of keys) if (!(k in texts.LANGS.en)) missing.push(f + ': ' + k);
  }
  assert.deepEqual(missing, []);
  assert.throws(() => texts.text('en', 'no such text'));
});
test('the pages have no Russian of their own', () => {
  for (const f of ['renderer/topbar.html', 'renderer/overview.html', 'renderer/popover.html', 'renderer/notice.html', 'renderer/recorder.html', 'renderer/switcher.html', 'renderer/switcher.js', 'renderer/live.js', 'renderer/topbar.js', 'renderer/overview.js', 'center/index.html']) assert.ok(!RUSSIAN.test(read(f)), f);
});
test('dates', () => {
  const d = new Date(2026, 11, 3, 0, 5, 9);
  const en = texts.dates('en'), ru = texts.dates('ru');
  assert.deepEqual([en.weekdayShort(d), en.day(d), en.time(d), en.seconds(d), en.weekday(d), en.month(d), en.full(d)], ['Thu', 'Dec 3', '00:05', '00:05:09', 'Thursday', 'December', 'December 3, 2026']);
  assert.deepEqual([ru.time(d), ru.weekday(d), ru.month(d), ru.full(d)], ['00:05', 'Четверг', 'Декабрь', '3 декабря 2026']);
  assert.deepEqual(en.weekHeads, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.deepEqual(ru.weekHeads, ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']);
});
test('settings: English unless Russian was chosen', () => {
  const prefs = require('../src/prefs');
  assert.equal(prefs.DEFAULTS.language, 'en');
  assert.deepEqual(prefs.CHOICES.language, ['en', 'ru']);
});
