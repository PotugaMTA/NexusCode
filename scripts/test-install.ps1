$ErrorActionPreference = 'Stop'
$root = Join-Path $env:TEMP ('Nexus test ' + [guid]::NewGuid())
$source = Join-Path $root 'dist\desktop\app'
$resources = Join-Path $source 'resources'
$old = $env:LOCALAPPDATA
try {
  $env:LOCALAPPDATA = $root
  New-Item -ItemType Directory -Path $resources, "$root\scripts", "$root\Programs\Nexus" -Force | Out-Null
  Copy-Item "$PSScriptRoot\install.ps1" "$root\scripts"
  Set-Content "$root\Programs\Nexus\previous.txt" 'keep'
  Set-Content "$source\Nexus.exe" 'fixture'
  $failed = $false
  try { & "$root\scripts\install.ps1" -SkipBuild -Portable } catch { $failed = $true }
  if (!$failed -or !(Test-Path "$root\Programs\Nexus\previous.txt")) { throw 'Incomplete package replaced installation' }
  foreach ($name in 'app.asar','opencode-cli.exe','opencode-cli.version') { Set-Content "$resources\$name" 'fixture' }
  & "$root\scripts\install.ps1" -SkipBuild -Portable
  foreach ($name in 'Nexus\nexus.cmd','Nexus\nexuscode.cmd','Nexus-backup-*\previous.txt') {
    if (!(Test-Path "$root\Programs\$name")) { throw "Missing $name" }
  }
  Write-Output 'Installer checks passed'
} finally { $env:LOCALAPPDATA = $old }
