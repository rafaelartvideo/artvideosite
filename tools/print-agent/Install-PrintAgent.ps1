# Union World Print Agent - per-user installation, no administrator privileges.
[CmdletBinding()]
param([switch]$StartNow,[switch]$NoStartup)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'UnionWorld-PrintAgent.exe'
if (!(Test-Path -LiteralPath $source -PathType Leaf)) {
    throw 'Extraia todos os arquivos do pacote antes de executar o instalador.'
}
$running = Get-Process -Name 'UnionWorld-PrintAgent' -ErrorAction SilentlyContinue
if ($running) {
    throw 'Use Sair do agente no icone ao lado do relogio e confirme que nao existem trabalhos em andamento antes de atualizar.'
}
$target = Join-Path $env:LOCALAPPDATA 'UnionWorld\PrintAgent\app'
New-Item -ItemType Directory -Path $target -Force | Out-Null
# Copy only the known published executable. No network requests or execution-policy changes.
$exe = Join-Path $target 'UnionWorld-PrintAgent.exe'
$existingInstall = Test-Path -LiteralPath $exe -PathType Leaf
Copy-Item -LiteralPath $source -Destination $exe -Force
$startup = [Environment]::GetFolderPath('Startup')
$startMenu = [Environment]::GetFolderPath('Programs')
$shell = New-Object -ComObject WScript.Shell
function Write-Shortcut([string]$path, [string]$arguments = '') {
    $shortcut = $shell.CreateShortcut($path)
    $shortcut.TargetPath = $exe
    $shortcut.Arguments = $arguments
    $shortcut.WorkingDirectory = $target
    $shortcut.Description = 'Union World - servidor de impressao'
    $shortcut.Save()
}
Write-Shortcut (Join-Path $startMenu 'Union Print Agent.lnk')
$startupLink = Join-Path $startup 'Union Print Agent.lnk'
if ($NoStartup) {
    if (Test-Path -LiteralPath $startupLink) { Remove-Item -LiteralPath $startupLink }
}
elseif (!$existingInstall -or (Test-Path -LiteralPath $startupLink)) { Write-Shortcut $startupLink '--background' }
# Existing installations with startup disabled retain that preference.
Write-Host "Instalado em: $exe"
Write-Host 'Configuracoes protegidas e drivers existentes foram preservados.'
Write-Host 'Abra o agente pelo menu Iniciar e configure o servidor da empresa.'
if ($StartNow) { Start-Process -FilePath $exe }
