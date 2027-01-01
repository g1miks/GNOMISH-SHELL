// Installing Gnomish Shell for the current user (no administrator rights needed), and removing it.
//
// The shell is the unmodified Electron binary, only renamed (an edited binary is an unknown file
// that Smart App Control blocks), so installing is copying: the runtime this app runs on plus the
// app's own files go to %LOCALAPPDATA%\Programs\Gnomish Shell. Then come the Start-menu and desktop
// shortcuts, the entry in "Apps > Installed apps" (HKCU ... \Uninstall\GnomishShell, whose "Uninstall"
// opens Gnomish Center on its removal page) and, if wanted, the sign-in task that starts the shell.
//
// GNOMISH_SANDBOX=<dir> puts all of it under <dir> instead (and uses a test registry key and task
// name), so the whole flow can be tried without touching the real installation.
const { app, shell } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile, spawn } = require('child_process');

const SANDBOX = process.env.GNOMISH_SANDBOX || null;
const EXE = 'Gnomish Shell.exe';
const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\GnomishShell' + (SANDBOX ? '-Test' : '');
const TASK = SANDBOX ? 'Gnomish Shell (test)' : 'Gnomish Shell';
const AUMID = 'GnomishShell.Center';

// ---------------------------------------------------------------- language (English or Russian)
const { lang } = require('../i18n'); // the choice in prefs.json
const { updateDir } = require('../updater');
const TEXT = {
  ru: {
    fromInstalled: 'Установка запущена из уже установленной копии',
    autostartFail: 'Не удалось создать задачу автозапуска: ',
    linkFail: 'Не удалось создать ярлык ',
    regFail: 'Не удалось записать в реестр: ',
    removeFail: 'Не удалось запустить удаление файлов',
    counting: 'Подсчёт файлов…',
    center: 'Gnomish Центр',
    quit: 'Закрыть Gnomish Shell',
    shellDesc: 'Оболочка в стиле GNOME для Windows',
    centerDesc: 'Настройка и установка Gnomish Shell',
  },
  en: {
    fromInstalled: 'Setup was started from the installed copy itself',
    autostartFail: 'Could not create the sign-in task: ',
    linkFail: 'Could not create the shortcut ',
    regFail: 'Could not write to the registry: ',
    removeFail: 'Could not start removing the files',
    counting: 'Counting files…',
    center: 'Gnomish Center',
    quit: 'Close Gnomish Shell',
    shellDesc: 'A GNOME-style shell for Windows',
    centerDesc: 'Settings and setup of Gnomish Shell',
  },
};
const tx = (key, l = lang()) => (TEXT[l] || TEXT.en)[key];

function paths(l = lang()) {
  const local = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
  const roaming = app.getPath('appData');
  const root = SANDBOX;
  const dir = root ? path.join(root, 'Programs', 'Gnomish Shell') : path.join(local, 'Programs', 'Gnomish Shell');
  const desktop = root ? path.join(root, 'Desktop') : app.getPath('desktop');
  const programs = root ? path.join(root, 'Start Menu', 'Gnomish Shell') : path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Gnomish Shell');
  const startup = root ? path.join(root, 'Startup') : path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  return {
    dir,
    exe: path.join(dir, EXE),
    icon: path.join(dir, 'resources', 'app', 'build', 'icon.ico'),
    desktopLink: path.join(desktop, 'Gnomish Shell.lnk'),
    programs,
    startupLink: path.join(startup, 'Gnomish Shell.lnk'),
    links: {
      shell: path.join(programs, 'Gnomish Shell.lnk'),
      center: path.join(programs, tx('center', l) + '.lnk'),
      quit: path.join(programs, tx('quit', l) + '.lnk'),
    },
  };
}

const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// Running from the installed copy (then this is the settings app of that installation).
const runningInstalled = () => inside(process.execPath, paths().dir);

function readVersion(pkgFile) {
  try { return JSON.parse(fs.readFileSync(pkgFile, 'utf8')).version || null; } catch { return null; }
}
const sourceVersion = () => readVersion(path.join(app.getAppPath(), 'package.json'));
function installed() {
  const p = paths();
  if (!fs.existsSync(p.exe)) return null;
  return { dir: p.dir, exe: p.exe, version: readVersion(path.join(p.dir, 'resources', 'app', 'package.json')) };
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, ...opts }, (err, stdout, stderr) => resolve({ ok: !err, code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}
// PowerShell with the values in environment variables: no quoting, any characters in paths.
function ps(script, env = {}) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { ...process.env, ...env } });
}

// ---------------------------------------------------------------- running shells
// Main processes of Gnomish Shell (not its helper processes, not this app). Gnomish Center looks every few
// seconds while it is open, so Windows is asked directly; through PowerShell only if that fails.
async function shellProcesses(onlyUnder) {
  let found;
  try {
    const processes = require('../processes');
    found = processes.byName([EXE.toLowerCase(), 'electron.exe']).map((p) => ({ pid: p.pid, ...processes.details(p.pid) }));
  } catch { found = await shellProcessesSlow(); }
  const list = [];
  for (const { pid, exe, commandLine: cmd } of found) {
    if (!pid || !exe || pid === process.pid) continue;
    if (/--type=|--center|ELECTRON_RUN_AS_NODE|guardian\.js/i.test(cmd)) continue;
    // electron.exe only when it runs this project (npm start), not someone else's Electron app.
    if (/electron\.exe$/i.test(exe) && !inside(exe, path.join(app.getAppPath(), 'node_modules'))) continue;
    if (onlyUnder && !inside(exe, onlyUnder)) continue;
    list.push({ pid, exe });
  }
  return list;
}
async function shellProcessesSlow() {
  const r = await ps("Get-CimInstance Win32_Process -Filter \"Name='Gnomish Shell.exe' OR Name='electron.exe'\" | ForEach-Object { '{0}|{1}|{2}' -f $_.ProcessId, $_.ExecutablePath, $_.CommandLine }");
  const list = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const [pid, exe, ...rest] = line.split('|');
    list.push({ pid: Number(pid), exe, commandLine: rest.join('|') });
  }
  return list;
}
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function shellRunning() { return (await shellProcesses(SANDBOX ? paths().dir : null)).length > 0; }

// Asks each running shell to quit (it restores the Windows taskbar on the way out), forcing it only
// if it does not within a few seconds.
async function stopShells(onlyUnder) {
  const list = await shellProcesses(onlyUnder);
  if (!list.length) return 0;
  for (const p of list) {
    const isElectron = /electron\.exe$/i.test(p.exe);
    execFile(p.exe, isElectron ? [app.getAppPath(), '--quit'] : ['--quit'], { windowsHide: true }, () => {});
  }
  const until = Date.now() + 8000;
  while (Date.now() < until && list.some((p) => isAlive(p.pid))) await new Promise((r) => setTimeout(r, 200));
  for (const p of list) if (isAlive(p.pid)) await run('taskkill.exe', ['/PID', String(p.pid), '/T', '/F']);
  await new Promise((r) => setTimeout(r, 300));
  return list.length;
}

// Anything else still running from the install folder (Gnomish Center of that copy): its files
// could not be replaced or deleted otherwise.
async function killUnder(dir) {
  const r = await ps("Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:GN_DIR + '\\', 'OrdinalIgnoreCase') } | ForEach-Object { $_.ProcessId }", { GN_DIR: dir });
  const pids = r.stdout.split(/\s+/).map(Number).filter((n) => n && n !== process.pid);
  for (const pid of pids) await run('taskkill.exe', ['/PID', String(pid), '/T', '/F']);
  if (pids.length) await new Promise((res) => setTimeout(res, 400));
}

function launchShell(args = []) {
  const p = paths();
  if (!fs.existsSync(p.exe)) return false;
  spawn(p.exe, args, { cwd: p.dir, detached: true, stdio: 'ignore' }).unref();
  return true;
}

// ---------------------------------------------------------------- what gets copied
async function walk(base, rel, out, skip) {
  const entries = await fsp.readdir(path.join(base, rel), { withFileTypes: true });
  for (const e of entries) {
    const r = path.join(rel, e.name);
    if (skip && skip(r)) continue;
    if (e.isDirectory()) await walk(base, r, out, skip);
    else if (e.isFile()) out.push(r);
  }
}

// [{ from, to, size }]: the runtime (Electron) and the app files, as they go into the install folder.
async function payload(dest) {
  const runtime = path.dirname(process.execPath);
  const appDir = app.getAppPath();
  const items = [];
  const rt = [];
  await walk(runtime, '', rt, (r) => {
    const low = r.toLowerCase();
    return low === path.join('resources', 'app') || low === path.join('resources', 'default_app.asar') || low.endsWith('.log') || low === 'read me.txt';
  });
  const self = path.basename(process.execPath);
  for (const r of rt) {
    const to = r === self ? EXE : r; // Gnomish Setup.exe / electron.exe -> Gnomish Shell.exe
    items.push({ from: path.join(runtime, r), to: path.join(dest, to) });
  }
  const appFiles = [];
  for (const part of ['package.json', 'src', 'LICENSE', 'THIRD-PARTY.md', path.join('build', 'icon.ico'), path.join('node_modules', 'koffi'), path.join('node_modules', '@koromix', 'koffi-win32-x64')]) {
    const full = path.join(appDir, part);
    let st;
    try { st = await fsp.stat(full); } catch { continue; } // some may be absent in an older build
    if (st.isDirectory()) await walk(appDir, part, appFiles); else appFiles.push(part);
  }
  for (const r of appFiles) items.push({ from: path.join(appDir, r), to: path.join(dest, 'resources', 'app', r) });
  for (const it of items) it.size = (await fsp.stat(it.from)).size;
  return items;
}

// ---------------------------------------------------------------- autostart (sign-in task)
// A Task Scheduler "at sign-in" task, not the Startup folder: Windows holds that back for seconds.
async function autostartEnabled() {
  const r = await run('schtasks.exe', ['/Query', '/TN', TASK]);
  return r.ok;
}
async function setAutostart(on) {
  const p = paths();
  if (on) {
    const r = await ps([
      '$user = "$env:USERDOMAIN\\$env:USERNAME"',
      '$a = New-ScheduledTaskAction -Execute $env:GN_EXE -WorkingDirectory $env:GN_DIR',
      '$t = New-ScheduledTaskTrigger -AtLogOn -User $user',
      '$pr = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited',
      '$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 4 -MultipleInstances IgnoreNew',
      'Register-ScheduledTask -TaskName $env:GN_TASK -Action $a -Trigger $t -Principal $pr -Settings $s -Description "Start Gnomish Shell at sign-in" -Force | Out-Null',
    ].join('; '), { GN_EXE: p.exe, GN_DIR: p.dir, GN_TASK: TASK });
    if (!r.ok) throw new Error(tx('autostartFail') + (r.stderr.trim().split('\n')[0] || r.code));
    // The old Startup-folder shortcut would start a second copy.
    fs.rmSync(p.startupLink, { force: true });
  } else {
    await run('schtasks.exe', ['/Delete', '/TN', TASK, '/F']);
    fs.rmSync(p.startupLink, { force: true });
  }
  return autostartEnabled();
}

// ---------------------------------------------------------------- shortcuts + registry
function writeLink(file, opts) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ok = shell.writeShortcutLink(file, 'create', opts);
  if (!ok) throw new Error(tx('linkFail') + path.basename(file));
}
// The Start-menu folder holds only these links: it is emptied first, so links named in the other
// language (from an earlier install) do not stay beside the new ones.
function createShortcuts(desktop, l = lang()) {
  const p = paths(l);
  const base = { target: p.exe, cwd: p.dir, icon: p.icon, iconIndex: 0 };
  fs.rmSync(p.programs, { recursive: true, force: true });
  writeLink(p.links.shell, { ...base, description: tx('shellDesc', l) });
  writeLink(p.links.center, { ...base, args: '--center', description: tx('centerDesc', l), appUserModelId: AUMID });
  writeLink(p.links.quit, { ...base, args: '--quit', description: tx('quit', l) });
  if (desktop) writeLink(p.desktopLink, { ...base, description: tx('shellDesc', l) });
  else fs.rmSync(p.desktopLink, { force: true });
}
const desktopShortcut = () => fs.existsSync(paths().desktopLink);

async function register(version, bytes) {
  const p = paths();
  const add = (name, type, data) => run('reg.exe', ['add', REG_KEY, '/v', name, '/t', type, '/d', data, '/f']);
  const values = [
    ['DisplayName', 'REG_SZ', 'Gnomish Shell'],
    ['DisplayVersion', 'REG_SZ', version || '0.0.0'],
    ['Publisher', 'REG_SZ', 'Gnomish Shell'],
    ['DisplayIcon', 'REG_SZ', p.icon],
    ['InstallLocation', 'REG_SZ', p.dir],
    ['UninstallString', 'REG_SZ', `"${p.exe}" --center --uninstall`],
    ['ModifyPath', 'REG_SZ', `"${p.exe}" --center`],
    ['NoRepair', 'REG_DWORD', '1'],
    ['EstimatedSize', 'REG_DWORD', String(Math.round(bytes / 1024))],
  ];
  for (const [n, t, d] of values) {
    const r = await add(n, t, d);
    if (!r.ok) throw new Error(tx('regFail') + (r.stderr.trim() || r.code));
  }
}

// After an update (updater.js): the version shown in "Installed apps".
const registerVersion = (version) => run('reg.exe', ['add', REG_KEY, '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', version, '/f']);

// ---------------------------------------------------------------- install
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A folder can be held for a moment: a program sits in it, or an antivirus is still looking through its files.
const HELD = ['EBUSY', 'EPERM', 'EACCES'];
async function rename(from, to, tries) {
  for (let i = 1; ; i++) {
    try { return await fsp.rename(from, to); } catch (e) { if (i >= tries || !HELD.includes(e.code)) throw e; }
    await sleep(300);
  }
}
// The new copy takes the place of the old one whole: a failed copy never leaves a half-installed shell behind, and
// when the new one cannot be moved there, the old one comes back.
// Windows refuses to rename a folder some program sits in (say, a browser opened from it, whose
// working folder it then is): the new files are then copied over the old ones instead.
async function swapIn(staging, dir, tries = 20) {
  const old = dir + '.old';
  await fsp.rm(old, { recursive: true, force: true });
  await fsp.mkdir(path.dirname(dir), { recursive: true });
  let moved = !fs.existsSync(dir);
  if (!moved) try { await rename(dir, old, 4); moved = true; } catch (e) { if (!HELD.includes(e.code)) throw e; }
  if (!moved) {
    await fsp.cp(staging, dir, { recursive: true, force: true });
    fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    return;
  }
  try { await rename(staging, dir, tries); } catch (e) {
    if (fs.existsSync(old)) await rename(old, dir, 4).catch(() => {});
    throw e;
  }
  fsp.rm(old, { recursive: true, force: true }).catch(() => {});
}

// opts: { desktop, autostart, launch, lang }. progress({ step, fraction, detail }) as it goes; steps:
// stop, copy, shortcuts, register, autostart, launch.
async function install(opts, progress) {
  const l = TEXT[opts.lang] ? opts.lang : lang();
  const p = paths(l);
  if (runningInstalled()) throw new Error(tx('fromInstalled', l));
  const version = sourceVersion();

  progress({ step: 'stop', fraction: 0 });
  await stopShells(SANDBOX ? p.dir : null);
  await killUnder(p.dir);
  progress({ step: 'stop', fraction: 1 });

  progress({ step: 'copy', fraction: 0, detail: tx('counting', l) });
  await fsp.rm(updateDir(p.dir), { recursive: true, force: true }).catch(() => {}); // an update that waited is not needed now
  const staging = p.dir + '.new';
  await fsp.rm(staging, { recursive: true, force: true });
  const items = await payload(staging);
  const total = items.reduce((s, it) => s + it.size, 0);
  let done = 0;
  let lastSent = 0;
  const madeDirs = new Set();
  for (const it of items) {
    const d = path.dirname(it.to);
    if (!madeDirs.has(d)) { await fsp.mkdir(d, { recursive: true }); madeDirs.add(d); }
    await fsp.copyFile(it.from, it.to);
    done += it.size;
    const now = Date.now();
    if (now - lastSent > 40) {
      lastSent = now;
      progress({ step: 'copy', fraction: total ? done / total : 1, detail: path.basename(it.to) });
    }
  }
  await swapIn(staging, p.dir);
  progress({ step: 'copy', fraction: 1, detail: '' });

  progress({ step: 'shortcuts', fraction: 0 });
  createShortcuts(opts.desktop, l);
  await sleep(150);
  progress({ step: 'shortcuts', fraction: 1 });

  progress({ step: 'register', fraction: 0 });
  await register(version, total);
  progress({ step: 'register', fraction: 1 });

  progress({ step: 'autostart', fraction: 0 });
  await setAutostart(!!opts.autostart);
  progress({ step: 'autostart', fraction: 1 });

  if (opts.launch) {
    progress({ step: 'launch', fraction: 0 });
    launchShell();
    await sleep(400);
    progress({ step: 'launch', fraction: 1 });
  }
  return installed();
}

// ---------------------------------------------------------------- uninstall
// opts: { keepSettings }. The folder this app runs from cannot be deleted while it runs: then a
// small detached PowerShell waits for this process to end and removes it.
async function uninstall(opts, progress) {
  const p = paths();
  progress({ step: 'stop', fraction: 0 });
  await stopShells(SANDBOX ? p.dir : null);
  progress({ step: 'stop', fraction: 1 });

  progress({ step: 'autostart', fraction: 0 });
  await run('schtasks.exe', ['/Delete', '/TN', TASK, '/F']);
  fs.rmSync(p.startupLink, { force: true });
  progress({ step: 'autostart', fraction: 1 });

  progress({ step: 'shortcuts', fraction: 0 });
  fs.rmSync(p.desktopLink, { force: true });
  fs.rmSync(p.programs, { recursive: true, force: true });
  await run('reg.exe', ['delete', REG_KEY, '/f']);
  progress({ step: 'shortcuts', fraction: 1 });

  progress({ step: 'files', fraction: 0 });
  const roaming = app.getPath('appData');
  const settingsDirs = opts.keepSettings || SANDBOX ? [] : [path.join(roaming, 'gnomish-shell'), path.join(roaming, 'gnomish-center')];
  if (runningInstalled()) {
    // A script file in %TEMP% (no quoting through a command line). It waits until nothing runs from
    // the install folder any more (this app and its helper processes), then deletes, retrying for
    // a while in case Windows still holds a file. What happened goes to gnomish-uninstall.log.
    const tmp = require('os').tmpdir();
    const scriptFile = path.join(tmp, 'gnomish-uninstall.ps1');
    fs.writeFileSync(scriptFile, '﻿' + [
      "$log = Join-Path $env:TEMP 'gnomish-uninstall.log'",
      "('start ' + (Get-Date -Format s)) | Out-File -LiteralPath $log -Encoding utf8",
      "$dirs = @($env:GN_DIRS.Split('|') | Where-Object { $_ })",
      "$app = $env:GN_APP.TrimEnd('\\') + '\\'",
      'for ($i = 0; $i -lt 120; $i++) {',
      "  $busy = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($app, 'OrdinalIgnoreCase') })",
      '  if ($busy.Count -eq 0) { break }',
      '  Start-Sleep -Milliseconds 250',
      '}',
      'for ($try = 0; $try -lt 20; $try++) {',
      '  foreach ($d in $dirs) { if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue } }',
      '  if (-not @($dirs | Where-Object { Test-Path -LiteralPath $_ }).Count) { break }',
      '  Start-Sleep -Milliseconds 500',
      '}',
      "$left = @($dirs | Where-Object { Test-Path -LiteralPath $_ })",
      "('done after ' + $try + ' tries; left: ' + ($left -join ', ')) | Out-File -LiteralPath $log -Append -Encoding utf8",
      "Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue",
    ].join('\r\n'), 'utf8');
    // Started with ShellExecute (hidden), as the shell starts its guardian: PowerShell started as a
    // detached child process (DETACHED_PROCESS) does not run at all, and an attached one would
    // inherit Chromium's handles. It inherits this process's environment and working directory;
    // the latter must not be the install folder (it is, from the shortcut): a process sitting in
    // a folder keeps Windows from deleting it.
    process.chdir(tmp);
    Object.assign(process.env, { GN_APP: p.dir, GN_DIRS: [p.dir, updateDir(p.dir), ...settingsDirs].join('|') });
    const params = `-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${scriptFile}"`;
    if (!require('../win32').shellExecute('powershell.exe', params)) throw new Error(tx('removeFail'));
  } else {
    await killUnder(p.dir);
    for (const d of [p.dir, updateDir(p.dir)]) await fsp.rm(d, { recursive: true, force: true });
    for (const d of settingsDirs) if (d !== app.getPath('userData')) await fsp.rm(d, { recursive: true, force: true }).catch(() => {});
  }
  progress({ step: 'files', fraction: 1 });
  return { deferred: runningInstalled() };
}

module.exports = {
  SANDBOX, AUMID, paths, installed, runningInstalled, sourceVersion, shellRunning, stopShells, launchShell,
  autostartEnabled, setAutostart, desktopShortcut, install, uninstall, registerVersion,
  swapIn, // for the tests
};
