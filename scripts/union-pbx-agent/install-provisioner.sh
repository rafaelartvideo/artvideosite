#!/usr/bin/env bash
# Publicacao UNICA do codigo do PABX na VPS compartilhada: a versao oficial de release.json, para todas as empresas.
# Idempotente: pode ser repetido. Nao altera extensions, pjsip, filas, chaves nem as credenciais e os arquivos das
# empresas, e nao reinicia o Asterisk. O conjunto de modulos e verificado em todos os perfis e trocado numa janela
# sem chamadas, com backup e rollback; sem novo token.
#
# Uso (como root, normalmente chamado por install-provisioner.ps1):
#   printf '%s' "$TOKEN" | bash install-provisioner.sh <diretorio-com-os-arquivos> [--check|--rollback]
set -euo pipefail
umask 077

stage="${1:-}"
mode="${2:-install}"
target=/opt/union-pbx-agent
unit=/etc/systemd/system/union-pbx-provisioner.service
observer=union-pbx-universal-observer.service
dropin_name=91-union-audio.conf
dropin_dirs=(/etc/systemd/system/union-pbx-agent.service.d /etc/systemd/system/union-pbx-agent@.service.d)
sounds=/var/lib/asterisk/sounds/union
moh_main=/etc/asterisk/musiconhold.conf
moh_dir=/etc/asterisk/musiconhold.d
moh_include='#include "musiconhold.d/uw-union.conf"'
backup="/root/union-provisioner-install-$(date +%Y%m%d-%H%M%S)"
installed=()
busy_exit=75
progress() { printf 'UNION-STATE:%s\n' "$1"; }
say() { printf '[provisionador] %s\n' "$*"; }
die() { printf '[provisionador] ERRO: %s\n' "$*" >&2; exit 1; }
# Chamada em andamento nao e falha da versao: o atualizador reconhece o codigo e tenta na proxima janela.
busy() { printf '[provisionador] ERRO: %s\n' "$*" >&2; exit "$busy_exit"; }

[[ $EUID -eq 0 ]] || die "execute como root"
[[ -n "$stage" && -d "$stage" ]] || die "informe o diretorio com os arquivos"
for tool in python3 openssl systemctl asterisk sha256sum flock; do command -v "$tool" >/dev/null || die "ferramenta ausente: $tool"; done
[[ -f "$target/agent.py" ]] || die "agente existente nao encontrado em $target (instalacao base ausente)"

exec 9>/var/lib/union-pbx-agent/agent-upgrade.lock
flock -n 9 || die "outra atualizacao PABX esta em andamento"

agent_state() {
  systemctl list-units --all --plain --no-legend --type=service 'union-pbx-agent*' 2>/dev/null | awk '{print $1, $3}' | sort
}
asterisk -rx 'core show version' >/dev/null || die "Asterisk nao responde; nada foi alterado"
before="$(agent_state)"
say "Agentes por empresa antes: $(printf '%s' "$before" | grep -c . || true) servico(s)"

if [[ -f "$stage/MANIFEST.sha256" ]]; then
  (cd "$stage" && sha256sum --check --quiet MANIFEST.sha256) || die "arquivos corrompidos na transferencia"
fi
[[ -f "$stage/release.json" && -f "$stage/release.py" && -f "$stage/verify-agent-upgrade.py" ]] || die "pacote incompleto"
python3 -I -B "$stage/release.py" check "$stage" >/dev/null || die "pacote divergente do release.json"
release_field() { python3 -I -B -c 'import json,sys; v=json.load(open(sys.argv[1]))[sys.argv[2]]; print("\n".join(sorted(v)) if isinstance(v, dict) else v)' "$stage/release.json" "$1"; }
version="$(release_field version)"
mapfile -t modules < <(release_field files)
[[ ${#modules[@]} -gt 0 ]] || die "release.json sem modulos"
for name in "${modules[@]}"; do [[ "$name" =~ ^[a-z0-9_]+\.py$ ]] || die "nome de modulo invalido no release.json"; done

# Todo o conjunto precisa compilar e ter as dependencias de partida presentes (no pacote, na VPS ou no Python).
python3 -I -B - "$stage" "$target" <<'PY' || die "o pacote nao compila ou depende de modulos ausentes nesta VPS"
import ast, importlib.util, json, sys
stage, folder = sys.argv[1:3]
sys.path[:0] = [stage, folder]
missing = set()
for name in json.load(open(stage + "/release.json"))["files"]:
    source = open(stage + "/" + name, encoding="utf-8").read()
    compile(source, name, "exec")
    for node in ast.parse(source).body:
        if isinstance(node, ast.Import):
            wanted = [item.name for item in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            wanted = [node.module]
        else:
            continue
        missing |= {item.split(".")[0] for item in wanted if importlib.util.find_spec(item.split(".")[0]) is None}
if missing:
    print("[provisionador] modulos ausentes: " + ", ".join(sorted(missing)), file=sys.stderr)
    sys.exit(1)
PY

changed=()
for name in "${modules[@]}"; do cmp -s "$stage/$name" "$target/$name" || changed+=("$name"); done
# Os agentes precisam gravar os audios do catalogo apesar do ProtectSystem=strict.
printf '[Service]\nReadWritePaths=-%s -%s\n' "$sounds" "$moh_dir" > "$stage/$dropin_name"
runtime_changed=no
for name in "${changed[@]:-}"; do [[ -z "$name" || "$name" == provisioner.py ]] || runtime_changed=yes; done
for folder in "${dropin_dirs[@]}"; do cmp -s "$stage/$dropin_name" "$folder/$dropin_name" || runtime_changed=yes; done

# Uma versao compartilhada so pode substituir a atual se todos os perfis permanecerem compativeis. Arquivos gerados
# em formato antigo sao migrados automaticamente; qualquer outra diferenca bloqueia e e mostrada por inteiro.
verify_profiles() { # candidato [opcoes]
  local candidate="$1"
  shift
  python3 -B "$stage/verify-agent-upgrade.py" "$candidate" "$target" "$@"
}
pending_migrations() { [[ -f "$stage/plan" && "$(cat "$stage/plan")" != 0 ]]; }
reload_migrated() { # diretorio de backup
  [[ ! -f "$1/MIGRATED" ]] || python3 -B "$stage/verify-agent-upgrade.py" "$target/agent.py" "$target" --reload-migrated "$1" || true
}
idle() {
  python3 -B "$stage/verify-agent-upgrade.py" "$target/agent.py" "$target" --idle
}
compatible=yes
if [[ "$mode" != "--rollback" ]]; then
  verify_profiles "$stage/agent.py" --plan "$stage/plan" || compatible=no
  if pending_migrations; then runtime_changed=yes; fi
  # Na verificacao tudo e conferido e mostrado antes de encerrar; na instalacao o bloqueio e imediato.
  [[ "$compatible" == yes || "$mode" == "--check" ]] || die "ha diferencas sem migracao conhecida (veja BLOQUEIO acima); nenhum arquivo alterado"
fi

# Autoverificacao com o systemd REAL desta VPS: um processo transitorio recebe as mesmas restricoes de sistema de
# arquivos da unit e confirma que a area de backups/estado e gravavel (e que /root nao e). Nao altera nada.
sandbox_probe() {
  command -v systemd-run >/dev/null || { say "aviso: systemd-run ausente; autoverificacao da sandbox ignorada"; return 0; }
  local props=() line key
  while IFS= read -r line; do
    key="${line%%=*}"
    case "$key" in
      NoNewPrivileges|PrivateTmp|ProtectHome|ProtectSystem|ProtectKernelTunables|ProtectKernelModules|ProtectControlGroups|ReadWritePaths|UMask)
        props+=(-p "$line") ;;
    esac
  done < "$1"
  [[ ${#props[@]} -gt 0 ]] || die "a unit do pacote nao tem restricoes de sandbox"
  systemd-run --quiet --wait --collect --pipe "${props[@]}" python3 -I -c '
import errno, os, sys
probe = "/var/lib/union-pbx-agent/.sandbox-" + str(os.getpid())
try:
    os.close(os.open(probe, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
    os.unlink(probe)
    print("[provisionador] sandbox: /var/lib/union-pbx-agent gravavel (backups e estado)")
except OSError as error:
    print("[provisionador] sandbox: /var/lib/union-pbx-agent NAO gravavel: " + str(error), file=sys.stderr)
    sys.exit(1)
try:
    open("/root/.sandbox-teste", "w").close()
    os.unlink("/root/.sandbox-teste")
    print("[provisionador] sandbox: /root gravavel (aviso: a unit nao restringe o diretorio pessoal)")
except OSError as error:
    print("[provisionador] sandbox: /root somente leitura, como esperado (" + errno.errorcode.get(error.errno, "erro") + ")")
' || die "a sandbox da unit nao permite gravar em /var/lib/union-pbx-agent (nada foi alterado)"
}

if [[ "$mode" == "--check" ]]; then
  say "Instalado agora: $(python3 -I -B "$stage/release.py" check "$target" || true)"
  if [[ ${#changed[@]} -eq 0 ]]; then
    say "Codigo: os ${#modules[@]} modulos ja estao na versao $version."
  else
    say "Codigo: ${#changed[@]} de ${#modules[@]} modulos serao atualizados para a versao $version:"
    printf '  - %s\n' "${changed[@]}"
  fi
  [[ "$runtime_changed" != yes ]] || say "Os agentes ativos serao reiniciados juntos, somente numa janela sem chamadas. O Asterisk nao e reiniciado."
  grep -qxF "$moh_include" "$moh_main" 2>/dev/null || say "Musica de espera do catalogo: sera adicionado um include em $moh_main."
  sandbox_probe "$stage/union-pbx-provisioner.service"
  [[ "$compatible" == yes ]] || die "ha diferencas sem migracao conhecida (veja BLOQUEIO acima); nenhuma alteracao feita"
  say "Verificacao concluida; nenhuma alteracao feita."
  [[ -f /etc/union-pbx-agent/provisioner/vps.json ]] && say "VPS ja cadastrada no CRM." || say "VPS ainda nao cadastrada."
  systemctl is-active union-pbx-provisioner 2>/dev/null || true
  exit 0
fi

provisioner_was_active=no
provisioner_was_enabled=no
observer_was_active=no
systemctl is-active --quiet union-pbx-provisioner 2>/dev/null && provisioner_was_active=yes
systemctl is-enabled --quiet union-pbx-provisioner 2>/dev/null && provisioner_was_enabled=yes
systemctl is-active --quiet "$observer" 2>/dev/null && observer_was_active=yes
mapfile -t active_agents < <(printf '%s\n' "$before" | awk '$2=="active" {print $1}')
coordinated=no

stop_writers() {
  [[ "$provisioner_was_active" != yes ]] || systemctl stop union-pbx-provisioner
  [[ "$observer_was_active" != yes ]] || systemctl stop "$observer"
  if [[ ${#active_agents[@]} -gt 0 ]]; then systemctl stop "${active_agents[@]}"; fi
}
start_writers() {
  if [[ ${#active_agents[@]} -gt 0 ]]; then systemctl start "${active_agents[@]}"; fi
  [[ "$observer_was_active" != yes ]] || systemctl start "$observer"
}
restore_from() { # diretorio de backup com o registro INSTALLED
  local folder="$1" kind path
  [[ -f "$folder/INSTALLED" ]] || return 0
  while IFS=$'\t' read -r kind path; do
    [[ -n "$path" ]] || continue
    # A lista de chaves nao volta atras: uma revogacao nao e desfeita por reversao.
    [[ "$path" != */union-pbx-agent/release-keys.json ]] || continue
    if [[ "$kind" == R ]]; then cp -a "$folder/files$path" "$path"; else rm -f "$path"; fi
  done < "$folder/INSTALLED"
}

if [[ "$mode" == "--rollback" ]]; then
  # A versao anterior nao conhece a musica do catalogo: desfazer com ela em uso bloquearia o perfil.
  if grep -qs 'uwmoh-' /var/lib/union-pbx-agent/queue-music.json /var/lib/union-pbx-agent/tenants/*/queue-music.json; then
    die "ha filas usando musica do catalogo; volte para a musica padrao no CRM antes de desfazer"
  fi
  last="" own=""
  for folder in /root/union-provisioner-install-*; do
    [[ -d "$folder" && ! -e "$folder/ROLLED_BACK" ]] || continue
    [[ ! -s "$folder/INSTALLED" ]] || last="$folder"
    if [[ -f "$folder/STAGE" && "$(cat "$folder/STAGE")" == "$stage" ]]; then own="$folder"; fi
  done
  # Pedida pelo atualizador: so o que a instalacao DESTE pacote gravou. Uma instalacao interrompida antes de
  # gravar arquivos nao pode desfazer a versao anterior; apenas religa o que ela parou.
  if [[ -n "${UNION_SCOPED_ROLLBACK:-}" ]]; then
    if [[ -z "$own" || ! -s "$own/INSTALLED" ]]; then
      if [[ -n "$own" && -s "$own/ACTIVE" ]]; then mapfile -t stopped < "$own/ACTIVE"; systemctl start "${stopped[@]}"; fi
      [[ -z "$own" ]] || : > "$own/ROLLED_BACK"
      say "Nada para restaurar desta publicacao."
      exit 0
    fi
    [[ "$last" == "$own" ]] || die "houve uma publicacao posterior; reverta manualmente por install-provisioner.ps1 -Rollback"
  fi
  [[ -n "$last" ]] || die "nenhuma publicacao anterior para desfazer"
  idle || busy "aguarde o fim das chamadas; nenhum arquivo alterado"
  # Qualquer erro daqui em diante precisa religar o que for parado.
  resume_services() {
    start_writers || true
    [[ "$provisioner_was_active" != yes ]] || systemctl start union-pbx-provisioner || true
  }
  trap resume_services EXIT
  stop_writers
  restore_from "$last"
  reload_migrated "$last"
  systemctl daemon-reload
  : > "$last/ROLLED_BACK"
  start_writers
  [[ "$provisioner_was_active" != yes ]] || systemctl start union-pbx-provisioner
  # Servicos que a propria publicacao tinha parado quando foi interrompida.
  if [[ -n "${UNION_SCOPED_ROLLBACK:-}" && -s "$last/ACTIVE" ]]; then mapfile -t stopped < "$last/ACTIVE"; systemctl start "${stopped[@]}"; fi
  trap - EXIT
  verify_profiles "$target/agent.py" || die "arquivos restaurados, mas a verificacao dos perfis falhou; confira journalctl"
  say "Versao anterior restaurada a partir de $last."
  exit 0
fi

rollback() {
  local status=$?
  if [[ $status -ne 0 ]]; then
    if [[ "$coordinated" == no && ${#installed[@]} -eq 0 ]]; then return "$status"; fi
    say "Falha: desfazendo somente o que esta execucao instalou"
    systemctl stop union-pbx-provisioner >/dev/null 2>&1 || true
    [[ "$coordinated" != yes ]] || stop_writers || true
    restore_from "$backup" || true
    reload_migrated "$backup" || true
    [[ ! -d "$backup" ]] || : > "$backup/ROLLED_BACK"
    systemctl daemon-reload || true
    if [[ "$provisioner_was_enabled" == yes ]]; then systemctl enable union-pbx-provisioner || true; else systemctl disable union-pbx-provisioner || true; fi
    if [[ "$provisioner_was_active" == yes ]]; then systemctl start union-pbx-provisioner || true; fi
    [[ "$coordinated" != yes ]] || start_writers || true
  fi
}
trap rollback EXIT

progress backing_up
mkdir -p "$backup"
# Origem e servicos ativos antes de qualquer parada: a recuperacao de uma interrupcao depende disso.
printf '%s\n' "$stage" > "$backup/STAGE"
{
  [[ ${#active_agents[@]} -eq 0 ]] || printf '%s\n' "${active_agents[@]}"
  [[ "$observer_was_active" != yes ]] || printf '%s\n' "$observer"
  [[ "$provisioner_was_active" != yes ]] || printf '%s\n' union-pbx-provisioner
} > "$backup/ACTIVE"
install_file() { # origem destino modo [substituir] [grupo] [dono]
  local src="$1" dst="$2" mode_bits="$3" replace="${4:-yes}" group="${5:-root}" owner="${6:-root}" kind=C
  [[ -f "$src" ]] || die "arquivo ausente no pacote: $(basename "$src")"
  if [[ -f "$dst" ]]; then
    if cmp -s "$src" "$dst"; then return 0; fi
    [[ "$replace" == yes ]] || { say "mantido (ja existe, nao substituido): $dst"; return 0; }
    mkdir -p "$backup/files$(dirname "$dst")"
    cp -a "$dst" "$backup/files$dst"
    kind=R
  fi
  local temp
  temp="$(mktemp "$(dirname "$dst")/.union-update.XXXXXX")"
  if ! install -o "$owner" -g "$group" -m "$mode_bits" "$src" "$temp"; then rm -f "$temp"; die "falha ao preparar $dst"; fi
  printf '%s\t%s\n' "$kind" "$dst" >> "$backup/INSTALLED"
  installed+=("$dst")
  if ! mv -f "$temp" "$dst"; then rm -f "$temp"; die "falha ao publicar $dst"; fi
  say "instalado: $dst"
}

# Include unico da musica de espera do catalogo; nao recarrega nada (o agente recarrega ao aplicar uma musica).
prepare_music() {
  [[ -f "$moh_main" ]] || { say "aviso: $moh_main ausente; musica de espera do catalogo indisponivel"; return 0; }
  [[ -d "$moh_dir" ]] || install -d -m 0750 -g asterisk "$moh_dir"
  printf '; Union PABX: musicas de espera do catalogo (arquivo gerado pelo agente)\n' > "$stage/uw-union.conf"
  [[ -f "$moh_dir/uw-union.conf" ]] || install_file "$stage/uw-union.conf" "$moh_dir/uw-union.conf" 0640 no asterisk
  if ! grep -qxF "$moh_include" "$moh_main"; then
    cp "$moh_main" "$stage/musiconhold.conf"
    [[ -z "$(tail -c1 "$stage/musiconhold.conf")" ]] || printf '\n' >> "$stage/musiconhold.conf"
    printf '%s\n' "$moh_include" >> "$stage/musiconhold.conf"
    install_file "$stage/musiconhold.conf" "$moh_main" "$(stat -c %a "$moh_main")" yes "$(stat -c %G "$moh_main")" "$(stat -c %U "$moh_main")"
  fi
}

if [[ "$runtime_changed" == yes ]]; then
  idle || busy "aguarde o fim das chamadas; nenhum arquivo alterado"
  if printf '%s\n' "$before" | grep -Eq ' (activating|deactivating|reloading)$'; then die "aguarde os servicos estabilizarem"; fi
  coordinated=yes
  # Pause the writers before rechecking the candidate. Only services originally active are restarted.
  stop_writers
  verify_profiles "$stage/agent.py" --plan "$stage/plan" || die "perfil mudou durante a atualizacao"
  idle || busy "chamadas em andamento"
  if pending_migrations; then
    progress migrating
    say "Migrando arquivos gerados em formato antigo (backup em $backup)"
    verify_profiles "$stage/agent.py" --migrate "$backup" || die "a migracao falhou e sera desfeita"
    idle || busy "chamadas em andamento"
  fi
fi
progress installing

[[ -d "$sounds" ]] || install -d -m 0750 -g asterisk "$sounds"
prepare_music
for folder in "${dropin_dirs[@]}"; do
  [[ -d "$folder" ]] || install -d -m 0755 "$folder"
  install_file "$stage/$dropin_name" "$folder/$dropin_name" 0644
done
# Todos os modulos da versao oficial: nenhuma parte do codigo fica em versao diferente.
for name in "${modules[@]}"; do install_file "$stage/$name" "$target/$name" 0755; done
install_file "$stage/release.json" "$target/release.json" 0644
install_file "$stage/union-pbx-provisioner.service" "$unit" 0644
[[ -f /etc/systemd/system/union-pbx-agent@.service ]] || install_file "$stage/union-pbx-agent@.service" /etc/systemd/system/union-pbx-agent@.service 0644 no
install_file "$stage/union-pbx-updater.service" /etc/systemd/system/union-pbx-updater.service 0644
# Chaves publicas que autorizam as proximas versoes (rotacao e revogacao chegam so dentro de pacote assinado).
[[ ! -f "$stage/release-keys.json" ]] || install_file "$stage/release-keys.json" /etc/union-pbx-agent/release-keys.json 0644
install -d -m 0700 /var/lib/union-pbx-agent/updates /var/lib/union-pbx-updater
# O agente grava seus backups em /var/lib/union-pbx-agent/backups (nao em /root, que a unit do provisionador nao grava).
install -d -m 0700 /etc/union-pbx-agent/provisioner /var/lib/union-pbx-agent/provisioner /var/lib/union-pbx-agent/backups
chmod 0700 /var/lib/union-pbx-agent/backups
python3 -I -B "$target/release.py" check "$target" >/dev/null || die "a versao instalada diverge do release.json"
systemctl daemon-reload
sandbox_probe "$unit"

if [[ ! -f /etc/union-pbx-agent/provisioner/vps.json ]]; then
  token="$(head -c 200 | tr -d '[:space:]')"
  [[ "$token" =~ ^uwpv1_[a-f0-9]{64}$ ]] || die "token de instalacao ausente ou invalido (gere um novo no CRM)"
  printf '%s\n' "$token" | python3 -B "$target/provisioner.py" enroll --token-stdin
  unset token
else
  say "VPS ja cadastrada; mantendo a identidade existente"
fi

progress validating
if [[ "$coordinated" == yes ]]; then
  verify_profiles "$target/agent.py" --strict || die "validacao pos-instalacao falhou"
  start_writers
  verify_profiles "$target/agent.py" --strict || die "validacao apos reinicio falhou"
fi
systemctl enable --now union-pbx-provisioner
systemctl enable union-pbx-updater >/dev/null 2>&1 || true
# `enable --now` nao recarrega um servico que ja estava ativo: reinicia so o provisionador quando ele ou a unit mudaram.
# Um job em andamento e retomado pelo lease/idempotencia; nenhum agente por empresa e tocado.
for path in "${installed[@]:-}"; do
  case "$path" in
    "$target/provisioner.py"|"$unit") [[ "$provisioner_was_active" == yes && "$coordinated" != yes ]] && { systemctl restart union-pbx-provisioner; say "provisionador reiniciado com a versao nova"; break; } ;;
  esac
done
for _ in $(seq 1 30); do systemctl is-active --quiet union-pbx-provisioner && break; sleep 1; done
systemctl is-active --quiet union-pbx-provisioner || die "o provisionador nao iniciou (veja: journalctl -u union-pbx-provisioner -n 30)"

after="$(agent_state)"
if [[ "$before" != "$after" ]]; then
  say "Antes:"; printf '%s\n' "$before"; say "Depois:"; printf '%s\n' "$after"
  die "o estado dos agentes por empresa mudou durante a instalacao"
fi
[[ "$observer_was_active" != yes ]] || systemctl is-active --quiet "$observer" || die "o observador universal nao voltou a rodar"
asterisk -rx 'core show version' >/dev/null || die "Asterisk deixou de responder"
trap - EXIT
say "Concluido: versao $version instalada. Backups em $backup. Identidades e configuracoes por empresa preservadas."
python3 -B "$target/provisioner.py" status
