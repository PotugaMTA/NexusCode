# CMD shift does not alter %*. Remove the menu selector before invoking Nexus.
param([string]$Selector)
if ($Selector -ne 'cli') { exit 1 }
& (Join-Path $env:APP_DIR 'resources\opencode-cli.exe') @args
exit $LASTEXITCODE
