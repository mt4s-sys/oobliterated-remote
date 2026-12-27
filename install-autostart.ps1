param(
  [switch]$Remove
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$startup = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startup "Oobliterated Remote.lnk"

if ($Remove) {
  if (Test-Path $shortcutPath) {
    Remove-Item $shortcutPath -Force
    Write-Host "Autostart removido: $shortcutPath" -ForegroundColor Yellow
  } else {
    Write-Host "Autostart ja estava desligado." -ForegroundColor DarkGray
  }
  exit 0
}

$node = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $node)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $node = $cmd.Source } else { throw "Node.js nao encontrado. Instale o Node LTS primeiro." }
}

$server = Join-Path $root "bridge\server.mjs"
if (-not (Test-Path $server)) { throw "Ponte nao encontrada em $server" }

$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($shortcutPath)
$lnk.TargetPath = $node
$lnk.Arguments = "`"$server`""
$lnk.WorkingDirectory = $root
$lnk.WindowStyle = 7   # minimizado (o codigo de pareamento fica em bridge\data\pair-code.txt)
$lnk.Description = "Oobliterated Remote - ponte do PC"
$lnk.IconLocation = (Join-Path $root "app\icons\icon-192.png") + ",0"
$lnk.Save()

Write-Host "Autostart instalado!" -ForegroundColor Green
Write-Host "  Atalho: $shortcutPath"
Write-Host "  A ponte abre minimizada junto com o Windows."
Write-Host "  Para ver o codigo de pareamento: rode mostrar-codigo.cmd ou abra bridge\data\pair-code.txt"
Write-Host ""
Write-Host "Para remover depois: .\install-autostart.ps1 -Remove"
