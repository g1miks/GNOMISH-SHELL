# Media helper for Gnomish Shell: reports what is playing (Windows' system media sessions, the
# same source as the Windows volume flyout) and controls it. Long-lived: reads one command per line
# on stdin and answers each with exactly one line of JSON on stdout. Exits when stdin closes.
#   get            -> { session: null | { app, title, artist, status, canPrev, canNext, canPlayPause, artKey, art? } }
#   toggle|next|prev -> the same, a moment after the command
# "art" (a data: URL of the cover) is only sent when the cover changed since the last answer.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
# The cover stream comes back as a bare COM object that PowerShell cannot match to the
# IInputStream overload; calling the extension through reflection lets the runtime do the cast.
$asStreamForRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
function Await($op, [Type]$type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait(3000)) { throw 'timeout' }
  $task.Result
}

$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

# App names for session ids (AppUserModelIDs such as Firefox's "308046B0AF4A39CB" or "Spotify.exe").
$appNames = $null
function AppName([string]$aumid) {
  if (-not $aumid) { return '' }
  if ($null -eq $appNames) {
    $script:appNames = @{}
    try { Get-StartApps | ForEach-Object { if (-not $script:appNames.ContainsKey($_.AppID)) { $script:appNames[$_.AppID] = $_.Name } } } catch { }
  }
  if ($appNames.ContainsKey($aumid)) { return $appNames[$aumid] }
  $base = ($aumid -split '[\\!]')[-1] -replace '\.exe$', ''
  return $base
}

$lastArtKey = $null
$STATUS = @{ 0 = 'closed'; 1 = 'opened'; 2 = 'changing'; 3 = 'stopped'; 4 = 'playing'; 5 = 'paused' }

function State {
  $s = $manager.GetCurrentSession()
  if (-not $s) { $script:lastArtKey = $null; return @{ session = $null } }
  $info = $s.GetPlaybackInfo()
  $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $out = [ordered]@{
    app          = AppName $s.SourceAppUserModelId
    title        = [string]$props.Title
    artist       = [string]$props.Artist
    status       = $STATUS[[int]$info.PlaybackStatus]
    canPrev      = [bool]$info.Controls.IsPreviousEnabled
    canNext      = [bool]$info.Controls.IsNextEnabled
    canPlayPause = [bool]($info.Controls.IsPlayPauseToggleEnabled -or $info.Controls.IsPlayEnabled -or $info.Controls.IsPauseEnabled)
    artKey       = ''
    duration     = 0
    position     = 0
    updated      = 0
  }
  # Apps report the position only when something happens (track start, pause, seek), with the
  # time of that report; the shell moves it forward itself while playing.
  try {
    $tl = $s.GetTimelineProperties()
    $out.duration = [Math]::Max(0, ($tl.EndTime - $tl.StartTime).TotalSeconds)
    $out.position = [Math]::Max(0, ($tl.Position - $tl.StartTime).TotalSeconds)
    $out.updated = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
  } catch { }
  if ($props.Thumbnail) {
    $key = $s.SourceAppUserModelId + '|' + $props.Title + '|' + $props.Artist + '|' + $props.AlbumTitle
    $out.artKey = $key
    if ($key -ne $lastArtKey) {
      try {
        $stream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
        $net = $asStreamForRead.Invoke($null, @($stream))
        $ms = New-Object System.IO.MemoryStream
        $net.CopyTo($ms)
        $bytes = $ms.ToArray()
        $net.Dispose(); $ms.Dispose()
        # Type from the first bytes (the content-type property is not reachable either).
        $type = if ($bytes.Length -gt 3 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8) { 'image/jpeg' }
          elseif ($bytes.Length -gt 3 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50) { 'image/png' }
          elseif ($bytes.Length -gt 11 -and $bytes[8] -eq 0x57 -and $bytes[9] -eq 0x45) { 'image/webp' }
          else { 'image/png' }
        $out.art = if ($bytes.Length -gt 0 -and $bytes.Length -lt 4MB) { 'data:' + $type + ';base64,' + [Convert]::ToBase64String($bytes) } else { $null }
      } catch { $out.art = $null }
      $script:lastArtKey = $key
    }
  } else {
    $script:lastArtKey = $null
  }
  return @{ session = $out }
}

function Reply($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    switch ($line.Trim()) {
      'get' { }
      'full' { $lastArtKey = $null } # the shell lost the cover: send it again
      'toggle' { $s = $manager.GetCurrentSession(); if ($s) { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }; Start-Sleep -Milliseconds 250 }
      'next' { $s = $manager.GetCurrentSession(); if ($s) { $null = Await ($s.TrySkipNextAsync()) ([bool]) }; Start-Sleep -Milliseconds 350 }
      'prev' { $s = $manager.GetCurrentSession(); if ($s) { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }; Start-Sleep -Milliseconds 350 }
      default { }
    }
    Reply (State)
  } catch {
    Reply @{ session = $null; error = [string]$_ }
  }
}
