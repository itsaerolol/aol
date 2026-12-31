# Prints what Windows says is playing, as one line of JSON every few seconds. It reads only, and closes when Vitoz does.
param([int]$Every = 2, [int]$Parent = 0, [switch]$Once)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Wait-For($operation, [type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  if (-not $task.Wait(5000)) { throw 'Windows did not answer.' }
  $task.Result
}
if (-not ('VitozFg' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class VitozFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
}
function Get-VitozForeground {
  $hwnd = [VitozFg]::GetForegroundWindow()
  $buf = New-Object System.Text.StringBuilder 512
  [void][VitozFg]::GetWindowText($hwnd, $buf, $buf.Capacity)
  $procId = [uint32]0
  [void][VitozFg]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  $name = ''
  try { $name = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { }
  @{ app = $name; title = $buf.ToString() }
}
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$manager = Wait-For ($managerType::RequestAsync()) $managerType
while ($true) {
  if ($Parent -and -not (Get-Process -Id $Parent -ErrorAction SilentlyContinue)) { exit 0 }
  $front = Get-VitozForeground
  $list = @(foreach ($s in $manager.GetSessions()) {
    try {
      $info = $s.GetPlaybackInfo()
      $status = "$($info.PlaybackStatus)"
      if ($status -notin 'Playing', 'Paused') { continue }
      $p = Wait-For ($s.TryGetMediaPropertiesAsync()) $propsType
      $time = $s.GetTimelineProperties()
      @{
        app = "$($s.SourceAppUserModelId)"
        title = "$($p.Title)"
        artist = "$($p.Artist)"
        album = "$($p.AlbumTitle)"
        type = "$($p.PlaybackType)"
        status = $status
        positionMs = [int][Math]::Max(0, $time.Position.TotalMilliseconds)
        durationMs = [int][Math]::Max(0, $time.EndTime.TotalMilliseconds)
        foregroundApp = "$($front.app)"
        foregroundTitle = "$($front.title)"
      }
    } catch { }
  })
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $list -Compress -Depth 4))
  [Console]::Out.Flush()
  if ($Once) { exit 0 }
  Start-Sleep -Seconds $Every
}
