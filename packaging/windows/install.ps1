[CmdletBinding()]
param(
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'NexusCode'),
    [switch]$SkipPath,
    [switch]$SkipShortcuts,
    [string]$ShortcutDirectory
)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem) { throw 'Esta versao requer Windows x64.' }
$payload = Join-Path $PSScriptRoot 'app'
$manifestFile = Join-Path $PSScriptRoot 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json
foreach ($required in @('NexusCode.exe', 'runtime\node.exe', 'cli\dist\cli.js', 'bin\nexuscode.cmd')) {
    if ($required -notin @($manifest.files | ForEach-Object { $_.path.Replace('/', '\') })) { throw "Manifesto incompleto: $required" }
}
foreach ($entry in $manifest.files) {
    $file = [IO.Path]::GetFullPath((Join-Path $payload $entry.path))
    if (-not $file.StartsWith([IO.Path]::GetFullPath($payload).TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Caminho invalido no manifesto.' }
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Arquivo ausente: $($entry.path)" }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $entry.sha256) { throw "Arquivo danificado: $($entry.path)" }
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
if ($InstallRoot -eq [IO.Path]::GetFullPath($payload)) { throw 'Escolha uma pasta de instalacao diferente da origem.' }
New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null
# Copy only listed files; preserve existing user data and unrelated files.
foreach ($entry in $manifest.files) {
    $destination = Join-Path $InstallRoot $entry.path
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
    Copy-Item -LiteralPath (Join-Path $payload $entry.path) -Destination $destination -Force
}
$bin = Join-Path $InstallRoot 'bin'
if (-not $SkipPath) {
    $oldPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $remaining = @($oldPath -split ';' | Where-Object { $_ -and $_.Trim().TrimEnd('\') -ine $bin.TrimEnd('\') })
    [Environment]::SetEnvironmentVariable('Path', (@($bin) + $remaining -join ';'), 'User')
    $env:Path = "$bin;$env:Path"
}
if (-not $SkipShortcuts) {
    $folders = if ($ShortcutDirectory) { @($ShortcutDirectory) } else {
        @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($folder in $folders) {
        New-Item -ItemType Directory -Force -Path $folder | Out-Null
        $shortcut = $shell.CreateShortcut((Join-Path $folder 'NexusCode Desktop.lnk'))
        $shortcut.TargetPath = Join-Path $InstallRoot 'NexusCode.exe'
        $shortcut.WorkingDirectory = $InstallRoot
        $shortcut.IconLocation = (Join-Path $InstallRoot 'NexusCode.exe') + ',0'
        $shortcut.Save()
    }
}
Write-Output "NexusCode instalado em $InstallRoot"
Write-Output 'Abra um novo CMD/Windows Terminal e execute: nexuscode'
