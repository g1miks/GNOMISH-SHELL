# Swaps the installed Gnomish Shell for the version that waits beside it, and starts it (see updater.js).
# Runs from "Gnomish Shell Update", started by the shell or by Gnomish Center, which end right after.
# When the new version does not come up, the old one is put back.
$dir = $env:GN_DIR          # the program folder
$root = $env:GN_ROOT        # "... Update"
$version = $env:GN_VERSION  # the new version
$then = $env:GN_THEN        # 'center': open Gnomish Center afterwards
if (-not $dir -or -not $root -or -not $version) { exit 1 }
$exe = Join-Path $dir 'Gnomish Shell.exe'
$new = Join-Path $root 'app'
$previous = Join-Path $root 'previous'
$failed = Join-Path $root 'failed'
$cameUp = Join-Path $root 'came-up'
$log = Join-Path $root 'helper.log'
$under = $dir.TrimEnd('\') + '\'

function Write-Log($text) { ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $text) | Out-File -LiteralPath $log -Append -Encoding utf8 }
function Get-Running { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($under, 'OrdinalIgnoreCase') }) }
# Windows does not move a folder while anything in it is open, and an antivirus looks into new files: a few tries.
function Move-Folder($from, $to) {
  for ($i = 0; $i -lt 30; $i++) {
    if (Test-Path -LiteralPath $to) { $why = 'something is there already' }
    else { try { Move-Item -LiteralPath $from -Destination $to -ErrorAction Stop; return $true } catch { $why = $_.Exception.Message } }
    Start-Sleep -Milliseconds 250
  }
  Write-Log "cannot move $from : $why"
  return $false
}
function Start-Shell([switch]$old) {
  if ($old) { $env:GN_SKIP = '1' }
  $p = Start-Process -FilePath $exe -WorkingDirectory $dir -PassThru
  if ($then -eq 'center') { Start-Sleep -Milliseconds 1500; Start-Process -FilePath $exe -ArgumentList '--center', '--updated' -WorkingDirectory $dir }
  return $p
}

Write-Log "to $version"
for ($i = 0; $i -lt 150 -and (Get-Running).Count; $i++) { Start-Sleep -Milliseconds 200 }
if ((Get-Running).Count) {
  # Something of the shell is still open (Gnomish Center): another time.
  Write-Log 'still in use'
  $null = Start-Shell -old
  exit
}
Remove-Item -LiteralPath $previous, $failed -Recurse -Force -ErrorAction SilentlyContinue
if (-not (Move-Folder $dir $previous)) { $null = Start-Shell -old; exit }
if (-not (Move-Folder $new $dir)) {
  $null = Move-Folder $previous $dir
  $null = Start-Shell -old
  exit
}
$shell = Start-Shell
Write-Log 'swapped, started'

# The new version says so once its bar is on screen.
for ($i = 0; $i -lt 240; $i++) {
  if (Test-Path -LiteralPath $cameUp) {
    Write-Log 'came up'
    Remove-Item -LiteralPath $previous, $cameUp -Recurse -Force -ErrorAction SilentlyContinue
    exit
  }
  if ($shell.HasExited -and $i -gt 4) { break }
  Start-Sleep -Milliseconds 500
}
Write-Log 'did not come up: back to the old version'
Get-Running | Stop-Process -Force -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 50 -and (Get-Running).Count; $i++) { Start-Sleep -Milliseconds 200 }
if (Move-Folder $dir $failed) {
  if (Move-Folder $previous $dir) { $version | Out-File -LiteralPath (Join-Path $root 'gave-up') -Encoding ascii }
  else { $null = Move-Folder $failed $dir }
}
$null = Start-Shell -old
Remove-Item -LiteralPath $failed -Recurse -Force -ErrorAction SilentlyContinue
