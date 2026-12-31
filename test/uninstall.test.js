// Which uninstaller belongs to an icon of the app list: the wrong one would remove the wrong program.
const test = require('node:test');
const assert = require('node:assert');
const { match, command, splitCommand, find } = require('../src/uninstall');

const P = 'C:\\Program Files (x86)', L = 'C:\\Users\\me\\AppData\\Local';
const prog = (key, name, more) => ({ key, name, command: '', quietCommand: '', location: '', icon: '', path: [1, key], ...more });
const LIST = [
  prog('Steam', 'Steam', { command: P + '\\Steam\\uninstall.exe', icon: P + '\\Steam\\uninstall.exe' }),
  prog('Steam App 252490', 'Rust', { command: `"${P}\\Steam\\steam.exe" steam://uninstall/252490` }), // Steam says no folder
  prog('Steam App 730', 'Counter-Strike 2', { command: `"${P}\\Steam\\steam.exe" steam://uninstall/730`, location: 'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive' }),
  prog('Riot Game Riot_Client.', 'Riot Client ', { command: '"C:\\Riot Games\\Riot Client\\RiotClientServices.exe" --uninstall-product=Riot_Client --uninstall-patchline=', location: 'C:/Riot Games/Riot Client' }),
  prog('Riot Game valorant.live', 'VALORANT', { command: '"C:\\Riot Games\\Riot Client\\RiotClientServices.exe" --uninstall-product=valorant --uninstall-patchline=live', location: 'C:/Riot Games/VALORANT/live' }),
  prog('Google Chrome', 'Google Chrome', { command: '"C:\\Program Files\\Google\\Chrome\\Application\\1.2\\Installer\\setup.exe" --uninstall', location: 'C:\\Program Files\\Google\\Chrome\\Application' }),
  prog('abcdef', 'YouTube', { command: '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --uninstall-app-id=abcdef' }),
  prog('Discord', 'Discord', { command: L + '\\Discord\\Update.exe --uninstall', quietCommand: L + '\\Discord\\Update.exe --uninstall -s', location: L + '\\Discord' }),
  prog('{11111111-2222-3333-4444-555555555555}', 'Node.js', { command: 'MsiExec.exe /I{11111111-2222-3333-4444-555555555555}' }),
  prog('Loose', 'Loose tool', { command: '"C:\\Program Files\\un.exe"', location: 'C:\\Program Files\\' }),
];
const of = (name, target, args = '', url = '') => match({ name, target, args, url }, LIST)?.name ?? null;

test('a game is never taken for the launcher it lives in', () => {
  assert.equal(of('Rust', '', '', 'steam://rungameid/252490'), 'Rust');
  assert.equal(of('Rust', P + '\\Steam\\steam.exe', '-applaunch 252490'), 'Rust');
  assert.equal(of('Rust', P + '\\Steam\\steamapps\\common\\Rust\\RustClient.exe'), 'Rust');
  assert.equal(of('Some mod', P + '\\Steam\\steamapps\\common\\Unknown\\mod.exe'), null);
  assert.equal(of('Gone', '', '', 'steam://rungameid/999'), null);
  assert.equal(of('CS', 'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive\\game\\cs2.exe'), 'Counter-Strike 2');
  assert.equal(of('Steam', P + '\\Steam\\Steam.exe'), 'Steam');
  assert.equal(of('VALORANT', 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe', '--launch-product=valorant --launch-patchline=live'), 'VALORANT');
  assert.equal(of('LoL', 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe', '--launch-product=league_of_legends'), null);
  assert.equal(of('Riot Client', 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe'), 'Riot Client ');
});
test('a site kept as an app is not the browser', () => {
  const proxy = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome_proxy.exe';
  assert.equal(of('YouTube', proxy, '--profile-directory=Default --app-id=abcdef'), 'YouTube');
  assert.equal(of('Mail', proxy, '--app-id=zzzzzz'), null);
  assert.equal(match({ name: 'Browser', target: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }, LIST.filter((p) => p.key === 'abcdef')), null); // Windows does not let the browser itself be removed
  assert.equal(of('Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'), 'Google Chrome');
});
test('by the folder, by the name, and by no folder that others share', () => {
  assert.equal(of('Discord', L + '\\Discord\\Update.exe', '--processStart Discord.exe'), 'Discord');
  assert.equal(of('Node.js', 'C:\\Program Files\\nodejs\\node.exe'), 'Node.js');
  assert.equal(of('Portable', 'C:\\Program Files\\Portable\\p.exe'), null); // "Loose tool" says it lives in Program Files itself
});
test('command lines, quoted or not', () => {
  const there = (f) => f === 'C:\\Program Files\\Win RAR\\uninstall.exe';
  assert.deepEqual(splitCommand('"C:\\A b\\un.exe" /S', there), ['C:\\A b\\un.exe', '/S']);
  assert.deepEqual(splitCommand('C:\\Program Files\\Win RAR\\uninstall.exe /x', there), ['C:\\Program Files\\Win RAR\\uninstall.exe', '/x']);
  assert.deepEqual(splitCommand('winget.exe uninstall X', there), ['winget.exe', 'uninstall X']);
  assert.deepEqual(splitCommand('', there), ['', '']);
});
test('how it is removed', () => {
  const all = () => true, none = () => false, by = (name) => LIST.find((p) => p.name === name);
  assert.deepEqual(command(by('Node.js'), none), { file: 'msiexec.exe', params: '/X{11111111-2222-3333-4444-555555555555} /passive /norestart', quiet: false });
  assert.deepEqual(command(by('Discord'), all), { file: L + '\\Discord\\Update.exe', params: '--uninstall -s', quiet: true });
  assert.equal(command(by('Riot Client '), all).quiet, false);
  assert.equal(command(by('Discord'), none), null); // its uninstaller is no longer there
  const inno = prog('{X}_is1', 'T', { command: '"C:\\T\\unins000.exe"', quietCommand: '"C:\\T\\unins000.exe" /SILENT' });
  assert.deepEqual(command(inno, all), { file: 'C:\\T\\unins000.exe', params: '/VERYSILENT /NORESTART', quiet: true });
});
test('apps of the Store, but not the Store itself', () => {
  assert.deepEqual(find({ name: 'Notes', aumid: 'Some.Notes_8wekyb3d8bbwe!App' }), { name: 'Notes', quiet: true, store: { name: 'Some.Notes', family: 'Some.Notes_8wekyb3d8bbwe' } });
  assert.equal(find({ name: 'Store', aumid: 'Microsoft.WindowsStore_8wekyb3d8bbwe!App' }), null);
  assert.equal(find({ name: 'x', aumid: "a'; calc #_8wekyb3d8bbwe!App" }), null); // goes into a command line
});
