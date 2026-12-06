param([string]$ElectronPath, [string]$DataRoot)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'out/main/index.js'))) {
    $native = Join-Path (Split-Path -Parent $PSScriptRoot) 'Desktop-WPF/NexusCode.exe'
    if (-not (Test-Path -LiteralPath $native -PathType Leaf)) {
        throw 'Compile o Desktop NexusCode com ./Desktop-WPF/build.ps1. A previa Electron requer artefactos locais que nao acompanham o repositorio.'
    }
    Start-Process -FilePath $native -WindowStyle Hidden
    return
}
if (-not $ElectronPath) {
    $candidates = @(
        (Join-Path $PSScriptRoot 'node_modules/electron/dist/electron.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs/GambiarraCode/electron/electron.exe')
    )
    $ElectronPath = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (-not $ElectronPath -or -not (Test-Path -LiteralPath $ElectronPath -PathType Leaf)) {
    throw 'Electron nao encontrado. Use -ElectronPath com o caminho do electron.exe instalado.'
}
foreach ($required in @('out/main/index.js', 'out/renderer/index.html', 'resources/opencode-cli.exe', 'node_modules/electron-log')) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $required))) { throw "Falta o componente local: $required" }
}
$oldData = $env:NEXUSCODE_XDG_ROOT
$oldNode = $env:ELECTRON_RUN_AS_NODE
try {
    if ($DataRoot) { $env:NEXUSCODE_XDG_ROOT = [IO.Path]::GetFullPath($DataRoot) }
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    $process = Start-Process -FilePath $ElectronPath -ArgumentList ('"' + $PSScriptRoot + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    Write-Output "NexusCode iniciado (PID $($process.Id))."
} finally {
    $env:NEXUSCODE_XDG_ROOT = $oldData
    $env:ELECTRON_RUN_AS_NODE = $oldNode
}
