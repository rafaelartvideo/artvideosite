#!/usr/bin/env bash
# Teste do provisionamento com as restricoes de sistema de arquivos da unit do systemd, sem privilegios.
#
# Um contêiner com disco SOMENTE LEITURA reproduz ProtectSystem=strict/ProtectHome=read-only: apenas os
# caminhos de ReadWritePaths (lidos da unit do repositorio) sao gravaveis; /root e somente leitura, o que
# reproduz a falha original (EROFS em /root). Roda o provisionador e o agent.py reais; Asterisk e systemctl
# sao simulados. Requer Docker.
#
# Uso: bash scripts/union-pbx-agent/test_provisioning_sandbox.sh [--agent <agent.py a testar>]
# `--agent` troca o agent.py (por exemplo, o da versao anterior, para confirmar que ele falhava).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
agent_override=""
[[ "${1:-}" == "--agent" ]] && agent_override="${2:?informe o arquivo}"
command -v docker >/dev/null || { echo "Docker ausente" >&2; exit 2; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/ctx"
cat >"$work/ctx/asterisk" <<'EOF'
#!/bin/sh
# Asterisk simulado: respostas minimas para o agente e o provisionador.
case "$2" in
  "core show version") echo "Asterisk 22.1.0 built by root" ;;
  "core show channels count") printf '0 active channels\n0 active calls\n0 calls processed\n' ;;
  "pjsip show registrations") echo "Objects found: 0" ;;
  "module reload res_pjsip.so") echo "Module 'res_pjsip.so' reloaded successfully." ;;
  "dialplan reload") echo "Dialplan reloaded." ;;
  "dialplan show "*)
    name="${2#dialplan show }"
    echo "[ Context '$name' created by 'pbx_config' ]"
    cat /etc/asterisk/extensions.d/*.conf 2>/dev/null | sed -nE "s/^exten *=> *([0-9]+),.*/  '\\1' =>  1. NoOp()/p"
    echo "  '900' =>  1. NoOp()" ;;
  "queue show"*) echo "No such queue" ;;
  *) echo "ok" ;;
esac
EOF
cat >"$work/ctx/systemctl" <<'EOF'
#!/bin/sh
d=/tmp/fake-systemd; mkdir -p "$d"
action="$1"; shift
case "$action" in
  daemon-reload) ;;
  enable) [ "$1" = "--now" ] && { shift; touch "$d/$1.enabled" "$d/$1.active"; } || touch "$d/$1.enabled" ;;
  disable) [ "$1" = "--now" ] && shift; rm -f "$d/$1.enabled" "$d/$1.active" ;;
  start|restart) touch "$d/$1.active" ;;
  stop) rm -f "$d/$1.active" ;;
  is-enabled) [ -f "$d/$1.enabled" ] && echo enabled || { echo disabled; exit 1; } ;;
  is-active) for unit in "$@"; do [ -f "$d/$unit.active" ] && echo active || echo inactive; done ;;
esac
exit 0
EOF
cat >"$work/ctx/Dockerfile" <<'EOF'
FROM python:3.12-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends openssl >/dev/null \
 && rm -rf /var/lib/apt/lists/* && groupadd asterisk
COPY asterisk /usr/sbin/asterisk
COPY systemctl /usr/bin/systemctl
RUN chmod 755 /usr/sbin/asterisk /usr/bin/systemctl \
 && ln -s /usr/local/bin/python3 /usr/bin/python3 \
 && mkdir -p /etc/systemd/system /root \
 && printf '[Unit]\nDescription=modelo\n' >/etc/systemd/system/union-pbx-agent@.service
EOF
docker build -q -t union-pbx-sandbox-test "$work/ctx" >/dev/null

# Caminhos gravaveis = ReadWritePaths da unit real do repositorio (tudo o mais fica somente leitura).
# O prefixo "-" do systemd (caminho opcional) nao faz parte do caminho.
paths="$(grep '^ReadWritePaths=' "$here/union-pbx-provisioner.service" | cut -d= -f2- | tr ' ' '\n' | sed 's/^-//')"
mounts=()
for path in $paths; do mounts+=(--tmpfs "$path:rw,mode=0755"); done
# O estado do cofre de chaves fica dentro de /etc/union-pbx-agent (ja listado); /tmp e privado (PrivateTmp).
agent_mount=()
if [[ -n "$agent_override" ]]; then
  override_path="$(cd "$(dirname "$agent_override")" && pwd)/$(basename "$agent_override")"
  command -v cygpath >/dev/null && override_path="$(cygpath -m "$override_path")"  # Git Bash no Windows
  agent_mount=(-v "$override_path:/opt/union-pbx-agent/agent.py:ro")
fi

MSYS_NO_PATHCONV=1 docker run --rm --read-only --tmpfs /tmp:rw,mode=1777 "${mounts[@]}" \
  -v "$here:/opt/union-pbx-agent:ro" "${agent_mount[@]}" \
  union-pbx-sandbox-test python3 -B /opt/union-pbx-agent/sandbox_provisioning_check.py
