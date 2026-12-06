<#
  Testa o painel de plano/TODO do Desktop sem provedor de LLM.
  Gera o motor da CLI (o Desktop o embute), roda o harness WPF e devolve o
  código de saída. Falha se o painel deixar de refletir a sessão ou os eventos.

  Uso:  powershell -ExecutionPolicy Bypass -File Desktop-WPF/test-plan.ps1
#>
$ErrorActionPreference = 'Stop'
$cli = Join-Path (Split-Path -Parent $PSScriptRoot) 'CLI'

Push-Location -LiteralPath $cli
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar o motor da CLI.' }
}
finally { Pop-Location }

dotnet run --project (Join-Path $PSScriptRoot 'tests/NexusCode.Desktop.Tests.csproj') -c Release
exit $LASTEXITCODE
