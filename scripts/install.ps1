#Requires -Version 5.1
param(
  [switch]$SkipBuild,
  [switch]$Portable
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$AppSrc = Join-Path $RepoRoot "dist\desktop\app"

if (-not $SkipBuild) {
  & (Join-Path $PSScriptRoot "build.ps1")
}

$InstallDir = Join-Path $env:LOCALAPPDATA "Programs\Nexus"
Write-Host "[Nexus] Instalando em $InstallDir..." -ForegroundColor Green
function Assert-NexusFiles([string]$Folder) {
  foreach ($name in @('Nexus.exe','resources\app.asar','resources\opencode-cli.exe','resources\opencode-cli.version')) {
    $file = Get-Item -LiteralPath (Join-Path $Folder $name) -ErrorAction Stop
    if ($file.PSIsContainer -or !$file.Length) { throw "Arquivo invalido: $name" }
  }
}
Assert-NexusFiles $AppSrc
$parent = Split-Path -Parent $InstallDir
New-Item -ItemType Directory -Force -Path $parent | Out-Null
$id = [guid]::NewGuid().ToString('N')
$stage = Join-Path $parent "Nexus-stage-$id"
$backup = Join-Path $parent "Nexus-backup-$id"
Copy-Item -LiteralPath $AppSrc -Destination $stage -Recurse
Assert-NexusFiles $stage

$cliCmd = @'
@echo off
setlocal
title Nexus
"%~dp0resources\opencode-cli.exe" %*
exit /b %ERRORLEVEL%
'@
foreach ($aliasName in @('nexus.cmd','nexuscode.cmd')) {
  Set-Content -LiteralPath (Join-Path $stage $aliasName) -Value $cliCmd -Encoding ASCII
}
if (Test-Path -LiteralPath $InstallDir) {
  Rename-Item -LiteralPath $InstallDir -NewName (Split-Path -Leaf $backup)
  Write-Host "[Nexus] Instalacao anterior preservada em $backup"
}
try {
  Rename-Item -LiteralPath $stage -NewName 'Nexus'
} catch {
  if ((Test-Path -LiteralPath $backup) -and !(Test-Path -LiteralPath $InstallDir)) {
    Rename-Item -LiteralPath $backup -NewName 'Nexus'
  }
  throw
}

if ($Portable) { return }
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $userPath) { $userPath = "" }
$entries = @($userPath -split ';' | Where-Object { $_.Trim().Trim('"').TrimEnd('\') -ine $InstallDir })
if (($userPath -split ';')[0] -ine $InstallDir) {
  $newPath = if ($userPath.Trim()) { $InstallDir + ";" + ($entries -join ";") } else { $InstallDir }
  [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
  Write-Host "[Nexus] Adicionado ao PATH do usuario. Reabra o terminal para usar 'nexus'." -ForegroundColor Green
}

$ws = New-Object -ComObject WScript.Shell
$shortcuts = @(
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "Nexus.lnk"),
  (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Nexus.lnk")
)
foreach ($lnkPath in $shortcuts) {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $lnkPath) | Out-Null
  $lnk = $ws.CreateShortcut($lnkPath)
  $lnk.TargetPath = Join-Path $InstallDir "Nexus.exe"
  $lnk.WorkingDirectory = $InstallDir
  $lnk.IconLocation = (Join-Path $InstallDir "Nexus.exe") + ",0"
  $lnk.Description = "Nexus - AI Coding Agent"
  $lnk.Save()
}

Write-Host ""
Write-Host "[Nexus] Instalacao concluida!" -ForegroundColor Green
Write-Host "  Desktop : Atalho 'Nexus' na Area de Trabalho e Menu Iniciar"
Write-Host "  CLI     : Abra um novo terminal e digite 'nexus'"
