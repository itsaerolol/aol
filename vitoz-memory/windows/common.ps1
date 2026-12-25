function Get-StartupLink { Join-Path ([Environment]::GetFolderPath('Startup')) 'Vitoz Memory.lnk' }
function Get-MenuLink { Join-Path ([Environment]::GetFolderPath('Programs')) 'Vitoz Memory.url' }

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
