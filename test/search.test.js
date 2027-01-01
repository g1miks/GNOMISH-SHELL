// "Search Windows" in the overview: the list of settings, and the thread that comes and goes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { parse, tidy, finder } = require('../src/settings-list');
const { makeSystemSearch } = require('../src/syssearch');

const entry = ({ name, words = '', nodes = [], link, host = '', flags = '', condition = '', font = 'Segoe Fluent Icons' }) => `<SearchableContent${flags ? ' ' + flags : ''}><Filename>x</Filename>
  <ApplicationInformation>${link ? `<DeepLink>${link}</DeepLink>` : ''}<FontFamily>${font}</FontFamily><Glyph>G</Glyph></ApplicationInformation>
  <SettingIdentity>${nodes.length ? `<SettingPaths><Path>${nodes.map(([t, v]) => `<Node Type="${t}">${v}</Node>`).join('')}</Path></SettingPaths>` : ''}${host ? `<HostID>${host}</HostID>` : ''}</SettingIdentity>
  <SettingInformation><Description>${name}</Description><HighKeywords>${words}</HighKeywords></SettingInformation>${condition ? `<Condition>${condition}</Condition>` : ''}</SearchableContent>`;
const list = (...items) => `<PCSettings>${items.map(entry).join('\n')}</PCSettings>`;
const SOUND = [['Page', 'Audio']];

test('settings: what each entry opens', () => {
  const got = parse(list(
    { name: 'Sound', nodes: SOUND },
    { name: 'Mono', nodes: [...SOUND, ['Group', 'g'], ['Setting', 'Mono_Toggle']] },
    { name: 'Firewall', link: 'Microsoft.WindowsFirewall\\PageConfigureApps' },
    { name: 'Mouse', link: 'Microsoft.Mouse' },
    { name: 'Internet', link: '%windir%\\system32\\rundll32.exe shell32.dll,Control_RunDLL inetcpl.cpl,,2' },
    { name: 'Account', link: 'AccountProtection', host: '{6E6DDBCB-9C89-434B-A994-D5F22239523B}', font: 'Segoe MDL2 Assets' },
    { name: 'Help', link: 'ms-contact-support://?a=1&amp;b=2' },
    { name: 'Unknown', link: 'who knows' },
  )).map((x) => [x.name, x.kind, x.to, x.at]);
  assert.deepEqual(got, [
    ['Sound', 'page', 'Audio', ''],
    ['Mono', 'page', 'Audio', 'Mono_Toggle'],
    ['Firewall', 'panel', 'Microsoft.WindowsFirewall', 'PageConfigureApps'],
    ['Mouse', 'panel', 'Microsoft.Mouse', ''],
    ['Internet', 'run', '%windir%\\system32\\rundll32.exe', 'shell32.dll,Control_RunDLL inetcpl.cpl,,2'],
    ['Account', 'security', 'AccountProtection', ''],
    ['Help', 'address', 'ms-contact-support://?a=1&b=2', ''],
  ]);
});

test('settings: nothing that this Windows does not have', () => {
  const xml = list(
    { name: 'New', nodes: SOUND, flags: 'IncludeWithFeature="60813048"' },
    { name: 'Old', nodes: SOUND, flags: 'ExcludeWithFeature="60813048"' },
    { name: 'Worded', nodes: SOUND, flags: 'IncludeWithFeature="SettingsKeywordsCleanup"' },
    { name: 'Gone', nodes: [['Page', 'SettingsPagePCSystemBluetooth']] },
    { name: 'Server', nodes: SOUND, condition: 'shcond://v1#IsServer;0' },
  );
  assert.deepEqual(parse(xml, () => false).map((x) => x.name), ['Old', 'Worded']);
});

const SETTINGS = tidy(parse(list(
  { name: 'Звуковой сигнал клавиш', nodes: [['Page', 'Keys'], ['Setting', 'Beep']] },
  { name: 'Параметры звука', words: 'динамик;громкость', nodes: SOUND, flags: 'ExcludeWithFeature="SettingsKeywordsCleanup"' },
  { name: 'Параметры звука', words: 'наушники, громкость', nodes: SOUND, flags: 'IncludeWithFeature="SettingsKeywordsCleanup"' },
  { name: 'Монозвук', words: 'bluetooth;ещё один', nodes: [...SOUND, ['Setting', 'Mono']] },
  { name: 'Включить монозвук', nodes: [...SOUND, ['Setting', 'Mono']] },
  { name: 'Sound settings', nodes: [['Page', 'English']] },
)));

test('settings: an entry that is there twice is one, with the words of both', () => {
  const sound = SETTINGS.filter((x) => x.name === 'Параметры звука');
  assert.equal(sound.length, 1);
  assert.equal(sound[0].words, 'динамик;громкость;наушники');
  assert.equal(SETTINGS.find((x) => x.name === 'Монозвук').page, 'Параметры звука');
});

test('settings: the best first', () => {
  const find = finder(SETTINGS), names = (q, n) => find(q, n).map((x) => x.name);
  assert.deepEqual(names('звук'), ['Параметры звука', 'Звуковой сигнал клавиш'], 'the page comes first, whatever its name begins with');
  assert.deepEqual(names('sound'), ['Sound settings']);
  assert.deepEqual(names('  НАУШ '), ['Параметры звука'], 'by a word that is not in the name');
  assert.deepEqual(names('еще'), ['Монозвук'], 'е stands for ё');
  assert.deepEqual(names('сигнал звук'), ['Звуковой сигнал клавиш'], 'words in any order');
  assert.deepEqual(names('монозвук'), ['Монозвук'], 'one row for what opens the same');
  assert.deepEqual(names('"*%!'), []);
  assert.equal(names('з', 1).length, 1);
});

function rig(t) {
  const made = [], log = [], did = [];
  const s = makeSystemSearch({
    keep: 'x', icon: async (f) => 'icon of ' + f, log: (...a) => log.push(a.join(' ')),
    openPath: async (f) => { did.push(['path', f]); return ''; }, showFile: (f) => { did.push(['show', f]); return true; }, openAddress: async (u) => { did.push(['address', u]); return true; }, run: async (f, p) => { did.push(['run', f.replace(/^.*\\/, ''), p]); return true; },
  }, () => {
    const w = new EventEmitter();
    w.got = [];
    w.unref = () => {};
    w.postMessage = (m) => { w.got.push(m); if (w.answers && m.id) queueMicrotask(() => w.emit('message', { id: m.id, answer: w.answers(m) })); };
    made.push(w);
    return w;
  });
  t.after(() => s.stop());
  return { s, made, log, did };
}
const ANSWER = {
  settings: [{ name: 'Mono', kind: 'page', to: 'Audio', at: 'Mono', page: 'Sound', glyph: 'G' }, { name: 'Firewall', kind: 'panel', to: 'Microsoft.WindowsFirewall', at: 'Page', page: '', glyph: '' }],
  files: [{ name: 'a.txt', file: 'C:\\a.txt', where: 'Documents', folder: false }, { name: 'Music', file: 'C:\\Music', where: '', folder: true }], reading: false,
};

test('search: no thread until it is asked for, and none a little after the overview has closed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { s, made } = rig(t);
  s.rest();
  assert.equal(made.length, 0);
  s.start();
  s.start();
  assert.equal(made.length, 1);
  s.rest();
  t.mock.timers.tick(3000);
  s.start(); // opened again in time
  t.mock.timers.tick(60000);
  assert.equal(s.running(), true);
  s.rest();
  t.mock.timers.tick(5000);
  assert.equal(s.running(), false);
  assert.deepEqual(made[0].got, ['stop']);
});

test('search: the page gets names and keys, and opens only what was found', async (t) => {
  const { s, made, did } = rig(t);
  s.start();
  made[0].answers = (m) => (m.page ? true : ANSWER);
  const got = await s.find('x');
  assert.equal(got.files[0].icon, 'icon of C:\\a.txt');
  assert.equal(got.files[1].icon, null);
  assert.ok(got.settings.every((x) => !('to' in x)));
  for (const x of [...got.settings, ...got.files]) assert.equal(await s.open(s.what(x.key)), true);
  assert.equal(made[0].got.at(-1).page, 'page=Audio&target=Mono');
  assert.deepEqual(did, [['run', 'control.exe', '/name Microsoft.WindowsFirewall /page Page'], ['path', 'C:\\a.txt'], ['path', 'C:\\Music']]);
  assert.equal(s.what('f:C:\\Windows\\other.exe'), undefined);
});

test('search: a script is shown in its folder, never run', async (t) => {
  const { s, did } = rig(t);
  for (const f of ['C:\\a.js', 'C:\\b.BAT', 'C:\\c.ps1', 'C:\\d.reg']) await s.open({ file: f });
  await s.open({ file: 'C:\\e.json' });
  await s.open({ file: 'C:\\f.docx' });
  assert.deepEqual(did.map((x) => x[0]), ['show', 'show', 'show', 'show', 'path', 'path']);
});

test('search: a thread that dies answers with nothing and is there again for the next question', async (t) => {
  const { s, made } = rig(t);
  const waiting = s.find('x');
  made[0].emit('exit');
  assert.deepEqual(await waiting, { settings: [], files: [], reading: false });
  const next = s.find('y');
  assert.equal(made.length, 2);
  made[1].emit('message', { id: made[1].got[0].id, answer: ANSWER });
  assert.equal((await next).files.length, 2);
});
