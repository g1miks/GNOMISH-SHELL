const test = require('node:test');
const assert = require('node:assert');
const { find, matcher } = require('../src/renderer/owner');

const APPS = [
  { id: 'discord', exe: 'C:\\Users\\Me\\AppData\\Local\\Discord\\Discord.exe' },
  { id: 'faceit', exe: 'C:\\Users\\Me\\AppData\\Local\\FACEIT\\FACEIT-launcher.exe' },
  { id: 'steam', exe: 'C:\\Program Files (x86)\\Steam\\Steam.exe' },
  { id: 'valorant', exe: 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe', folder: 'C:\\Riot Games\\VALORANT\\live' },
  { id: 'riot', exe: 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe' },
  { id: 'rust', folder: 'D:\\SteamLibrary\\steamapps\\common\\Rust' },
  { id: 'code', exe: 'C:\\Programs\\Code\\Code.exe' },
  { id: 'claude', aumid: 'Claude_pzs8sxrjxfjjc!Claude' },
];
const whose = (exe) => (find(APPS, exe) || {}).id;

test('a running program is found in the list though its shortcut names another file', () => {
  assert.equal(whose('C:\\Users\\Me\\AppData\\Local\\Discord\\app-1.0.9275\\Discord.exe'), 'discord');
  assert.equal(whose('C:\\Users\\Me\\AppData\\Local\\FACEIT\\app-1.0.0.7586\\faceit.exe'), 'faceit');
  assert.equal(whose('C:\\Program Files (x86)\\Steam\\bin\\cef\\cef.win64\\steamwebhelper.exe'), 'steam');
  assert.equal(whose('C:\\Riot Games\\Riot Client\\RiotClientElectron\\Riot Client.exe'), 'riot');
  assert.equal(whose('C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe'), 'valorant');
  assert.equal(whose('d:\\steamlibrary\\steamapps\\common\\rust\\RustClient.exe'), 'rust');
  assert.equal(whose('C:\\Programs\\Code\\Code.exe'), 'code');
  assert.equal(whose('C:\\Program Files\\WindowsApps\\Claude_20.1.0.0_x64__pzs8sxrjxfjjc\\app\\claude.exe'), 'claude');
});
test('a program is not taken for another one that lives near it', () => {
  assert.equal(whose('D:\\SteamLibrary\\steamapps\\common\\Rust Staging\\RustClient.exe'), undefined);
  assert.equal(whose('C:\\Program Files (x86)\\Steam\\steamapps\\common\\Game\\game.exe'), undefined);
  assert.equal(whose('C:\\Programs\\Code\\bin\\helper.exe'), undefined);
  assert.equal(whose('C:\\Riot Games\\Riot Client\\RiotClientServices.exe'), 'riot'); // not the game it also starts
  assert.equal(matcher({ id: 'x' }), null);
});
