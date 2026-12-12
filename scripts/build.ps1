#Requires -Version 5.1
param(
  [string]$Version = "2.5.0-nexus"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

function Ensure-Bun {
  $bun = Get-Command bun -ErrorAction SilentlyContinue
  if ($bun) {
    $ver = (& bun --version).Trim()
    if ($ver -eq "1.4.4") { return $bun.Source }
  }
  $localBun = Join-Path $RepoRoot "_tools\bun-windows-x64\bun.exe"
  if ((Test-Path -LiteralPath $localBun) -and ((& $localBun --version).Trim() -eq "1.4.4")) { return $localBun }
  Write-Host "[Nexus] Baixando Bun 1.4.4 local..." -ForegroundColor Green
  $toolsDir = Join-Path $RepoRoot "_tools"
  New-Item -ItemType Directory -Force $toolsDir | Out-Null
  $zip = Join-Path $toolsDir "bun.zip"
  Invoke-WebRequest "https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-windows-x64.zip" -OutFile $zip
  Expand-Archive $zip $toolsDir -Force
  Remove-Item $zip -Force
  return $localBun
}

$bunExe = Ensure-Bun
$env:PATH = "$(Split-Path -Parent $bunExe);$env:PATH"
$env:OPENCODE_CHANNEL = "prod"
$env:OPENCODE_VERSION = $Version

Push-Location $RepoRoot
try {
  Write-Host "[Nexus] Instalando dependencias..." -ForegroundColor Green
  & $bunExe install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { throw "bun install falhou" }

  Write-Host "[Nexus] Compilando CLI (windows-x64-baseline)..." -ForegroundColor Green
  & $bunExe run --cwd packages/cli script/build.ts --single --baseline --skip-install
  if ($LASTEXITCODE -ne 0) { throw "Build da CLI falhou" }

  Write-Host "[Nexus] Compilando Desktop..." -ForegroundColor Green
  & $bunExe run --cwd packages/desktop script/build.ts
  if ($LASTEXITCODE -ne 0) { throw "Build do Desktop falhou" }

  Write-Host "[Nexus] Empacotando Nexus Desktop..." -ForegroundColor Green
  & $bunExe run --cwd packages/desktop script/pack.ts
  if ($LASTEXITCODE -ne 0) { throw "Empacotamento do Desktop falhou" }

  Write-Host "[Nexus] Concluido! Saida em: $RepoRoot\dist\desktop\app" -ForegroundColor Green
} finally {
  Pop-Location
}
