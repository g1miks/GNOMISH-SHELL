// One copy of the files, two programs: Gnomish Shell itself, and Gnomish Center (installer +
// customisation). Gnomish Center runs when started with --center, or when the executable is the setup
// one ("Gnomish Setup.exe" in the downloadable folder).
const path = require('path');
globalThis.bootAt = Date.now(); // for the log: how long a start takes, part by part
const exe = path.basename(process.execPath).toLowerCase();
const center = process.argv.includes('--center') || process.argv.includes('--uninstall') || exe.includes('setup');
require(center ? './center/main.js' : './main.js');
