# Stops Vitoz Memory and removes it. Your data stays unless you add -DeleteData.
param([switch]$DeleteData)
$ErrorActionPreference = 'Stop'
$base = if ($env:VITOZ_HOME) { $env:VITOZ_HOME } else { Join-Path $env:USERPROFILE 'VitozMemory' }
. (Join-Path $PSScriptRoot 'common.ps1')
Set-Location $env:TEMP

$raw = $null
$config = Join-Path $base 'config.json'
if (Test-Path $config) { $raw = (Get-Content $config -Raw | ConvertFrom-Json).rawDir }

# Tailscale keeps an opened port until it is told to close it.
if ((Test-Path $config) -and (Get-Content $config -Raw | ConvertFrom-Json).phoneOpen) {
  try { & node --no-warnings (Join-Path $base 'app\src\main.ts') phone off | Out-Null } catch { }
}
Remove-KeepAlive
Stop-Vitoz $base
foreach ($link in (Get-StartupLink), (Get-MenuLink), (Get-MenuShortcut)) { if (Test-Path $link) { Remove-Item $link } }
if ($DeleteData) {
  try { powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'secrets.ps1') -Action delete -Name spotify } catch { }
}
foreach ($dir in 'app', 'recorder') { $p = Join-Path $base $dir; if (Test-Path $p) { Remove-Item $p -Recurse -Force } }

if (-not $DeleteData) {
  Write-Host 'Vitoz Memory is removed. Your data is still here:'
  Write-Host "  $base"
  if ($raw) { Write-Host "  $raw" }
  return
}
# The raw folder is ours only if the recorder's database is in it.
if ($raw -and (Test-Path (Join-Path $raw 'db.sqlite'))) {
  Get-ChildItem $raw -Force | Where-Object { $_.Name -match '^(db\.sqlite.*|data|pipes|recorder\.log|screenpipe.*\.log)$' } | Remove-Item -Recurse -Force
}
foreach ($item in 'config.json', 'state.json', 'vitoz.sqlite', 'vitoz.sqlite-wal', 'vitoz.sqlite-shm', 'logs') {
  $p = Join-Path $base $item
  if (Test-Path $p) { Remove-Item $p -Recurse -Force }
}
Write-Host 'Vitoz Memory and its data are removed.'
