// electron scripts/compare-icons.js <outDir>: old (128px shell thumbnail) vs new (resource icon) for every app,
// saved as <name>-old.png / <name>-new.png, plus a size report.
const { app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const apps = require('../src/apps');
const win32 = require('../src/win32');

app.whenReady().then(async () => {
  const out = process.argv[process.argv.length - 1];
  fs.mkdirSync(out, { recursive: true });
  const list = await apps.loadCatalog();
  const lines = [];
  for (const a of list) {
    if (!a.iconSource) continue;
    const safe = a.name.replace(/[\\/:*?"<>|]/g, '_');
    let old = null;
    try { old = await nativeImage.createThumbnailFromPath(a.iconSource, { width: 128, height: 128 }); } catch { /* none */ }
    let raw = null;
    if (!a.iconSource.startsWith('shell:')) raw = win32.extractIconBitmap(a.iconSource, 0, 256);
    const url = await apps.iconFor(a.iconSource);
    if (old && !old.isEmpty()) fs.writeFileSync(path.join(out, safe + '-old.png'), old.toPNG());
    if (url) fs.writeFileSync(path.join(out, safe + '-new.png'), Buffer.from(url.split(',')[1], 'base64'));
    lines.push(`${a.name.padEnd(30)} old=${old ? old.getSize().width : '-'}  resource=${raw ? raw.width : '-'}  final=${url ? nativeImage.createFromDataURL(url).getSize().width : '-'}`);
  }
  fs.writeFileSync(path.join(out, 'report.txt'), lines.join('\n'));
  app.quit();
});
