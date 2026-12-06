param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference = 'Stop'
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('nexus-release-test-' + [guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $Archive -DestinationPath $testRoot
$package = Get-ChildItem -LiteralPath $testRoot -Directory | Select-Object -First 1
$installed = Join-Path $testRoot 'installed'
$shortcuts = Join-Path $testRoot 'shortcuts'
$oldUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
& (Join-Path $package.FullName 'install.ps1') -InstallRoot $installed -SkipPath -ShortcutDirectory $shortcuts
if ([Environment]::GetEnvironmentVariable('Path','User') -ne $oldUserPath) { throw 'Teste alterou o PATH real.' }
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $shortcuts 'NexusCode Desktop.lnk'))
if ($shortcut.TargetPath -ne (Join-Path $installed 'NexusCode.exe')) { throw 'Atalho aponta para destino incorreto.' }
$oldPath = $env:Path
$oldState = $env:NEXUSCODE_HOME
$oldDotnet = $env:DOTNET_ROOT
try {
    $env:Path = "$env:SystemRoot\System32;$env:SystemRoot"
    $env:NEXUSCODE_HOME = Join-Path $testRoot 'state'
    $env:DOTNET_ROOT = Join-Path $testRoot 'no-system-dotnet'
    $version = & (Join-Path $installed 'bin/nexuscode.cmd') --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch 'NexusCode') { throw 'CLI sem Node global falhou.' }
    Write-Output "CLI BUNDLED OK: $version"
    $process = Start-Process -FilePath (Join-Path $installed 'NexusCode.exe') -ArgumentList '--demo' -WindowStyle Hidden -PassThru
    try {
        $deadline = (Get-Date).AddSeconds(30)
        while ((Get-Date) -lt $deadline) {
            $process.Refresh()
            if ($process.HasExited -or $process.MainWindowHandle -ne [IntPtr]::Zero) { break }
            Start-Sleep -Milliseconds 250
        }
        if ($process.HasExited -or $process.MainWindowTitle -ne 'NexusCode' -or -not $process.Responding) { throw 'Desktop self-contained nao abriu.' }
        Write-Output 'DESKTOP BUNDLED OK: janela NexusCode responsiva.'
    } finally { if (-not $process.HasExited) { Stop-Process -Id $process.Id } }
} finally {
    $env:Path = $oldPath
    $env:NEXUSCODE_HOME = $oldState
    $env:DOTNET_ROOT = $oldDotnet
}
$license = Join-Path $package.FullName 'app/licenses/NexusCode-LICENSE.txt'
Add-Content -LiteralPath $license -Value 'test corruption'
$rejected = $false
try { & (Join-Path $package.FullName 'install.ps1') -InstallRoot (Join-Path $testRoot 'must-not-install') -SkipPath -SkipShortcuts } catch { $rejected = $true }
if (-not $rejected -or (Test-Path -LiteralPath (Join-Path $testRoot 'must-not-install'))) { throw 'Instalador aceitou pacote danificado.' }
Write-Output 'INTEGRITY OK: pacote alterado rejeitado antes da instalacao.'
Write-Output "RELEASE TEST OK: $testRoot"
