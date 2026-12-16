# Removes application and shortcuts; preserves credentials/configuration for deliberate recovery.
$ErrorActionPreference = 'Stop'
if (Get-Process -Name 'UnionWorld-PrintAgent' -ErrorAction SilentlyContinue) {
    throw 'Use Sair do agente no icone ao lado do relogio antes de desinstalar.'
}
foreach ($folder in @([Environment]::GetFolderPath('Startup'),[Environment]::GetFolderPath('Programs'))) {
    $link = Join-Path $folder 'Union Print Agent.lnk'
    if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link }
}
$exe = Join-Path $env:LOCALAPPDATA 'UnionWorld\PrintAgent\app\UnionWorld-PrintAgent.exe'
if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe }
Write-Host 'Aplicativo removido. Configuracao local protegida preservada.'
Write-Host 'Para revogar acesso do computador, desative o servidor no CRM.'
