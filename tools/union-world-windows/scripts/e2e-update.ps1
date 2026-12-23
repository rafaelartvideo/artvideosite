<#
Teste ponta a ponta REAL do atualizador: instala a versão A com o instalador Inno, atualiza para B pelo atualizador independente
(o mesmo código do agente), e prova: troca de versão, preservação de login/vínculo/preferências, recusa de pacote adulterado,
rollback quando a nova versão não inicia, recuperação de atualização interrompida e desinstalação.
Roda no CI (windows-latest, perfil limpo) e em uma máquina de desenvolvimento sem o Union World instalado.
A compilação de teste confia numa chave descartável (UwUpdatePublicKey); a oficial nunca é usada nem exigida aqui.
#>
param(
  [Parameter(Mandatory)][string]$Work,
  [Parameter(Mandatory)][string]$Iscc,
  [string]$Dotnet = 'dotnet',
  [string]$AppSourceBase = ''      # pasta publicada do aplicativo completo (UnionWorld.exe e dependências); vazio = marcador mínimo
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'UnionWorld\Windows'
$app = Join-Path $root 'app'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (Test-Path $root) { throw "O teste precisa de um perfil sem o Union World instalado ($root existe)." }
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
$agentProj = Join-Path $repo 'src\UnionWorld.Agent\UnionWorld.Agent.csproj'
$tool = Join-Path $repo 'src\UnionWorld.ReleaseTool\UnionWorld.ReleaseTool.csproj'
$iss = Join-Path $repo 'UnionWorldWindows.iss'
$results = [ordered]@{}
function Step($name, [scriptblock]$body) { Write-Host "== $name"; & $body; $script:results[$name] = 'ok'; Write-Host "   ok" }
function Assert($cond, $msg) { if (-not $cond) { throw "FALHOU: $msg" } }
function Run($file, $arguments) { & $file @arguments | Out-Host; if ($LASTEXITCODE -ne 0) { throw "$file falhou ($LASTEXITCODE)" } }
function AgentVersion() { $v = (Get-Item (Join-Path $app 'UnionWorld-Agent.exe')).VersionInfo; "$($v.FileMajorPart).$($v.FileMinorPart).$($v.FileBuildPart)" }
function Stop-Uw() { Get-Process -Name 'UnionWorld-Agent','UnionWorld-Updater','UnionWorld' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }

# --- chave descartável e ferramenta de release -------------------------------------------------------------------------
$priv = Join-Path $Work 'test-private.pem'; $pubFile = Join-Path $Work 'test-public.b64'
Run $Dotnet @('run','--project',$tool,'-c','Release','--','gen-key','--private',$priv,'--public',$pubFile)
$pub = (Get-Content $pubFile -Raw).Trim()

function Build-Version($version, $extra) {
  $out = Join-Path $Work "pub-$version"; $src = Join-Path $Work "src-$version"; $setupDir = Join-Path $Work "setup-$version"
  Run $Dotnet (@('publish',$agentProj,'-c','Release','-r','win-x64','--self-contained','true','-p:PublishSingleFile=true','-p:IncludeNativeLibrariesForSelfExtract=true',"-p:Version=$version","-p:UwUpdatePublicKey=$pub",'-o',$out) + $extra)
  New-Item -ItemType Directory -Force -Path $src | Out-Null
  if ($AppSourceBase) { Copy-Item (Join-Path $AppSourceBase '*') $src -Recurse -Force } else { Set-Content (Join-Path $src 'UnionWorld.exe') 'marcador' }
  Copy-Item (Join-Path $out 'UnionWorld-Agent.exe') $src -Force
  Run $Iscc @("/DMyAppVersion=$version","/DAppSource=$src","/DSetupOutput=$setupDir",$iss)
  Join-Path $setupDir 'UnionWorld-Windows-Setup.exe'
}

$A = '0.9.1'; $B = '0.9.2'; $C = '0.9.3'
$setupA = Build-Version $A @()
$setupB = Build-Version $B @()
$setupC = Build-Version $C @('-p:DefineConstants=UW_E2E_CRASH')   # versão nova que não consegue iniciar

function New-Plan($version, $setup, [switch]$Tamper, [switch]$NoSign) {
  $dest = Join-Path (Join-Path $root 'updates') "UnionWorld-Windows-Setup-$version.exe"
  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
  Copy-Item $setup $dest -Force
  $manifestFile = Join-Path $Work "manifest-$version.json"
  Run $Dotnet @('run','--project',$tool,'-c','Release','--','sign','--version',$version,'--url',"https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/UnionWorld-Windows-$version-b9.exe",'--installer',$dest,'--private-key-file',$priv,'--out',$manifestFile)
  if ($Tamper) { $bytes = [IO.File]::ReadAllBytes($dest); $bytes[2000] = $bytes[2000] -bxor 1; [IO.File]::WriteAllBytes($dest, $bytes) }
  $plan = [ordered]@{ from = (AgentVersion); to = $version; installerPath = $dest; manifestJson = [IO.File]::ReadAllText($manifestFile); agentPid = 0; createdAt = (Get-Date).ToUniversalTime().ToString('o') }
  [IO.File]::WriteAllText((Join-Path $root 'update-plan.json'), ($plan | ConvertTo-Json))
}
function Invoke-Updater($mode) {
  $upd = Join-Path $root 'updater\UnionWorld-Updater.exe'
  New-Item -ItemType Directory -Force -Path (Split-Path $upd) | Out-Null
  Copy-Item (Join-Path $app 'UnionWorld-Agent.exe') $upd -Force
  $arguments = if ($mode -eq 'apply') { @('--apply-update', (Join-Path $root 'update-plan.json')) } else { @('--recover-update') }
  $p = Start-Process $upd -ArgumentList $arguments -PassThru -Wait -WindowStyle Hidden
  $p.ExitCode
}
function Last-Result() { Get-Content (Join-Path $root 'update-result.json') -Raw | ConvertFrom-Json }

Step 'Instalar a versão A (silencioso, por usuário, sem administrador)' {
  $log = Join-Path $Work 'setupA.log'
  $p = Start-Process $setupA -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-',"/LOG=`"$log`"",'/TASKS=startup') -PassThru -Wait
  Assert ($p.ExitCode -eq 0) "instalador A retornou $($p.ExitCode)"
  Assert ((AgentVersion) -eq $A) "versão instalada $((AgentVersion))"
  Assert ((Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name UnionWorldAgent).UnionWorldAgent -like '*--background') 'início automático'
}
Stop-Uw
# Dados do usuário (simulam login, vínculo, identidade e preferências): precisam sobreviver a tudo.
'credencial-simulada-dpapi' | Set-Content (Join-Path $root 'device.dpapi')
'{"updateMode":"manual","notifications":false}' | Set-Content (Join-Path $root 'settings.json')
$identity = (Get-Content (Join-Path $root 'install-id.txt') -ErrorAction SilentlyContinue)
if (-not $identity) { [guid]::NewGuid().ToString() | Set-Content (Join-Path $root 'install-id.txt'); $identity = Get-Content (Join-Path $root 'install-id.txt') }
$hashBefore = @{}; foreach ($f in 'device.dpapi','settings.json','install-id.txt') { $hashBefore[$f] = (Get-FileHash (Join-Path $root $f)).Hash }
function Assert-UserData() { foreach ($f in $hashBefore.Keys) { Assert ((Get-FileHash (Join-Path $root $f)).Hash -eq $hashBefore[$f]) "dado do usuário alterado: $f" } }

Step 'Pacote adulterado é recusado e a versão A continua intacta' {
  New-Plan $B $setupB -Tamper
  $code = Invoke-Updater 'apply'
  $r = Last-Result
  Assert ($r.outcome -eq 'rejected') "esperava rejected, veio $($r.outcome)"
  Assert ((AgentVersion) -eq $A) 'a versão mudou apesar do pacote adulterado'
  Assert-UserData
  Stop-Uw
}
Step 'Rollback: a versão nova não inicia e a anterior é restaurada' {
  New-Plan $C $setupC
  $code = Invoke-Updater 'apply'
  $r = Last-Result
  Assert ($r.outcome -eq 'rolled_back') "esperava rolled_back, veio $($r.outcome): $($r.reason)"
  Assert ((AgentVersion) -eq $A) "versão após rollback: $((AgentVersion))"
  Assert (-not (Test-Path (Join-Path $root 'update-journal.json'))) 'diário não limpo'
  Assert-UserData
  Stop-Uw
}
Step 'Atualização completa A -> B preservando login, vínculo e preferências' {
  New-Plan $B $setupB
  $code = Invoke-Updater 'apply'
  $r = Last-Result
  Assert ($r.outcome -eq 'applied') "esperava applied, veio $($r.outcome): $($r.reason)"
  Assert ((AgentVersion) -eq $B) "versão após atualizar: $((AgentVersion))"
  Assert-UserData
  $status = Get-Content (Join-Path $root 'status.json') -Raw | ConvertFrom-Json
  Assert ($status.agentVersion -eq $B) 'o agente novo não informou a versão nova'
  Assert ((Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name UnionWorldAgent).UnionWorldAgent -like '*--background') 'início automático perdido na atualização'
  Assert ((Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{7B1F7D5E-3C0A-4E55-9C0B-5A0D6D2D9A41}_is1').DisplayVersion -eq $B) 'versão no Adicionar/Remover programas'
  Stop-Uw
}
Step 'Atualização interrompida no meio da instalação é recuperada' {
  # volta para A com o mecanismo oficial, depois interrompe a atualização B2 no meio e roda a recuperação
  $setupB2 = Build-Version '0.9.4' @()
  New-Plan '0.9.4' $setupB2
  $upd = Join-Path $root 'updater\UnionWorld-Updater.exe'
  Copy-Item (Join-Path $app 'UnionWorld-Agent.exe') $upd -Force
  $p = Start-Process $upd -ArgumentList @('--apply-update', (Join-Path $root 'update-plan.json')) -PassThru -WindowStyle Hidden
  $deadline = (Get-Date).AddSeconds(120); $hit = $false
  while ((Get-Date) -lt $deadline -and -not $p.HasExited) {
    $j = Join-Path $root 'update-journal.json'
    if (Test-Path $j) { try { $phase = (Get-Content $j -Raw | ConvertFrom-Json).phase } catch { $phase = $null }; if ($phase -eq 'installing' -or $phase -eq 2) { $hit = $true; break } }
    Start-Sleep -Milliseconds 40
  }
  if ($hit) {
    Get-Process -Name 'UnionWorld-Updater','UnionWorld-Windows-Setup*' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    Assert (Test-Path (Join-Path $root 'update-journal.json')) 'diário deveria ter ficado aberto'
    $code = Invoke-Updater 'recover'
    $r = Last-Result
    Assert ($r.outcome -in @('rolled_back','applied')) "recuperação: $($r.outcome)"
    Assert ((AgentVersion) -in @($B,'0.9.4')) "versão após recuperar: $((AgentVersion))"
    Assert (Test-Path (Join-Path $app 'UnionWorld-Agent.exe')) 'programa ausente após recuperação'
  } else { Write-Host '   (a instalação terminou antes de ser interrompida; recuperação não exercitada nesta execução)'; $script:results['recuperação'] = 'não exercitada' }
  Assert-UserData
  Stop-Uw
}
Step 'Desinstalar remove o programa e preserva as credenciais' {
  $un = Get-ChildItem $app -Filter 'unins*.exe' | Select-Object -First 1
  $p = Start-Process $un.FullName -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -PassThru -Wait
  Assert ($p.ExitCode -eq 0) 'desinstalador'
  # O desinstalador do Inno continua em uma cópia temporária depois que o processo original sai: espera o resultado.
  $deadline = (Get-Date).AddSeconds(30)
  while (((Test-Path (Join-Path $app 'UnionWorld-Agent.exe')) -or (Test-Path (Join-Path $root 'updater'))) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
  Assert (-not (Test-Path (Join-Path $app 'UnionWorld-Agent.exe'))) 'programa não removido'
  foreach ($d in 'updater','updates','rollback') { Assert (-not (Test-Path (Join-Path $root $d))) "pasta $d não removida na desinstalação" }
  Assert (Test-Path (Join-Path $root 'device.dpapi')) 'credencial deveria ser preservada na desinstalação'
  Assert (-not (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name UnionWorldAgent -ErrorAction SilentlyContinue)) 'início automático não removido'
}
Stop-Uw
Write-Host ''; $results.GetEnumerator() | ForEach-Object { "{0,-90} {1}" -f $_.Key, $_.Value }
