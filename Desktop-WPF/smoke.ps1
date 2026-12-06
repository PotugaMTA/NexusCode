<#
  Smoke test do Desktop: inicia o executável em modo demonstração (sem rede),
  espera a janela aparecer, confirma que o processo continua respondendo e então
  encerra apenas o processo que ele mesmo criou.

  Uso:  powershell -ExecutionPolicy Bypass -File Desktop-WPF/smoke.ps1
#>
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'NexusCode.exe'
if (-not (Test-Path -LiteralPath $exe)) {
    throw "Executável ausente. Rode Desktop-WPF/build.ps1 antes do smoke test."
}

$process = Start-Process -FilePath $exe -ArgumentList '--demo' -WindowStyle Hidden -PassThru
try {
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        if ($process.HasExited) { break }
        $process.Refresh()
        if ($process.MainWindowHandle -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 250
    }
    $process.Refresh()
    $result = [pscustomobject]@{
        pid          = $process.Id
        exited       = $process.HasExited
        exitCode     = if ($process.HasExited) { $process.ExitCode } else { $null }
        windowTitle  = $process.MainWindowTitle
        windowHandle = $process.MainWindowHandle.ToInt64()
        responding   = if ($process.HasExited) { $false } else { $process.Responding }
        workingSetMb = if ($process.HasExited) { 0 } else { [math]::Round($process.WorkingSet64 / 1MB, 1) }
    }
    $result | ConvertTo-Json -Compress
    if ($process.HasExited) { throw "O Desktop encerrou durante a inicialização (código $($process.ExitCode))." }
    if ($result.windowTitle -ne 'NexusCode') { throw "A janela não apareceu (título: '$($result.windowTitle)')." }
    if (-not $result.responding) { throw 'O processo parou de responder depois de abrir.' }
    Write-Output 'SMOKE OK'
}
finally {
    if (-not $process.HasExited) {
        Stop-Process -Id $process.Id -Force
        $process.WaitForExit(5000) | Out-Null
    }
}
