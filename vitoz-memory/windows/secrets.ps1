# Stores one secret in Windows Credential Manager. The secret arrives on stdin, never on the command line.
param([ValidateSet('get', 'set', 'delete')][string]$Action = 'get', [string]$Name = 'spotify')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.PasswordVault, Windows.Security.Credentials, ContentType = WindowsRuntime]
$vault = New-Object Windows.Security.Credentials.PasswordVault
$resource = 'VitozMemory'
function Find() {
  try { $vault.Retrieve($resource, $Name) } catch { $null }
}
if ($Action -eq 'get') {
  $hit = Find
  if ($hit) { $hit.RetrievePassword(); [Console]::Out.Write($hit.Password) }
  exit 0
}
$old = Find
if ($old) { $vault.Remove($old) }
if ($Action -eq 'delete') { exit 0 }
$secret = [Console]::In.ReadToEnd()
if (-not $secret) { throw 'Nothing to store.' }
$vault.Add((New-Object Windows.Security.Credentials.PasswordCredential($resource, $Name, $secret)))
