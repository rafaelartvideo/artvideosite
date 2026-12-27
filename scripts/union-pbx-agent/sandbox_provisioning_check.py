#!/usr/bin/env python3
"""Provisiona empresas com o provisionador e o agent.py REAIS dentro de um sistema de arquivos somente leitura.

Roda dentro do contêiner de test_provisioning_sandbox.sh: o disco e somente leitura (como ProtectSystem=strict)
e so os caminhos da unit (ReadWritePaths) sao gravaveis. /root fica somente leitura (como ProtectHome=read-only).
Asterisk e systemctl sao simulados; todo o resto (subprocessos, arquivos, chaves) e real."""
import errno
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, "/opt/union-pbx-agent")
import provisioner as P  # noqa: E402

ORG_A = "11111111-1111-4111-8111-111111111111"
ORG_B = "22222222-2222-4222-8222-222222222222"
ORG_C = "33333333-3333-4333-8333-333333333333"
AGENT_ID = "44444444-4444-4444-8444-444444444444"
BACKUPS = Path("/var/lib/union-pbx-agent/backups")


class FakeApi:
    def __init__(self):
        self.steps = []
        self.finished = []

    def call(self, body):
        if body["action"] == "step":
            self.steps.append(body)
        if body["action"] == "register_agent":
            return {"agent_id": AGENT_ID}
        if body["action"] == "agent_ready":
            return {"ready": True}
        if body["action"] == "finish":
            self.finished.append(body)
        return {"accepted": True}


def check(condition, message):
    print(("ok   " if condition else "FALHA ") + message, flush=True)
    if not condition:
        raise SystemExit(1)


def writable(path):
    probe = Path(path) / (".probe-" + str(os.getpid()))
    try:
        probe.write_text("x")
        probe.unlink()
        return True
    except OSError as error:
        return error.errno if error.errno in (errno.EROFS, errno.EACCES) else False


def setup_asterisk():
    base = Path("/etc/asterisk")
    for folder in ("pjsip.d", "extensions.d", "queues.d"):
        (base / folder).mkdir(parents=True, exist_ok=True)
    (base / "pjsip.conf").write_text("[transport-udp]\ntype=transport\nprotocol=udp\n")
    (base / "extensions.conf").write_text("[general]\n")
    (base / "queues.conf").write_text("[general]\n")


def run_job(api, provisioner, org, job_id):
    provisioner.execute({"id": job_id, "kind": "provision", "organization_id": org, "attempt": 1, "params": {},
                         "agent_id": None, "is_platform": False})
    return api.finished[-1]


def main():
    before_root = sorted(os.listdir("/root"))
    check(writable("/root") == errno.EROFS, "/root esta somente leitura (a restricao do systemd esta reproduzida)")
    check(writable("/var/lib/union-pbx-agent") is True, "/var/lib/union-pbx-agent e gravavel (ReadWritePaths)")
    check(writable("/etc/asterisk") is True, "/etc/asterisk e gravavel (ReadWritePaths)")
    setup_asterisk()
    api = FakeApi()
    runner = P.Runner()
    provisioner = P.Provisioner(api, runner, P.Sampler(runner), sleep=lambda seconds: time.sleep(0.01))

    result = run_job(api, provisioner, ORG_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
    failed = [step for step in api.steps if step["status"] == "failed"]
    check(result["ok"] is True, "empresa nova provisionada de ponta a ponta" + ("" if result["ok"] else " | " + json.dumps(failed)))
    tenant = Path("/etc/union-pbx-agent/tenants") / ORG_A
    check((tenant / "private.pem").stat().st_mode & 0o777 == 0o600, "chave privada 0600 permanece na VPS")
    check((tenant / "agent.json").is_file(), "perfil vinculado ao agente")
    check(BACKUPS.is_dir() and BACKUPS.stat().st_mode & 0o777 == 0o700, "diretorio de backups criado automaticamente com 0700")
    names = [path.name for path in BACKUPS.iterdir()]
    check(any(name.startswith("pjsip.conf.antes-union-agent-") for name in names), "backup do pjsip.conf gravado em /var/lib/union-pbx-agent/backups")
    check(all((BACKUPS / name).stat().st_mode & 0o777 == 0o600 for name in names), "arquivos de backup 0600")
    check(sorted(os.listdir("/root")) == before_root, "nada foi gravado em /root")
    check(Path("/etc/asterisk/pjsip.conf").read_text().count("#include") == 1, "include do perfil adicionado uma unica vez")

    # Perfil parcial deixado pela falha original: chaves e arquivo PJSIP criados, include ausente, sem agent.json.
    import subprocess
    pjsip = Path("/etc/asterisk/pjsip.conf")
    subprocess.run(["python3", "/opt/union-pbx-agent/agent.py", "--profile", ORG_B, "init"], check=True, stdout=subprocess.DEVNULL)
    marker = ORG_B.replace("-", "")
    pjsip.write_text("".join(line + "\n" for line in pjsip.read_text().splitlines() if marker not in line))
    key_b = (Path("/etc/union-pbx-agent/tenants") / ORG_B / "private.pem").read_bytes()
    check(not (Path("/etc/union-pbx-agent/tenants") / ORG_B / "agent.json").exists(), "estado parcial reproduzido (chaves sem registro)")
    result = run_job(api, provisioner, ORG_B, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
    check(result["ok"] is True, "perfil parcial retomado e concluido" + ("" if result["ok"] else " | " + json.dumps(api.steps[-3:])))
    check((Path("/etc/union-pbx-agent/tenants") / ORG_B / "private.pem").read_bytes() == key_b, "a chave existente foi preservada (nao foi recriada)")
    check(ORG_B.replace("-", "") in pjsip.read_text(), "include da empresa retomada presente")
    check(ORG_A.replace("-", "") in pjsip.read_text(), "empresa anterior intacta")
    check(sorted(os.listdir("/root")) == before_root, "continua sem nada em /root")
    print("SANDBOX OK", flush=True)


if __name__ == "__main__":
    main()
