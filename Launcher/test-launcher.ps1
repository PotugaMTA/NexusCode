$ErrorActionPreference = 'Stop'
$launcher = Join-Path $PSScriptRoot 'nexuscode.cmd'
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('nexus-launcher-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot | Out-Null
$fakeNode = Join-Path $testRoot 'node.exe'
Set-Content -LiteralPath $fakeNode -Value 'Not an executable; a project-local Node must never be selected.'
Push-Location -LiteralPath $testRoot
try {
    $result = & $launcher --version 2>&1
    if ($LASTEXITCODE -ne 0 -or ($result -join "`n") -notmatch 'NexusCode 1\.2\.0') {
        throw 'Launcher did not select the trusted Node from PATH.'
    }
    Write-Output 'LAUNCHER OK: project-local node.exe ignored; NexusCode started.'
} finally {
    Pop-Location
    Remove-Item -LiteralPath $fakeNode
    Remove-Item -LiteralPath $testRoot
}
