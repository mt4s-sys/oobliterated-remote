# Oobliterated Remote - inicia a ponte do PC em PowerShell (mostra o banner com o codigo de pareamento).
# Uso: powershell -ExecutionPolicy Bypass -File mobile-remote\bridge\start-remote.ps1 [argumentos extras]
$ErrorActionPreference = "Stop"

$node = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $node)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $node = $cmd.Source } else {
    Write-Host "Node.js nao encontrado. Instale o Node LTS (https://nodejs.org) e tente de novo." -ForegroundColor Red
    exit 1
  }
}

$server = Join-Path $PSScriptRoot "server.mjs"
if (-not (Test-Path $server)) {
  Write-Host "Ponte nao encontrada em $server" -ForegroundColor Red
  exit 1
}

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
Set-Location -LiteralPath $PSScriptRoot
& $node $server @args
exit $LASTEXITCODE
