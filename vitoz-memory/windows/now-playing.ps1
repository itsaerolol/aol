# Prints what Windows says is playing, as one line of JSON every few seconds. It reads only, and closes when Vitoz does.
param([int]$Every = 15, [int]$Parent = 0, [switch]$Once)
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
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$manager = Wait-For ($managerType::RequestAsync()) $managerType
while ($true) {
  if ($Parent -and -not (Get-Process -Id $Parent -ErrorAction SilentlyContinue)) { exit 0 }
  $list = @(foreach ($s in $manager.GetSessions()) {
    try {
      if ("$($s.GetPlaybackInfo().PlaybackStatus)" -ne 'Playing') { continue }
      $p = Wait-For ($s.TryGetMediaPropertiesAsync()) $propsType
      @{ app = "$($s.SourceAppUserModelId)"; title = "$($p.Title)"; artist = "$($p.Artist)"; type = "$($p.PlaybackType)" }
    } catch { }
  })
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $list -Compress -Depth 3))
  [Console]::Out.Flush()
  if ($Once) { exit 0 }
  Start-Sleep -Seconds $Every
}
