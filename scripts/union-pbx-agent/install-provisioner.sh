#!/usr/bin/env bash
# Instalacao UNICA do provisionador central Union PABX na VPS compartilhada.
# Idempotente: pode ser repetido. Nao altera Asterisk, extensions, pjsip, filas, chaves nem
# os agentes por empresa ja existentes (Artvideo, Union). Faz backup do que substitui,
# valida antes e depois e desfaz o que instalou se algo falhar.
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
for tool in python3 openssl systemctl asterisk sha256sum; do command -v "$tool" >/dev/null || die "ferramenta ausente: $tool"; done
[[ -f "$target/agent.py" ]] || die "agente existente nao encontrado em $target (instalacao base ausente)"

agent_state() {
  systemctl list-units --all --plain --no-legend --type=service 'union-pbx-agent*' 2>/dev/null | awk '{print $1, $3}' | sort
}
asterisk -rx 'core show version' >/dev/null || die "Asterisk nao responde; nada foi alterado"
before="$(agent_state)"
say "Agentes por empresa antes: $(printf '%s' "$before" | wc -l) servico(s)"

if [[ -f "$stage/MANIFEST.sha256" ]]; then
  (cd "$stage" && sha256sum --check --quiet MANIFEST.sha256) || die "arquivos corrompidos na transferencia"
fi

if [[ "$mode" == "--check" ]]; then
  say "Verificacao concluida; nenhuma alteracao feita."
  [[ -f /etc/union-pbx-agent/provisioner/vps.json ]] && say "VPS ja cadastrada no CRM." || say "VPS ainda nao cadastrada."
  systemctl is-active union-pbx-provisioner 2>/dev/null || true
  exit 0
fi

rollback() {
  local status=$?
  if [[ $status -ne 0 ]]; then
    say "Falha: desfazendo somente o que esta execucao instalou"
    systemctl disable --now union-pbx-provisioner >/dev/null 2>&1 || true
    for path in "${installed[@]:-}"; do
      [[ -n "$path" ]] || continue
      if [[ -f "$backup/$(basename "$path")" ]]; then cp -a "$backup/$(basename "$path")" "$path"; else rm -f "$path"; fi
    done
    systemctl daemon-reload || true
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
  install -m "$mode_bits" "$src" "$dst"
  installed+=("$dst")
  say "instalado: $dst"
}

install_file "$stage/provisioner.py" "$target/provisioner.py" 0755
# Dependencias do agente: usa as ja instaladas; so cria se faltarem.
install_file "$stage/process_lock.py" "$target/process_lock.py" 0644 no
install_file "$stage/tenant_profile.py" "$target/tenant_profile.py" 0644 no
install_file "$stage/union-pbx-provisioner.service" "$unit" 0644
[[ -f /etc/systemd/system/union-pbx-agent@.service ]] || install_file "$stage/union-pbx-agent@.service" /etc/systemd/system/union-pbx-agent@.service 0644 no
python3 -m py_compile "$target/provisioner.py" || die "provisioner.py nao compila"
install -d -m 0700 /etc/union-pbx-agent/provisioner /var/lib/union-pbx-agent/provisioner
systemctl daemon-reload

if [[ ! -f /etc/union-pbx-agent/provisioner/vps.json ]]; then
  token="$(head -c 200 | tr -d '[:space:]')"
  [[ "$token" =~ ^uwpv1_[a-f0-9]{64}$ ]] || die "token de instalacao ausente ou invalido (gere um novo no CRM)"
  printf '%s\n' "$token" | python3 "$target/provisioner.py" enroll --token-stdin
  unset token
else
  say "VPS ja cadastrada; mantendo a identidade existente"
fi

systemctl enable --now union-pbx-provisioner
for _ in $(seq 1 30); do systemctl is-active --quiet union-pbx-provisioner && break; sleep 1; done
systemctl is-active --quiet union-pbx-provisioner || die "o provisionador nao iniciou (veja: journalctl -u union-pbx-provisioner -n 30)"

after="$(agent_state)"
if [[ "$before" != "$after" ]]; then
  say "Antes:"; printf '%s\n' "$before"; say "Depois:"; printf '%s\n' "$after"
  die "o estado dos agentes por empresa mudou durante a instalacao"
fi
asterisk -rx 'core show version' >/dev/null || die "Asterisk deixou de responder"
trap - EXIT
say "Concluido. Backups em $backup. Agentes por empresa inalterados."
python3 "$target/provisioner.py" status
