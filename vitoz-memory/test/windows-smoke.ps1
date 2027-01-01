# Starts the installed app the way signing in does, checks it, updates it, then removes it.
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:USERPROFILE 'VitozMemory'
. (Join-Path $PSScriptRoot '..\windows\common.ps1')
function Check($what, $ok) { if (-not $ok) { Get-Content "$base\logs\vitoz.log" -ErrorAction SilentlyContinue; throw "Failed: $what" }; Write-Host "ok $what" }
function Ours { @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.ProcessId -ne $PID -and $_.CommandLine.Contains('VitozMemory') -and $_.Name -in 'node.exe', 'screenpipe.exe' }) }

Check 'recorder unpacked' (Get-ChildItem "$base\recorder" -Filter screenpipe.exe -Recurse)
Check 'starts at sign in' (Test-Path (Get-StartupLink))
$task = Get-ScheduledTask -TaskName $KeepAlive -ErrorAction SilentlyContinue
Check 'looks every 5 minutes' ($task -and $task.Triggers[0].Repetition.Interval -eq 'PT5M')
Check 'in the Start menu' ((Get-Content (Get-MenuLink) -Raw) -match 'http://vitoz\.localhost:3737/\?k=')
Check 'Start menu shortcut' ((Test-Path (Get-MenuShortcut)) -and ((New-Object -ComObject WScript.Shell).CreateShortcut((Get-MenuShortcut)).Arguments -match 'http://vitoz\.localhost:3737/\?k='))

$file = "$base\config.json"
$config = Get-Content $file -Raw | ConvertFrom-Json
Check 'points at the locked recorder' ($config.recorder -like '*0.4.15*screenpipe.exe')
$config.recorder = (Get-Command node).Source
$config.recorderArgs = @((Resolve-Path "$PSScriptRoot\fake-recorder.ts").Path)
$config.quiet.on = $false
$config | ConvertTo-Json -Depth 6 | Set-Content $file -Encoding UTF8

Start-Process (Get-StartupLink)
$headers = @{ Authorization = "Bearer $($config.key)" }
$state = ''
for ($i = 0; $i -lt 80 -and $state -ne 'recording'; $i++) {
  Start-Sleep -Milliseconds 500
  try { $state = (Invoke-RestMethod "http://127.0.0.1:3737/api/status" -Headers $headers).state } catch { }
}
Check "records after sign in ($state)" ($state -eq 'recording')
$health = (Invoke-RestMethod "http://127.0.0.1:3737/api/health" -Headers $headers).lines
$health | ForEach-Object { Write-Host "   $($_.name): $($_.text)" }
Check 'knows when you signed in' ($health[0].text -notmatch '^Not seen yet\.$')
$windows = @(Ours | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue } | Where-Object { $_.MainWindowHandle -ne 0 })
Check 'no window on screen' ($windows.Count -eq 0)

$playing = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$base\app\windows\now-playing.ps1" -Once
Check "Windows says what is playing ($playing)" ($LASTEXITCODE -eq 0 -and "$playing".StartsWith('['))

# Something ends every one of our programs at once. The check brings it back, once.
Ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
Start-ScheduledTask -TaskName $KeepAlive
$state = ''
for ($i = 0; $i -lt 80 -and $state -ne 'recording'; $i++) {
  Start-Sleep -Milliseconds 500
  try { $state = (Invoke-RestMethod "http://127.0.0.1:3737/api/status" -Headers $headers).state } catch { }
}
Check "comes back after being closed ($state)" ($state -eq 'recording')
Start-ScheduledTask -TaskName $KeepAlive
Start-Sleep 5
Check 'a second look changes nothing' (@(Ours | Where-Object { $_.CommandLine.TrimEnd().EndsWith('guard') -and $_.Name -eq 'node.exe' }).Count -eq 1)

Invoke-RestMethod 'http://127.0.0.1:3737/api/pause' -Method Post -Headers $headers -ContentType 'application/json' -Body '{"minutes":null}' | Out-Null
Start-Sleep 3
Check 'pause ends the recorder' (@(Ours | Where-Object { $_.CommandLine.Contains('fake-recorder') }).Count -eq 0)

& "$PSScriptRoot\..\windows\setup.ps1" -NoStart
Check 'update stops the old copy' (@(Ours).Count -eq 0)
Check 'update keeps the pause' ((Get-Content "$base\state.json" -Raw | ConvertFrom-Json).pause)
Check 'update keeps the key' ((Get-Content $file -Raw | ConvertFrom-Json).key -eq $config.key)

& "$base\app\windows\uninstall.ps1"
Check 'app removed' (-not (Get-ScheduledTask -TaskName $KeepAlive -ErrorAction SilentlyContinue) -and -not (Test-Path "$base\app") -and -not (Test-Path (Get-StartupLink)) -and -not (Test-Path (Get-MenuLink)) -and -not (Test-Path (Get-MenuShortcut)))
Check 'data kept' (Test-Path "$base\vitoz.sqlite")
