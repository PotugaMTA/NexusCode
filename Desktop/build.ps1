$ErrorActionPreference = 'Stop'
$cli = Join-Path (Split-Path -Parent $PSScriptRoot) 'CLI'
$source = Join-Path $PSScriptRoot 'src'
$publish = Join-Path $source 'publish'

Push-Location -LiteralPath $cli
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar o motor da CLI.' }
}
finally { Pop-Location }

dotnet publish (Join-Path $source 'NexusCode.csproj') -c Release -r win-x64 --self-contained false `
    -p:PublishSingleFile=true -p:DebugType=None -o $publish
if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o Desktop.' }
Copy-Item -LiteralPath (Join-Path $publish 'NexusCode.exe') -Destination (Join-Path $PSScriptRoot 'NexusCode.exe') -Force
