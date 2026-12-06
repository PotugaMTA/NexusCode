param([string]$OutputDirectory, [string]$NodeVersion = '24.23.0')
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$version = (Get-Content -LiteralPath (Join-Path $repo 'CLI/package.json') -Raw | ConvertFrom-Json).version
if ($NodeVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Versao Node invalida.' }
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $repo "artifacts/releases/$version" }
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Use uma pasta de saida nova para evitar misturar builds.' }
$package = Join-Path $OutputDirectory "NexusCode-$version-Windows-x64"
$app = Join-Path $package 'app'
$publish = Join-Path $OutputDirectory 'publish'
New-Item -ItemType Directory -Force -Path $app, (Join-Path $app 'runtime'), (Join-Path $app 'licenses') | Out-Null
Push-Location -LiteralPath (Join-Path $repo 'CLI')
try { npm run build; if ($LASTEXITCODE -ne 0) { throw 'Build da CLI falhou.' } } finally { Pop-Location }
dotnet publish (Join-Path $repo 'Desktop-WPF/src/NexusCode.csproj') -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None -o $publish
if ($LASTEXITCODE -ne 0) { throw 'Build do Desktop falhou.' }
Copy-Item -LiteralPath (Join-Path $publish 'NexusCode.exe') -Destination $app
& (Join-Path $repo 'Launcher/install-nexuscode-cli.ps1') -InstallRoot $app
$zipName = "node-v$NodeVersion-win-x64.zip"
$nodeZip = Join-Path $OutputDirectory $zipName
$base = "https://nodejs.org/dist/v$NodeVersion"
Invoke-WebRequest "$base/$zipName" -OutFile $nodeZip -UseBasicParsing
$sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
$line = ($sums -split "`n" | Where-Object { $_.Trim().EndsWith("  $zipName") } | Select-Object -First 1)
if (-not $line -or (Get-FileHash -LiteralPath $nodeZip -Algorithm SHA256).Hash -ine ($line -split '\s+')[0]) { throw 'Checksum oficial do Node nao corresponde.' }
Expand-Archive -LiteralPath $nodeZip -DestinationPath (Join-Path $OutputDirectory 'node')
$nodeRoot = Join-Path $OutputDirectory "node/node-v$NodeVersion-win-x64"
Copy-Item -LiteralPath (Join-Path $nodeRoot 'node.exe') -Destination (Join-Path $app 'runtime/node.exe')
Copy-Item -LiteralPath (Join-Path $nodeRoot 'LICENSE') -Destination (Join-Path $app 'licenses/Node-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $repo 'LICENSE') -Destination (Join-Path $app 'licenses/NexusCode-LICENSE.txt')
Get-ChildItem -LiteralPath $publish -File | Where-Object { $_.Name -match 'LICENSE|NOTICE|ThirdParty' } | Copy-Item -Destination (Join-Path $app 'licenses')
# .NET notices are also packaged explicitly for the self-contained runtime.
Invoke-WebRequest 'https://raw.githubusercontent.com/dotnet/runtime/v8.0.0/LICENSE.TXT' -OutFile (Join-Path $app 'licenses/DotNet-LICENSE.txt') -UseBasicParsing
Invoke-WebRequest 'https://raw.githubusercontent.com/dotnet/runtime/v8.0.0/THIRD-PARTY-NOTICES.TXT' -OutFile (Join-Path $app 'licenses/DotNet-THIRD-PARTY-NOTICES.txt') -UseBasicParsing
foreach ($file in @('Instalar.cmd','install.ps1','LEIA-ME.txt')) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $package }
$files = @(Get-ChildItem -LiteralPath $app -File -Recurse | ForEach-Object {
    @{ path = $_.FullName.Substring($app.Length + 1); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
})
@{ version = $version; platform = 'win-x64'; node = $NodeVersion; files = $files } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $package 'manifest.json') -Encoding UTF8
$archive = Join-Path $OutputDirectory "NexusCode-$version-Windows-x64.zip"
Compress-Archive -LiteralPath $package -DestinationPath $archive -CompressionLevel Optimal
((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($archive)) | Set-Content -LiteralPath (Join-Path $OutputDirectory 'SHA256SUMS.txt') -Encoding ASCII
Write-Output "RELEASE_PACKAGE=$archive"
