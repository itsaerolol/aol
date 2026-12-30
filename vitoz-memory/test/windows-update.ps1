# Rehearses the update on a clean Windows: the version from before, running and with days in it, then this one on top, then back.
param([Parameter(Mandatory)][string]$Before)
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:USERPROFILE 'VitozMemory'
. (Join-Path $PSScriptRoot '..\windows\common.ps1')
$node = (Get-Command node).Source
$file = "$base\config.json"
$db = "$base\vitoz.sqlite"
function Check($what, $ok) { if (-not $ok) { Get-Content "$base\logs\vitoz.log" -Tail 60 -ErrorAction SilentlyContinue; throw "Failed: $what" }; Write-Host "ok $what" }
function Config { Get-Content $file -Raw | ConvertFrom-Json }
function Ask($path) { Invoke-RestMethod "http://127.0.0.1:3737$path" -Headers @{ Authorization = "Bearer $((Config).key)" } }
function OldDays { & $node --no-warnings "$PSScriptRoot\update-data.ts" read $db }
# The real recorder never runs here, so each version gets its own stand in after its setup.
function Start-With($from) {
  $c = Config
  $c.recorder = $node
  $c.recorderArgs = @("$from\test\fake-recorder.ts")
  $c.quiet.on = $false
  $c | ConvertTo-Json -Depth 6 | Set-Content $file -Encoding UTF8
  Start-Process (Get-StartupLink)
  $state = ''
  for ($i = 0; $i -lt 80 -and $state -ne 'recording'; $i++) { Start-Sleep -Milliseconds 500; try { $state = (Ask '/api/status').state } catch { } }
  $state
}
function Totals { $d = (Get-Date).AddDays(-3).ToString('yyyy-MM-dd'); Ask "/api/day?d=$d" }
$new = Split-Path $PSScriptRoot -Parent

& "$Before\windows\setup.ps1" -NoStart
$c = Config
$c.rawDir = Join-Path $env:RUNNER_TEMP 'other drive\raw'
$c.keepScreenshots = $true
$c.blockedSites = @($c.blockedSites) + 'private.example'
$c | ConvertTo-Json -Depth 6 | Set-Content $file -Encoding UTF8
Check 'the version from before records' ((Start-With $Before) -eq 'recording')
$old = & $node --no-warnings "$PSScriptRoot\update-data.ts" fill $db
Check 'it has days in it' ($old.Length -gt 5000)
$was = Totals

# It is running while the update comes, as on a real PC.
& "$new\windows\setup.ps1" -NoStart
$now = Config
Check 'keeps the key, so the open page still works' ($now.key -eq $c.key)
Check 'keeps the folder for raw data' ($now.rawDir -eq $c.rawDir)
Check 'keeps the choice to keep screenshots' ($now.keepScreenshots -eq $true)
Check 'keeps the block list' ($now.blockedSites -contains 'private.example')
Check 'points at the real recorder again' ($now.recorder -like '*screenpipe.exe')
Check 'the new version records' ((Start-With $new) -eq 'recording')
Check 'every old day is untouched' ((OldDays) -eq $old)
$is = Totals
Check 'an old day shows the same time' ((ConvertTo-Json $is.totals.projects -Depth 5) -eq (ConvertTo-Json $was.totals.projects -Depth 5) -and $is.totals.projects)
Check 'notes stay off until you turn them on' ((Config).notes.on -eq $false -and (Ask '/api/status').settings.notes.on -eq $false)
Check 'other tools can not look' ((Config).tools -eq $false)
foreach ($path in '/api/days', '/api/about', '/api/health', '/api/search?q=orchard') { Check "answers $path" (Ask $path) }
Check 'nothing crashed' (-not (Select-String -Path "$base\logs\vitoz.log" -Pattern 'crashed|failed' -Quiet))

# And back again, in case the new one is not liked.
& "$Before\windows\setup.ps1" -NoStart
Check 'the version from before still runs' ((Start-With $Before) -eq 'recording')
Check 'and still has every old day' ((OldDays) -eq $old)

& "$new\windows\setup.ps1" -NoStart
& "$base\app\windows\uninstall.ps1"
Check 'app removed' (-not (Test-Path "$base\app"))
