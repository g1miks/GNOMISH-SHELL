# Creates "Gnomish Shell" shortcuts on the Desktop and in the Start menu (plus a "close" shortcut).
# -Autostart also starts the shell when you sign in; -Remove deletes everything this script created.
param([switch]$Autostart, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$appDir = Join-Path $root 'dist\Gnomish Shell'
$exe = Join-Path $appDir 'Gnomish Shell.exe'
$icon = Join-Path $appDir 'resources\app\build\icon.ico'

$desktop = [Environment]::GetFolderPath('Desktop')
$programs = Join-Path ([Environment]::GetFolderPath('Programs')) 'Gnomish Shell'
$startup = [Environment]::GetFolderPath('Startup')
$links = @(
  @{ Path = Join-Path $desktop 'Gnomish Shell.lnk'; Args = ''; Desc = 'GNOME-style shell for Windows' },
  @{ Path = Join-Path $programs 'Gnomish Shell.lnk'; Args = ''; Desc = 'GNOME-style shell for Windows' },
  @{ Path = Join-Path $programs 'Закрыть Gnomish Shell.lnk'; Args = '--quit'; Desc = 'Close Gnomish Shell' }
)
$autostartLink = Join-Path $startup 'Gnomish Shell.lnk'
# Autostart is a Task Scheduler "at sign-in" task: Windows holds the Startup folder back for
# several seconds and runs it after every Run-key program; the task starts the shell right away.
$taskName = 'Gnomish Shell'
function Remove-AutostartTask {
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Output "Removed scheduled task: $taskName"
  }
}

if ($Remove) {
  foreach ($l in $links) { if (Test-Path $l.Path) { Remove-Item $l.Path } }
  if (Test-Path $autostartLink) { Remove-Item $autostartLink }
  Remove-AutostartTask
  if ((Test-Path $programs) -and -not (Get-ChildItem $programs)) { Remove-Item $programs }
  Write-Output 'Shortcuts removed.'
  return
}

if (-not (Test-Path $exe)) { throw "Build the app first: npm run build ($exe not found)" }
New-Item -ItemType Directory $programs -Force | Out-Null
if ($Autostart) {
  $user = "$env:USERDOMAIN\$env:USERNAME"
  try {
    $action = New-ScheduledTaskAction -Execute $exe -WorkingDirectory $appDir
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    # Priority 4 = normal (the default 7 runs a task's process below normal priority).
    $taskSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
      -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 4 -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal `
      -Settings $taskSettings -Description 'Start Gnomish Shell at sign-in' -Force | Out-Null
    Write-Output "Scheduled task: $taskName (runs at sign-in of $user)"
    # The old Startup-folder shortcut would start a second copy (which opens the overview).
    if (Test-Path $autostartLink) { Remove-Item $autostartLink; Write-Output "Removed: $autostartLink" }
  } catch {
    Write-Warning "Could not create the scheduled task ($($_.Exception.Message)); using the Startup folder instead."
    $links += @{ Path = $autostartLink; Args = ''; Desc = 'Start Gnomish Shell at sign-in' }
  }
}

$shell = New-Object -ComObject WScript.Shell
foreach ($l in $links) {
  $s = $shell.CreateShortcut($l.Path)
  $s.TargetPath = $exe
  $s.Arguments = $l.Args
  $s.WorkingDirectory = $appDir
  $s.IconLocation = "$icon,0"
  $s.Description = $l.Desc
  $s.Save()
  Write-Output "Created: $($l.Path)"
}
