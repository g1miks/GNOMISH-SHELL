# Builds dist\Gnomish Shell\ — a standalone copy of the shell.
# The Electron binary is copied byte-for-byte and only renamed: editing it (icon, version info)
# produces an unknown file that Windows Smart App Control blocks. The icon comes from the shortcuts.
#
# Where the files really live: when the project sits on another drive than the user profile (here
# D:, a laptop hard disk, while Windows is on an SSD), the build goes to %USERPROFILE%\.gnomish-shell
# and dist\Gnomish Shell becomes a junction to it. At sign-in the disk is busy with everything else
# starting, and reading Electron (hundreds of MB) from a spinning disk then took seconds; from the
# system SSD it does not. Shortcuts, the autostart task and `npm run quit` keep using the dist path.
param([string]$Store = (Join-Path $env:USERPROFILE '.gnomish-shell\Gnomish Shell'), [switch]$InPlace)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'dist\Gnomish Shell'
$electron = Join-Path $root 'node_modules\electron\dist'

if (-not (Test-Path (Join-Path $electron 'electron.exe'))) { throw 'Electron is missing: run npm install (and node node_modules\electron\install.js)' }
$sameDrive = ([IO.Path]::GetPathRoot($Store)).ToLower() -eq ([IO.Path]::GetPathRoot($root)).ToLower()
$useStore = -not $InPlace -and -not $sameDrive
$target = if ($useStore) { $Store } else { $out }

$running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and ($_.Path -like "$out\*" -or $_.Path -like "$Store\*") }
if ($running) { throw 'Gnomish Shell is running; close it first (menu > Power > Close shell, or npm run quit)' }

# dist\Gnomish Shell: a junction is only unlinked (its target is cleared below), a real folder is removed.
if (Test-Path $out) {
  $item = Get-Item $out -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { $item.Delete() } else { Remove-Item $out -Recurse -Force }
}
if (Test-Path $target) { Remove-Item $target -Recurse -Force }
New-Item -ItemType Directory (Split-Path $target -Parent) -Force | Out-Null

Copy-Item $electron $target -Recurse
Rename-Item (Join-Path $target 'electron.exe') 'Gnomish Shell.exe'
Remove-Item (Join-Path $target 'resources\default_app.asar') -ErrorAction SilentlyContinue

$app = Join-Path $target 'resources\app'
New-Item -ItemType Directory $app | Out-Null
Copy-Item (Join-Path $root 'package.json') $app
Copy-Item (Join-Path $root 'src') $app -Recurse
Copy-Item (Join-Path $root 'LICENSE'), (Join-Path $root 'THIRD-PARTY.md') $app
New-Item -ItemType Directory (Join-Path $app 'build') | Out-Null
Copy-Item (Join-Path $root 'build\icon.ico') (Join-Path $app 'build')
New-Item -ItemType Directory (Join-Path $app 'node_modules\@koromix') -Force | Out-Null
Copy-Item (Join-Path $root 'node_modules\koffi') (Join-Path $app 'node_modules') -Recurse
Copy-Item (Join-Path $root 'node_modules\@koromix\koffi-win32-x64') (Join-Path $app 'node_modules\@koromix') -Recurse

if ($useStore) {
  New-Item -ItemType Directory (Split-Path $out -Parent) -Force | Out-Null
  New-Item -ItemType Junction -Path $out -Target $target | Out-Null
}

$exe = Join-Path $out 'Gnomish Shell.exe'
$same = (Get-FileHash $exe).Hash -eq (Get-FileHash (Join-Path $electron 'electron.exe')).Hash
Write-Output "Built: $exe (binary unchanged: $same)"
if ($useStore) { Write-Output "Files: $target (dist\Gnomish Shell links there)" }
