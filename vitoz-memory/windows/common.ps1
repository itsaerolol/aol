function Get-StartupLink { Join-Path ([Environment]::GetFolderPath('Startup')) 'Vitoz Memory.lnk' }
function Get-MenuLink { Join-Path ([Environment]::GetFolderPath('Programs')) 'Vitoz Memory.url' }
function Get-MenuShortcut { Join-Path ([Environment]::GetFolderPath('Programs')) 'Vitoz Memory.lnk' }

# Ends only our own programs, found by the folder they run from.
function Stop-Vitoz($base) {
  $mainFile = Join-Path $base 'app\src\main.ts'
  $recorders = Join-Path $base 'recorder'
  foreach ($word in 'guard', 'serve') {
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
      Where-Object { $_.CommandLine -and $_.CommandLine.Contains($mainFile) -and $_.CommandLine.TrimEnd().EndsWith($word) } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  Get-CimInstance Win32_Process -Filter "Name='screenpipe.exe'" |
    Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($recorders, 'OrdinalIgnoreCase') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 800
}

$KeepAlive = 'Vitoz Memory keep alive'

# Looks every 5 minutes. If something ended Vitoz, it opens again. A copy that is not needed steps aside by itself.
function Set-KeepAlive($program, $arguments, $folder) {
  $action = New-ScheduledTaskAction -Execute $program -Argument $arguments -WorkingDirectory $folder
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
  $who = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances Parallel -ExecutionTimeLimit ([TimeSpan]::Zero)
  Register-ScheduledTask -TaskName $KeepAlive -Action $action -Trigger $trigger -Principal $who -Settings $settings -Force | Out-Null
}
function Remove-KeepAlive { Unregister-ScheduledTask -TaskName $KeepAlive -Confirm:$false -ErrorAction SilentlyContinue }
