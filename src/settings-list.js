// The settings of Windows, as Windows' own search knows them: a list the Settings app comes with (names and words to find
// them by, in the language of Windows) and what opens each. Nothing here asks Windows; search-worker.js does.
const plain = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const inside = (xml, re) => plain((xml.match(re) || [])[1] || '').trim();

// Many are there twice, for with and without something Windows is trying out. Of those that only change the wording both
// stay; what is only there with something new may not be there at all.
const WORDING = /KeywordsCleanup|RemoveActionWords|SettingsL3Search/;
const shown = (flags) => !/IncludeWithFeature/.test(flags) || WORDING.test(flags);

// Pages that are only left in the list: Windows 11 no longer has them, or has them on a few computers (a modem, a cloud
// PC). Asked for one, Settings stays where it was.
const GONE = new Set(['AppUpdates', 'C2D', 'CloudPC', 'Flights', 'NetworkMobileBroadband', 'PCSystemBluetooth', 'PCSystemDevices', 'TimeRegionKeyboard'].map((p) => 'SettingsPage' + p));

// What an entry opens: { kind, to, at } or null.
//   page:     a page of Settings and the setting on it
//   panel:    an item of the Control Panel and a page of it
//   run:      a program and its parameters
//   security: a page of Windows Security
//   address:  anything else Windows opens by its address
function target(xml) {
  const link = inside(xml, /<DeepLink>([^<]*)/);
  if (!link) {
    const nodes = [...(xml.match(/<Path>[\s\S]*?<\/Path>/) || [''])[0].matchAll(/<Node Type="(\w+)">([^<]*)/g)];
    const page = nodes.map((n) => n[1]).lastIndexOf('Page');
    if (page < 0 || GONE.has(nodes[page][2])) return null;
    const last = nodes[nodes.length - 1];
    return { kind: 'page', to: nodes[page][2], at: last[1] === 'Page' ? '' : last[2] };
  }
  if (xml.includes('<FontFamily>Segoe MDL2 Assets') && /<HostID>\{6E6DDBCB/i.test(xml)) return { kind: 'security', to: link === 'None' ? '' : link, at: '' };
  const program = link.match(/^(%windir%\\[^ ]+\.exe)\s*(.*)$/i);
  if (program) return { kind: 'run', to: program[1], at: program[2] };
  const panel = link.match(/^(Microsoft\.\w+)\\?(.*)$/);
  if (panel) return { kind: 'panel', to: panel[1], at: panel[2] };
  return /^[a-z-]+:/i.test(link) ? { kind: 'address', to: link, at: '' } : null;
}
// -> [{ name, words (both still to be looked up), kind, to, at, glyph }]; holds(condition) tells what this computer has.
function parse(xml, holds = () => true) {
  const out = [];
  for (const [item, flags] of xml.matchAll(/<SearchableContent([^>]*)>[\s\S]*?<\/SearchableContent>/g)) {
    const condition = inside(item, /<Condition>([^<]*)/);
    const t = shown(flags) && target(item);
    if (!t || (condition && !holds(condition, t))) continue;
    const own = inside(item, /<FontFilePath>([^<]*)/); // a font of its own: its signs are not those of Windows' font
    out.push({ name: inside(item, /<Description>([^<]*)/), words: inside(item, /<HighKeywords>([^<]*)/), ...t, glyph: own ? '' : inside(item, /<Glyph>([^<]*)/) });
  }
  return out;
}
// Once the texts are there: without the doubles, and with the page each setting is on.
function tidy(items) {
  const all = new Map();
  for (const x of items) {
    if (!x.name) continue;
    const key = [x.kind, x.to, x.at, x.name].join('|');
    const words = x.words.split(/[;,]/).map((w) => w.trim()).filter(Boolean);
    if (all.has(key)) { for (const w of words) all.get(key).words.add(w); } else all.set(key, { ...x, words: new Set(words) });
  }
  const pages = new Map();
  for (const x of all.values()) if (x.kind === 'page' && !x.at && !pages.has(x.to)) pages.set(x.to, x.name);
  return [...all.values()].map((x) => ({ ...x, words: [...x.words].join(';'), page: x.kind === 'page' && x.at ? pages.get(x.to) || '' : '' }));
}

// ---- finding
const fold = (s) => ' ' + s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Most pages are called "Sound settings": found by what comes before that word, or after it, as if it began there.
const bare = (name) => name.replace(/^ (параметры|настройки) (?=.)|(?<=.) settings$/u, ' ').trimEnd();
// -> (text, how many) => the best ones, one for each thing they open
function finder(list) {
  const rows = list.map((x) => ({ x, name: fold(x.name), bare: bare(fold(x.name)), words: fold(x.words) }));
  return (text, max = 8) => {
    const q = fold(text);
    if (q === ' ') return [];
    const parts = q.trim().split(' ').map((w) => ' ' + w);
    const hits = [];
    for (const r of rows) {
      let s;
      if (r.name.startsWith(q) || r.bare.startsWith(q)) s = 0;
      else if (r.name.includes(q)) s = 1;
      else if (parts.every((w) => r.name.includes(w))) s = 2;
      else if (r.words.includes(q)) s = 3;
      else if (parts.every((w) => r.name.includes(w) || r.words.includes(w))) s = 4;
      else continue;
      hits.push([s * 2 + (r.x.at ? 1 : 0), r.bare.length, r.x]); // a page before what is on a page
    }
    hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [], had = new Set();
    for (const [, , x] of hits) {
      const key = [x.kind, x.to, x.at].join('|');
      if (had.has(key) || had.has(x.name + '|' + x.page)) continue;
      had.add(key).add(x.name + '|' + x.page);
      if (out.push(x) >= max) break;
    }
    return out;
  };
}

module.exports = { parse, tidy, finder, fold };
