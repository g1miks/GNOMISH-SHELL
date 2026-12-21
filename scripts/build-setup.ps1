# Builds the downloadable installer of Gnomish Shell:
#   dist\Gnomish Shell Setup\Gnomish Setup.exe   (run it: Gnomish Center opens as the installer)
#   dist\Gnomish-Shell-Setup-<version>.zip       (the same folder, zipped, to copy to another PC)
# As with build-app.ps1, the Electron binary is only renamed, never edited. Gnomish Center copies
# this runtime and the app files to %LOCALAPPDATA%\Programs\Gnomish Shell when installing.
param([switch]$NoZip)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$electron = Join-Path $root 'node_modules\electron\dist'
$out = Join-Path $root 'dist\Gnomish Shell Setup'
if (-not (Test-Path (Join-Path $electron 'electron.exe'))) { throw 'Electron is missing: run npm install (and node node_modules\electron\install.js)' }
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

$running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like "$out\*" }
if ($running) { throw 'Gnomish Setup is running from dist; close it first' }
if (Test-Path $out) { Remove-Item $out -Recurse -Force }

Copy-Item $electron $out -Recurse
Rename-Item (Join-Path $out 'electron.exe') 'Gnomish Setup.exe'
Remove-Item (Join-Path $out 'resources\default_app.asar') -ErrorAction SilentlyContinue
# Only the Russian and English interface strings of Chromium (the shell is in Russian; en-US is
# the fallback): the other 50-odd locales are 40 MB nobody here reads.
Get-ChildItem (Join-Path $out 'locales') -Filter *.pak | Where-Object { $_.Name -notin 'ru.pak', 'en-US.pak' } | Remove-Item

$app = Join-Path $out 'resources\app'
New-Item -ItemType Directory $app | Out-Null
Copy-Item (Join-Path $root 'package.json') $app
Copy-Item (Join-Path $root 'src') $app -Recurse
Copy-Item (Join-Path $root 'LICENSE'), (Join-Path $root 'THIRD-PARTY.md') $app
New-Item -ItemType Directory (Join-Path $app 'build') | Out-Null
Copy-Item (Join-Path $root 'build\icon.ico') (Join-Path $app 'build')
New-Item -ItemType Directory (Join-Path $app 'node_modules\@koromix') -Force | Out-Null
Copy-Item (Join-Path $root 'node_modules\koffi') (Join-Path $app 'node_modules') -Recurse
Copy-Item (Join-Path $root 'node_modules\@koromix\koffi-win32-x64') (Join-Path $app 'node_modules\@koromix') -Recurse

$readme = @"
Gnomish Shell $version - a GNOME-style shell for Windows

To install: run "Gnomish Setup.exe" and follow the steps.
No administrator rights are needed: it goes to %LOCALAPPDATA%\Programs\Gnomish Shell.
The language (English or Russian) is chosen at the top left of the installer.

After that the settings (colors, clock, screen recording, autostart, removal) are in
the Start menu -> Gnomish Shell -> Gnomish Center.
You can also remove it in Settings -> Apps -> Installed apps.
"@
[IO.File]::WriteAllText((Join-Path $out 'Read me.txt'), $readme, (New-Object Text.UTF8Encoding $true))

$size = (Get-ChildItem $out -Recurse -File | Measure-Object Length -Sum).Sum
Write-Output ("Built: {0} ({1:N0} MB)" -f (Join-Path $out 'Gnomish Setup.exe'), ($size / 1MB))

if (-not $NoZip) {
  $zip = Join-Path $root "dist\Gnomish-Shell-Setup-$version.zip"
  if (Test-Path $zip) { Remove-Item $zip -Force }
  # tar.exe (bsdtar, in Windows since 1803) writes zip much faster than Compress-Archive.
  # By its full path: another tar earlier in PATH (Git's) cannot write zip.
  Push-Location (Join-Path $root 'dist')
  try { & "$env:SystemRoot\System32\tar.exe" -a -c -f $zip 'Gnomish Shell Setup' } finally { Pop-Location }
  if ($LASTEXITCODE -ne 0) { throw 'tar failed' }
  Write-Output ("Zip:   {0} ({1:N0} MB)" -f $zip, ((Get-Item $zip).Length / 1MB))
  # The signed note installed copies find the new version by: it goes into the release with the zip.
  $key = if ($env:GNOMISH_RELEASE_KEY) { $env:GNOMISH_RELEASE_KEY } else { Join-Path $env:USERPROFILE '.gnomish-shell\update-key.pem' }
  if (Test-Path $key) {
    & node (Join-Path $PSScriptRoot 'sign-update.js') $zip
    if ($LASTEXITCODE -ne 0) { throw 'signing the update failed' }
  } else { Write-Output 'No signing key: update.json is not made, installed copies will not see this version' }
}
