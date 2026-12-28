#!/usr/bin/env bash
# Instalacao UNICA do provisionador central Union PABX na VPS compartilhada.
# Idempotente: pode ser repetido. Nao altera Asterisk, extensions, pjsip, filas, chaves nem
# as credenciais e os arquivos das empresas. Atualizacoes do agent.py sao verificadas em todos os perfis
# e coordenadas em uma janela sem chamadas, com backup e rollback; sem novo token.
#
# Uso (como root, normalmente chamado por install-provisioner.ps1):
#   printf '%s' "$TOKEN" | bash install-provisioner.sh <diretorio-com-os-arquivos> [--check]
set -euo pipefail
umask 077

stage="${1:-}"
mode="${2:-install}"
target=/opt/union-pbx-agent
unit=/etc/systemd/system/union-pbx-provisioner.service
backup="/root/union-provisioner-install-$(date +%Y%m%d-%H%M%S)"
installed=()
say() { printf '[provisionador] %s\n' "$*"; }
die() { printf '[provisionador] ERRO: %s\n' "$*" >&2; exit 1; }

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
say "Agentes por empresa antes: $(printf '%s' "$before" | wc -l) servico(s)"

if [[ -f "$stage/MANIFEST.sha256" ]]; then
  (cd "$stage" && sha256sum --check --quiet MANIFEST.sha256) || die "arquivos corrompidos na transferencia"
fi

# O agent.py novo so substitui o da VPS se compilar e se os modulos que ele carrega na partida existirem aqui.
# Modulos carregados sob demanda (dentro de funcoes) ausentes viram aviso: sao recursos nao instalados nesta VPS.
check_agent() {
  [[ -f "$stage/agent.py" ]] || return 0
  python3 -m py_compile "$stage/agent.py" || die "agent.py do pacote nao compila"
  python3 -I - "$stage/agent.py" "$target" <<'PY' || die "agent.py do pacote depende de modulos ausentes nesta VPS"
import ast, importlib.util, sys
source, folder = sys.argv[1:3]
sys.path.insert(0, folder)
tree = ast.parse(open(source, encoding="utf-8").read())
startup, lazy = set(), set()
def modules(node):
    if isinstance(node, ast.Import):
        return {item.name.split(".")[0] for item in node.names}
    if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
        return {node.module.split(".")[0]}
    return set()
for node in tree.body:
    startup |= modules(node)
for node in ast.walk(tree):
    lazy |= modules(node)
def absent(names):
    return sorted(name for name in names if importlib.util.find_spec(name) is None)
for name in absent(lazy - startup):
    print("[provisionador] aviso: modulo opcional ausente nesta VPS: " + name)
missing = absent(startup)
if missing:
    print("[provisionador] modulos ausentes: " + ", ".join(missing), file=sys.stderr)
    sys.exit(1)
PY
}
check_agent

# Uma versao compartilhada so pode substituir a atual se todos os perfis permanecerem compativeis.
agent_changed=no
[[ ! -f "$stage/agent.py" ]] || cmp -s "$stage/agent.py" "$target/agent.py" || agent_changed=yes
verify_profiles() {
  python3 -B "$stage/verify-agent-upgrade.py" "$1" "$target"
}
if [[ "$agent_changed" == yes ]]; then
  [[ -f "$stage/verify-agent-upgrade.py" ]] || die "verificador de atualizacao ausente"
  verify_profiles "$stage/agent.py" || die "versao incompativel com algum perfil; nenhum arquivo alterado. Providencie a migracao explicita da versao."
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
  if [[ -f "$stage/agent.py" ]]; then
    cmp -s "$stage/agent.py" "$target/agent.py" && say "agent.py: ja atualizado." || say "agent.py: sera atualizado em todos os agentes ativos numa janela sem chamadas."
  fi
  sandbox_probe "$stage/union-pbx-provisioner.service"
  say "Verificacao concluida; nenhuma alteracao feita."
  [[ -f /etc/union-pbx-agent/provisioner/vps.json ]] && say "VPS ja cadastrada no CRM." || say "VPS ainda nao cadastrada."
  systemctl is-active union-pbx-provisioner 2>/dev/null || true
  exit 0
fi

provisioner_was_active=no
provisioner_was_enabled=no
systemctl is-active --quiet union-pbx-provisioner 2>/dev/null && provisioner_was_active=yes
systemctl is-enabled --quiet union-pbx-provisioner 2>/dev/null && provisioner_was_enabled=yes
mapfile -t active_agents < <(printf '%s\n' "$before" | awk '$2=="active" {print $1}')
coordinated=no

rollback() {
  local status=$?
  if [[ $status -ne 0 ]]; then
    if [[ "$coordinated" == no && ${#installed[@]} -eq 0 ]]; then return "$status"; fi
    say "Falha: desfazendo somente o que esta execucao instalou"
    systemctl stop union-pbx-provisioner >/dev/null 2>&1 || true
    if [[ "$coordinated" == yes && ${#active_agents[@]} -gt 0 ]]; then
      systemctl stop "${active_agents[@]}" || true
    fi
    for path in "${installed[@]:-}"; do
      [[ -n "$path" ]] || continue
      if [[ -f "$backup/$(basename "$path")" ]]; then cp -a "$backup/$(basename "$path")" "$path"; else rm -f "$path"; fi
    done
    systemctl daemon-reload || true
    if [[ "$provisioner_was_enabled" == yes ]]; then systemctl enable union-pbx-provisioner || true; else systemctl disable union-pbx-provisioner || true; fi
    if [[ "$provisioner_was_active" == yes ]]; then systemctl start union-pbx-provisioner || true; fi
    if [[ "$coordinated" == yes && ${#active_agents[@]} -gt 0 ]]; then systemctl start "${active_agents[@]}" || true; fi
  fi
}
trap rollback EXIT

mkdir -p "$backup"
install_file() { # origem destino modo [substituir]
  local src="$1" dst="$2" mode_bits="$3" replace="${4:-yes}"
  [[ -f "$src" ]] || die "arquivo ausente no pacote: $(basename "$src")"
  if [[ -f "$dst" ]]; then
    if cmp -s "$src" "$dst"; then return 0; fi
    [[ "$replace" == yes ]] || { say "mantido (ja existe, nao substituido): $dst"; return 0; }
    cp -a "$dst" "$backup/$(basename "$dst")"
  fi
  local temp
  temp="$(mktemp "$(dirname "$dst")/.union-update.XXXXXX")"
  if ! install -m "$mode_bits" "$src" "$temp"; then rm -f "$temp"; die "falha ao preparar $dst"; fi
  installed+=("$dst")
  if ! mv -f "$temp" "$dst"; then rm -f "$temp"; die "falha ao publicar $dst"; fi
  say "instalado: $dst"
}

if [[ "$agent_changed" == yes ]]; then
  python3 -B "$stage/verify-agent-upgrade.py" "$target/agent.py" "$target" --idle || die "aguarde o fim das chamadas; nenhum arquivo alterado"
  if printf '%s\n' "$before" | grep -Eq ' (activating|deactivating|reloading)$'; then die "aguarde os servicos estabilizarem"; fi
  coordinated=yes
  # Pause the writers before rechecking the candidate. Only services originally active are restarted.
  [[ "$provisioner_was_active" != yes ]] || systemctl stop union-pbx-provisioner
  if [[ ${#active_agents[@]} -gt 0 ]]; then systemctl stop "${active_agents[@]}"; fi
  verify_profiles "$stage/agent.py" || die "perfil mudou durante a atualizacao"
  python3 -B "$stage/verify-agent-upgrade.py" "$target/agent.py" "$target" --idle || die "chamadas em andamento"
fi
install_file "$stage/provisioner.py" "$target/provisioner.py" 0755
# O agent.py grava seus backups em /var/lib/union-pbx-agent/backups (nao em /root, que a unit do provisionador
# nao grava). Em atualizacoes os agentes ativos foram pausados e serao reiniciados juntos.
[[ -f "$stage/agent.py" ]] && install_file "$stage/agent.py" "$target/agent.py" 0755
# Dependencias do agente: usa as ja instaladas; so cria se faltarem.
install_file "$stage/process_lock.py" "$target/process_lock.py" 0644 no
install_file "$stage/tenant_profile.py" "$target/tenant_profile.py" 0644 no
install_file "$stage/union-pbx-provisioner.service" "$unit" 0644
[[ -f /etc/systemd/system/union-pbx-agent@.service ]] || install_file "$stage/union-pbx-agent@.service" /etc/systemd/system/union-pbx-agent@.service 0644 no
python3 -m py_compile "$target/provisioner.py" || die "provisioner.py nao compila"
install -d -m 0700 /etc/union-pbx-agent/provisioner /var/lib/union-pbx-agent/provisioner /var/lib/union-pbx-agent/backups
chmod 0700 /var/lib/union-pbx-agent/backups
python3 -m py_compile "$target/agent.py" || die "agent.py nao compila"
systemctl daemon-reload
sandbox_probe "$unit"

if [[ ! -f /etc/union-pbx-agent/provisioner/vps.json ]]; then
  token="$(head -c 200 | tr -d '[:space:]')"
  [[ "$token" =~ ^uwpv1_[a-f0-9]{64}$ ]] || die "token de instalacao ausente ou invalido (gere um novo no CRM)"
  printf '%s\n' "$token" | python3 "$target/provisioner.py" enroll --token-stdin
  unset token
else
  say "VPS ja cadastrada; mantendo a identidade existente"
fi

if [[ "$agent_changed" == yes ]]; then
  verify_profiles "$target/agent.py" || die "validacao pos-instalacao falhou"
  if [[ ${#active_agents[@]} -gt 0 ]]; then systemctl start "${active_agents[@]}"; fi
  verify_profiles "$target/agent.py" || die "validacao apos reinicio falhou"
fi
systemctl enable --now union-pbx-provisioner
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
asterisk -rx 'core show version' >/dev/null || die "Asterisk deixou de responder"
trap - EXIT
say "Concluido. Backups em $backup. Identidades e configuracoes por empresa preservadas."
python3 "$target/provisioner.py" status
