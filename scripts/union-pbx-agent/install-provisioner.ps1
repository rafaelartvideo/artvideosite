<#
.SYNOPSIS
  Publicacao UNICA do codigo do PABX na VPS compartilhada (executar no PowerShell, na raiz do repositorio).

.DESCRIPTION
  Depois desta instalacao, ativar o PABX de qualquer empresa e feito pelo CRM, sem acessar a VPS.
  O script:
    1. confere SSH/SCP e os arquivos locais (SHA-256);
    2. transfere o pacote para um diretorio temporario da VPS;
    3. executa install-provisioner.sh (idempotente, com backup e validacoes);
    4. valida o codigo compartilhado contra todos os perfis e coordena os agentes ativos numa janela sem chamadas; preserva chaves e configuracoes.
  Repetir o comando leva a VPS ja cadastrada para a versao oficial (release.json), sem novo token e para todas as empresas.

  O token de instalacao e gerado no CRM (Integracoes > PABX > Infraestrutura > Cadastrar VPS),
  vale por 30 minutos e so pode ser usado uma vez. Ele e lido de forma oculta e enviado ao
  servidor por entrada padrao (nao fica em historico nem na lista de processos).

.PARAMETER VpsHost
  Endereco (DNS ou IP) da VPS.
.PARAMETER User
  Usuario SSH com permissao de root (padrao: root).
.PARAMETER Port
  Porta SSH (padrao: 22).
.PARAMETER KeyFile
  Chave privada SSH opcional.
.PARAMETER CheckOnly
  Somente verifica a VPS e o pacote (mostra o que mudaria); nao instala nada e nao pede token.
.PARAMETER Rollback
  Restaura os arquivos da publicacao anterior, numa janela sem chamadas.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost minha-vps.exemplo.com -CheckOnly
  powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost minha-vps.exemplo.com
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$VpsHost,
  [string]$User = 'root',
  [int]$Port = 22,
  [string]$KeyFile,
  [switch]$CheckOnly,
  [switch]$Rollback
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

foreach ($tool in 'ssh', 'scp') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Ferramenta '$tool' nao encontrada. Habilite o 'Cliente OpenSSH' do Windows." }
}
if ($VpsHost -notmatch '^[A-Za-z0-9._:-]{1,253}$' -or $User -notmatch '^[a-z_][a-z0-9_-]{0,31}$') { throw 'Host ou usuario invalido.' }

$source = $PSScriptRoot
if ($CheckOnly -and $Rollback) { throw 'Use -CheckOnly ou -Rollback, nao os dois.' }
# O release.json e a lista oficial de modulos: tudo o que roda na VPS vai no mesmo pacote.
$release = Get-Content (Join-Path $source 'release.json') -Raw | ConvertFrom-Json
$modules = @($release.files.PSObject.Properties.Name)
$files = $modules + @('release.json', 'union-pbx-provisioner.service', 'union-pbx-agent@.service', 'union-pbx-updater.service', 'release-keys.json', 'install-provisioner.sh', 'verify-agent-upgrade.py')
foreach ($name in $files) { if (-not (Test-Path (Join-Path $source $name))) { throw "Arquivo ausente no repositorio: $name" } }

# Pacote em diretorio temporario local, com finais de linha LF e manifesto SHA-256.
$package = Join-Path ([IO.Path]::GetTempPath()) ('union-provisioner-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $package | Out-Null
try {
  $manifest = New-Object System.Collections.Generic.List[string]
  foreach ($name in $files) {
    $text = [IO.File]::ReadAllText((Join-Path $source $name)) -replace "`r`n", "`n"
    $path = Join-Path $package $name
    [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding($false)))
    $hash = (Get-FileHash -Algorithm SHA256 -Path $path).Hash.ToLower()
    $manifest.Add("$hash  $name")
  }
  [IO.File]::WriteAllText((Join-Path $package 'MANIFEST.sha256'), (($manifest -join "`n") + "`n"), (New-Object Text.UTF8Encoding($false)))

  $sshOptions = @('-p', "$Port", '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=no')
  $scpOptions = @('-P', "$Port", '-o', 'StrictHostKeyChecking=accept-new')
  if ($KeyFile) { $sshOptions += @('-i', $KeyFile); $scpOptions += @('-i', $KeyFile) }
  $remote = "$User@$VpsHost"
  $remoteDir = '/root/union-provisioner-' + (Get-Date -Format 'yyyyMMddHHmmss')

  Write-Host "Conferindo conexao com $remote ..."
  & ssh @sshOptions $remote "mkdir -p -m 700 $remoteDir && echo ok" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel conectar por SSH.' }
  & scp @scpOptions -r "$package/." "${remote}:$remoteDir/" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao transferir os arquivos.' }

  if ($CheckOnly) {
    & ssh @sshOptions $remote "bash $remoteDir/install-provisioner.sh $remoteDir --check"
    if ($LASTEXITCODE -ne 0) { throw 'A verificacao encontrou problemas. Nada foi alterado.' }
    Write-Host 'Verificacao concluida. Nenhuma alteracao foi feita na VPS.'
  } elseif ($Rollback) {
    & ssh @sshOptions $remote "bash $remoteDir/install-provisioner.sh $remoteDir --rollback"
    if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel restaurar a versao anterior.' }
    Write-Host 'Versao anterior restaurada.'
  } else {
    # VPS ja cadastrada (reinstalacao/atualizacao): a identidade existente e mantida e nenhum token e necessario.
    & ssh @sshOptions $remote 'test -f /etc/union-pbx-agent/provisioner/vps.json'
    if ($LASTEXITCODE -eq 0) {
      & ssh @sshOptions $remote "bash $remoteDir/install-provisioner.sh $remoteDir"
      if ($LASTEXITCODE -ne 0) { throw 'A atualizacao falhou e foi desfeita.' }
      Write-Host 'Provisionador atualizado. A identidade da VPS e os agentes das empresas foram mantidos.'
    } else {
    $secure = Read-Host 'Cole o token de instalacao gerado no CRM (oculto)' -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    if ($token -notmatch '^uwpv1_[a-f0-9]{64}$') { throw 'Token invalido. Gere um novo no CRM.' }
    $token | & ssh @sshOptions $remote "bash $remoteDir/install-provisioner.sh $remoteDir"
    $code = $LASTEXITCODE
    $token = $null
    if ($code -ne 0) { throw 'A instalacao falhou e foi desfeita. Gere um novo token se o cadastro ja tiver sido consumido.' }
    Write-Host 'Provisionador instalado. Volte ao CRM: a VPS aparece como conectada e novas centrais podem ser ativadas por la.'
    }
  }
  & ssh @sshOptions $remote "rm -rf $remoteDir" | Out-Null
} finally {
  Remove-Item -Recurse -Force $package -ErrorAction SilentlyContinue
}
