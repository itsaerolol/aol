# Sets up Vitoz Memory for the person signed in. No admin needed. Safe to run again to update.
param([switch]$NoStart)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$version = '0.4.15'
$url = "https://registry.npmjs.org/@screenpipe/cli-win32-x64/-/cli-win32-x64-$version.tgz"
$sha256 = '31272868c2b59ca7dadfef2bab5daf373b14a23cdaa01d5ef355c747323c89f2'

$base = if ($env:VITOZ_HOME) { $env:VITOZ_HOME } else { Join-Path $env:USERPROFILE 'VitozMemory' }
$app = Join-Path $base 'app'
$recorderDir = Join-Path $base "recorder\$version"
$source = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'common.ps1')

function Step($text) { Write-Host "  $text" }
Write-Host ''
Write-Host 'Setting up Vitoz Memory' -ForegroundColor Cyan

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Node is missing. Install it from nodejs.org, then run this again.' }
$found = [version]((& $node -v).TrimStart('v'))
if ($found -lt [version]'22.18.0') { throw "Node $found is too old. Install version 24 from nodejs.org, then run this again." }
Step "Node $found is ready"

Remove-KeepAlive
Stop-Vitoz $base

$exe = Get-ChildItem $recorderDir -Filter screenpipe.exe -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $exe) {
  Step "Downloading the recorder, Screenpipe $version"
  New-Item -ItemType Directory -Force $recorderDir | Out-Null
  $file = Join-Path $recorderDir 'recorder.tgz'
  Invoke-WebRequest $url -OutFile $file -UseBasicParsing
  # Only this exact file is allowed, and none of its install scripts run.
  $actual = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
  if ($actual -ne $sha256) { Remove-Item $file; throw 'The recorder download did not match the locked version. Nothing was installed.' }
  & "$env:SystemRoot\System32\tar.exe" -xzf $file -C $recorderDir
  if ($LASTEXITCODE -ne 0) { throw 'The recorder could not be unpacked.' }
  Remove-Item $file
  $exe = Get-ChildItem $recorderDir -Filter screenpipe.exe -Recurse | Select-Object -First 1
}
Step 'Recorder is ready'

if (Test-Path $app) { Remove-Item $app -Recurse -Force }
New-Item -ItemType Directory -Force $app | Out-Null
foreach ($item in 'src', 'web', 'windows', 'package.json') { Copy-Item (Join-Path $source $item) $app -Recurse }

$main = Join-Path $app 'src\main.ts'
$info = & $node --no-warnings $main init $exe.FullName | ConvertFrom-Json
if (-not $info.open) { throw 'The settings could not be written.' }
Step "Raw data goes to $($info.rawDir) and is kept for 7 days"

$shell = New-Object -ComObject WScript.Shell
$conhost = "$env:SystemRoot\System32\conhost.exe"
$run = "--headless `"$node`" --no-warnings `"$main`" guard"
$start = $shell.CreateShortcut((Get-StartupLink))
$start.TargetPath = $conhost
$start.Arguments = $run
$start.WorkingDirectory = $app
$start.Description = 'Starts Vitoz Memory when you sign in'
$start.Save()
Set-Content -Path (Get-MenuLink) -Value "[InternetShortcut]`r`nURL=$($info.open)" -Encoding ASCII
$menu = $shell.CreateShortcut((Get-MenuShortcut))
$menu.TargetPath = "$env:SystemRoot\explorer.exe"
$menu.Arguments = "`"$($info.open)`""
$menu.WorkingDirectory = $app
$menu.Description = 'Opens Vitoz Memory'
$menu.Save()
Step 'It will start when you sign in'

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { Step 'The recorder will also download ffmpeg on its first start' }
try { Set-KeepAlive $conhost $run $app; Step 'It comes back within 5 minutes if something closes it' }
catch { Write-Host "  Windows did not allow the 5 minute check. It still starts when you sign in. $($_.Exception.Message)" -ForegroundColor Yellow }
if ($NoStart) { Write-Host 'Done. Not started.'; return }

Start-Process $conhost -ArgumentList $run -WorkingDirectory $app
$up = $false
for ($i = 0; $i -lt 40 -and -not $up; $i++) {
  Start-Sleep -Milliseconds 500
  try { $up = (Invoke-RestMethod $info.ping -TimeoutSec 2).app -eq 'vitoz-memory' } catch { }
}
if (-not $up) { throw "It did not start. See $base\logs\vitoz.log" }
Start-Process $info.open
Write-Host ''
Write-Host 'Vitoz Memory is running. Open it any time from the Start menu.' -ForegroundColor Green
Write-Host 'The first start can take a few minutes while speech files download.'
