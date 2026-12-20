// electron scripts/dump-apps.js <out.txt> [iconsDir]: prints the launcher catalog (and optionally saves each icon).
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const apps = require('../src/apps');

app.whenReady().then(async () => {
  const t0 = Date.now();
  const list = await apps.loadCatalog();
  const lines = [`${list.length} apps, catalog built in ${Date.now() - t0} ms`];
  const dir = process.argv[3];
  if (dir) fs.mkdirSync(dir, { recursive: true });
  let missing = 0;
  for (const a of list) {
    const url = a.iconSource ? await apps.iconFor(a.iconSource) : null;
    if (!url) missing++;
    lines.push(`${a.origin || 'builtin'}\t${a.name}\t${url ? 'icon' : 'NO ICON'}\t${a.iconSource}${(a.aliases || []).length ? '\t(also: ' + a.aliases.length + ')' : ''}`);
    if (dir && url) fs.writeFileSync(path.join(dir, a.name.replace(/[\\/:*?"<>|]/g, '_') + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  }
  lines.push(`without icon: ${missing}`);
  fs.writeFileSync(process.argv[2], lines.join('\n'));
  app.quit();
});
