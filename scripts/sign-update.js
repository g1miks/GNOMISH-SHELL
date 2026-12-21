// Writes dist\update.json for the setup zip of the present version: what installed copies read to find
// a new version (src/updater.js). It goes into the GitHub release beside the zip.
//   node scripts/sign-update.js [zip]
//
// It is signed with the author's key: %USERPROFILE%\.gnomish-shell\update-key.pem (GNOMISH_RELEASE_KEY:
// another file). The key is not in the repository and must never be; without it installed copies
// cannot be updated any more, so it needs a backup.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { readNote } = require('../src/updater');

const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const zip = process.argv[2] || path.join(root, 'dist', `Gnomish-Shell-Setup-${version}.zip`);
const keyFile = process.env.GNOMISH_RELEASE_KEY || path.join(os.homedir(), '.gnomish-shell', 'update-key.pem');

// The list items of this version in CHANGELOG.md.
function news() {
  const parts = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n').split(/^## /m);
  const own = parts.find((p) => p.split('\n')[0].trim() === version);
  return own ? [...own.matchAll(/^- (.+)$/gm)].map((m) => m[1]) : [];
}

const notes = news();
if (!notes.length) console.warn(`CHANGELOG.md has nothing about ${version}`);
const data = fs.readFileSync(zip);
const payload = JSON.stringify({
  app: 'gnomish-shell', version, file: path.basename(zip), size: data.length,
  sha256: crypto.createHash('sha256').update(data).digest('hex'), notes: { ru: notes },
});
const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
const text = JSON.stringify({ payload, signature: crypto.sign(null, Buffer.from(payload, 'utf8'), key).toString('base64') }, null, 1);
// The key has to be the one installed copies know (a test key has its own copies: GNOMISH_UPDATE_KEY).
readNote(text, process.env.GNOMISH_UPDATE_KEY || undefined);
const out = path.join(path.dirname(zip), 'update.json');
fs.writeFileSync(out, text);
console.log(`Signed: ${out} (${version}, ${notes.length} news)`);
