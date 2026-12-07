#Requires -Version 5.1
param(
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$AppSrc = Join-Path $RepoRoot "dist\desktop\app"

if (-not $SkipBuild -or -not (Test-Path (Join-Path $AppSrc "Nexus.exe"))) {
  & (Join-Path $PSScriptRoot "build.ps1")
}

$InstallDir = Join-Path $env:LOCALAPPDATA "Programs\Nexus"
Write-Host "[Nexus] Instalando em $InstallDir..." -ForegroundColor Green
if (Test-Path $InstallDir) {
  Remove-Item $InstallDir -Recurse -Force
}
Copy-Item $AppSrc $InstallDir -Recurse -Force

$cliCmd = @'
@echo off
setlocal
title Nexus
"%~dp0resources\opencode-cli.exe" %*
exit /b %ERRORLEVEL%
'@
Set-Content -Path (Join-Path $InstallDir "nexus.cmd") -Value $cliCmd -Encoding ASCII

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $userPath) { $userPath = "" }
if ($userPath -notlike "*$InstallDir*") {
  $newPath = if ($userPath.Trim()) { $userPath.TrimEnd(";") + ";" + $InstallDir } else { $InstallDir }
  [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
  Write-Host "[Nexus] Adicionado ao PATH do usuario. Reabra o terminal para usar 'nexus'." -ForegroundColor Green
}

$ws = New-Object -ComObject WScript.Shell
$shortcuts = @(
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "Nexus.lnk"),
  (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Nexus.lnk")
)
foreach ($lnkPath in $shortcuts) {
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
