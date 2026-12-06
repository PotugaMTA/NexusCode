[CmdletBinding()]
param(
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'NexusCode'),
    [string]$CliRoot = (Join-Path $PSScriptRoot '..\CLI'),
    [switch]$AddToPath
)

$ErrorActionPreference = 'Stop'
$sourceCmd = Join-Path $PSScriptRoot 'nexuscode.cmd'
$bundle = Join-Path $CliRoot 'dist/cli.js'
foreach ($source in @($sourceCmd, $bundle)) {
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Arquivo necessario nao encontrado: $source" }
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
$binDir = Join-Path $InstallRoot 'bin'
$cliDir = Join-Path $InstallRoot 'cli'
$distDir = Join-Path $cliDir 'dist'
New-Item -ItemType Directory -Force -Path $binDir, $distDir | Out-Null
$targetBundle = Join-Path $distDir 'cli.js'
if ([IO.Path]::GetFullPath($bundle) -ine $targetBundle) {
    Copy-Item -LiteralPath $bundle -Destination $targetBundle -Force
}
foreach ($name in @('package.json', 'LICENSE')) {
    $source = Join-Path $CliRoot $name
    $target = Join-Path $cliDir $name
    if ((Test-Path -LiteralPath $source) -and [IO.Path]::GetFullPath($source) -ine $target) {
        Copy-Item -LiteralPath $source -Destination $target -Force
    }
}
$assets = Join-Path $CliRoot 'assets'
$targetAssets = Join-Path $cliDir 'assets'
if ((Test-Path -LiteralPath $assets) -and [IO.Path]::GetFullPath($assets) -ine $targetAssets) {
    New-Item -ItemType Directory -Force -Path $targetAssets | Out-Null
    Get-ChildItem -LiteralPath $assets -File | Copy-Item -Destination $targetAssets -Force
}
$targetCmd = Join-Path $binDir 'nexuscode.cmd'
if ([IO.Path]::GetFullPath($sourceCmd) -ine $targetCmd) {
    Copy-Item -LiteralPath $sourceCmd -Destination $targetCmd -Force
}

if ($AddToPath) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @($userPath -split ';' | Where-Object { $_ -and $_.Trim() })
    $alreadyPresent = @($parts | Where-Object { $_.Trim().TrimEnd('\') -ieq $binDir.TrimEnd('\') }).Count -gt 0
    if (-not $alreadyPresent) {
        [Environment]::SetEnvironmentVariable('Path', (($parts + $binDir) -join ';'), 'User')
    }
    Write-Host '[NexusCode] Abra um novo terminal para usar o PATH atualizado.'
}
Write-Host "[NexusCode] CLI NexusCode instalada: $targetCmd"
if (-not $AddToPath) { Write-Host '[NexusCode] PATH preservado. Use -AddToPath se quiser adicionar o comando ao PATH.' }
