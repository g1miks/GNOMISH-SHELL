# Notifications helper for Gnomish Shell: reads the notifications Windows keeps in its notification
# centre (UserNotificationListener: the same list as the Windows notification panel) and removes
# them. Long-lived: one command per line on stdin, exactly one line of JSON back on stdout for each.
# Exits when stdin closes.
#   list           -> { access, items: [ { id, app, aumid, time, title, body } ] }  (newest first)
#   dismiss <id>   -> the list, without that notification
#   clear          -> the (empty) list
# App icons come from the shell's own app catalog (matched by aumid / name), not from here.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.UserNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]

$asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await($op, [Type]$type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait(4000)) { throw 'timeout' }
  $task.Result
}

$listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
# Asked only once per user; Windows remembers the answer (Settings > Privacy > Notifications).
$access = [string]$listener.GetAccessStatus()
if ($access -ne 'Allowed') {
  try { $access = [string](Await ($listener.RequestAccessAsync()) ([Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus])) } catch { }
}

function Notifications {
  $out = [ordered]@{ access = $access; items = @() }
  if ($access -ne 'Allowed') { return $out }
  $list = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) ([System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]])
  $items = New-Object System.Collections.ArrayList
  foreach ($n in $list) {
    $texts = @()
    try {
      $b = $n.Notification.Visual.GetBinding([Windows.UI.Notifications.KnownNotificationBindings]::ToastGeneric)
      if (-not $b -and $n.Notification.Visual.Bindings.Count) { $b = $n.Notification.Visual.Bindings[0] }
      if ($b) { $texts = @($b.GetTextElements() | ForEach-Object { [string]$_.Text } | Where-Object { $_ }) }
    } catch { }
    $aumid = ''; $app = ''
    try { $aumid = [string]$n.AppInfo.AppUserModelId } catch { }
    try { $app = [string]$n.AppInfo.DisplayInfo.DisplayName } catch { }
    [void]$items.Add([ordered]@{
      id    = [string]$n.Id
      app   = $app
      aumid = $aumid
      time  = $n.CreationTime.ToUnixTimeMilliseconds()
      title = if ($texts.Count) { $texts[0] } else { '' }
      body  = if ($texts.Count -gt 1) { ($texts[1..($texts.Count - 1)]) -join "`n" } else { '' }
    })
  }
  $out.items = @($items | Sort-Object { $_.time } -Descending)
  return $out
}

function Reply($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 5))
  [Console]::Out.Flush()
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $cmd, $arg = $line.Trim() -split '\s+', 2
    switch ($cmd) {
      'dismiss' { if ($access -eq 'Allowed' -and $arg) { $listener.RemoveNotification([uint32]$arg) } }
      # ClearNotifications() fails for an app without a package ("Element not found"), so each one is
      # removed by itself, as the cross does; one that refuses does not stop the rest.
      'clear' {
        if ($access -eq 'Allowed') {
          $all = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) ([System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]])
          foreach ($n in $all) { try { $listener.RemoveNotification($n.Id) } catch { } }
        }
      }
      default { }
    }
    Reply (Notifications)
  } catch {
    # A failed command still answers with the real list, so the shell never shows a false "empty".
    $err = [string]$_
    try { $r = Notifications; $r.error = $err; Reply $r } catch { Reply @{ access = $access; items = @(); error = $err } }
  }
}
