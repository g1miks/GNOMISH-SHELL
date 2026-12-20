// electron scripts/dump-catalog.js <out.json>: lists every candidate shortcut with what is known about it.
const { app, shell } = require('electron');
const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

function info(file) {
  const r = { file };
  if (/\.lnk$/i.test(file)) {
    try { Object.assign(r, shell.readShortcutLink(file)); } catch (e) { r.error = e.message; }
  } else if (/\.url$/i.test(file)) {
    try { r.url = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => /^(URL|IconFile|IconIndex)=/i.test(l)); } catch (e) { r.error = e.message; }
  }
  return r;
}

app.whenReady().then(() => {
  const desktops = [app.getPath('desktop'), 'C:\\Users\\Public\\Desktop'];
  const starts = [
    path.join(process.env.ProgramData, 'Microsoft\\Windows\\Start Menu\\Programs'),
    path.join(process.env.APPDATA, 'Microsoft\\Windows\\Start Menu\\Programs'),
  ];
  const out = {
    desktops,
    desktop: desktops.flatMap((d) => walk(d)).map(info),
    start: starts.flatMap((d) => walk(d).filter((f) => /\.(lnk|url)$/i.test(f)).map((f) => ({ ...info(f), folder: path.relative(starts.find((s) => f.startsWith(s)), path.dirname(f)) }))),
  };
  fs.writeFileSync(process.argv[process.argv.length - 1], JSON.stringify(out, null, 1));
  app.quit();
});
