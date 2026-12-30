#!/usr/bin/env python3
"""Union PABX - provisionador central da VPS compartilhada.

Um unico processo na VPS recebe, do CRM, ordens de provisionamento de centrais
(uma por empresa) e as executa reaproveitando o agente por empresa ja existente
(`agent.py --profile <uuid> ...`). Principios:

* Comunicacao SEMPRE iniciada pela VPS (HTTPS de saida, Ed25519, sequencia
  monotonica); nenhuma porta administrativa e aberta.
* Operacoes fixas (allowlist) e parametros validados. Nao existe execucao de
  comando, caminho ou script informado pelo CRM.
* A chave privada de cada empresa e gerada AQUI e nunca sai da VPS; so a chave
  publica e enviada.
* Idempotente: cada etapa verifica o estado real antes de agir e pode ser
  repetida sem duplicar perfis, servicos ou registros.
* Perfis existentes (Artvideo, Union) nao sao tocados: so entram no inventario.
* Nao reinicia o Asterisk; recargas especificas ficam com o agente, que ja recusa
  recarregar com chamadas ativas.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import random
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

try:
    import fcntl
except ImportError:  # testes fora do Linux
    fcntl = None

try:
    from release import VERSION
except ImportError:  # instalacao anterior ao manifesto
    VERSION = "1.0.0"
URL = "https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/union-pbx-provisioner"
AGENT_DIR = Path("/opt/union-pbx-agent")
AGENT_SCRIPT = AGENT_DIR / "agent.py"
RECONCILE_SCRIPT = AGENT_DIR / "reconcile.py"
RECONCILE_REPORT = Path("/var/lib/union-pbx-agent/reconcile.json")
UNIT_TEMPLATE = Path("/etc/systemd/system/union-pbx-agent@.service")
TENANT_ROOT = Path("/etc/union-pbx-agent/tenants")
AGENT_STATE_ROOT = Path("/var/lib/union-pbx-agent/tenants")
# Telefonia universal: so existe depois do instalador da VPS (pasta das politicas e permissao das unidades).
UNIVERSAL_DIR = Path("/etc/union-pbx-agent/universal")
UNIVERSAL_DROPIN = Path("/etc/systemd/system/union-pbx-agent@.service.d/90-union-universal.conf")
CALL_MODES_SNAPSHOT = "call-modes-initial.json"
PREPARE_RETRY_SECONDS = 600
PREPARE_MAX_ATTEMPTS = 3
CONFIG_DIR = Path("/etc/union-pbx-agent/provisioner")
STATE_DIR = Path("/var/lib/union-pbx-agent/provisioner")
ASTERISK_FILES = (Path("/etc/asterisk/pjsip.conf"), Path("/etc/asterisk/extensions.conf"), Path("/etc/asterisk/queues.conf"))
LEGACY_UNIT = "union-pbx-agent.service"
UPDATER_UNIT = "union-pbx-updater.service"
UPDATES_DIR = Path("/var/lib/union-pbx-agent/updates")
HOST_SETTINGS = Path("/etc/asterisk/union-host.json")
SOUNDS_DIR = Path("/var/lib/asterisk/sounds/union")
# Onde o PABX consome disco, para o painel da infraestrutura.
STORAGE_PATHS = {"spool_gb": ("/var/spool/asterisk/union-recordings",), "cache_gb": ("/var/lib/union-pbx-agent/audio-cache",),
                 "backups_gb": ("/var/lib/union-pbx-agent/backups", "/root/union-provisioner-install-*")}

JOB_KINDS = {"provision", "restart", "validate", "suspend", "resume", "revoke", "rotate_key", "update_agent"}
ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")
PUBLIC_KEY_RE = re.compile(r"^[A-Za-z0-9+/]{43}=$")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
MAX_BACKUPS = 10
CALL_WAIT_SECONDS = 480
READY_WAIT_SECONDS = 150


class ProvisionerError(Exception):
    """Falha com mensagem segura (sem segredos) para exibir no CRM."""

    def __init__(self, message: str, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


def log(message: str) -> None:
    print(time.strftime("%Y-%m-%dT%H:%M:%S%z") + " " + message, flush=True)


_PEM_RE = re.compile(r"-----BEGIN [A-Z ]*-----.*?(?:-----END [A-Z ]*-----|\Z)", re.S)
_SECRET_ASSIGN_RE = re.compile(
    r"(?i)\b(password|passwd|secret|token|api[-_ ]?key|apikey|authorization|bearer|credential|md5_cred|auth_token|signature)s?\b"
    r"(\s*[=:]\s*|\s+)(\"[^\"]*\"|'[^']*'|\S+)")
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*")
_OPAQUE_RE = re.compile(r"[A-Za-z0-9+_=-]{32,}")
_SAFE_IDENTIFIER_RE = re.compile(
    r"^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|uw-[0-9a-f]{32}|uwi-[0-9a-f]{32})$")
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]|\x1b\[[0-9;]*[A-Za-z]")


def sanitize_diagnostic(text, limit: int = 200, lines: int = 1) -> str:
    """Resume a saida de um subprocesso para log e para o CRM sem segredos.

    Remove blocos PEM, JWT, pares senha/token/assinatura e sequencias opacas longas (chaves, hashes);
    preserva identificadores publicos (UUID, endpoints) e mantem so as ultimas linhas."""
    if isinstance(text, bytes):
        text = text.decode("utf-8", "replace")
    text = _CONTROL_RE.sub("", str(text or ""))
    text = _PEM_RE.sub("[chave removida]", text)
    text = _JWT_RE.sub("[token removido]", text)
    text = _SECRET_ASSIGN_RE.sub(lambda found: found.group(1) + "=[removido]", text)
    text = _OPAQUE_RE.sub(lambda found: found.group(0) if _SAFE_IDENTIFIER_RE.match(found.group(0)) else "[removido]", text)
    kept = [line.strip() for line in text.splitlines() if line.strip()][-max(lines, 1):]
    return " | ".join(kept)[-limit:]


# ---------------------------------------------------------------------------
# Validacao pura (sem efeitos colaterais)
# ---------------------------------------------------------------------------
def canonical_org(value) -> str:
    """UUID canonico minusculo. Nada alem disso chega a caminhos ou comandos."""
    if not isinstance(value, str) or not UUID_RE.match(value) or str(uuid.UUID(value)) != value:
        raise ProvisionerError("Identificador de empresa invalido.")
    return value


def unit_name(org: str) -> str:
    return "union-pbx-agent@" + canonical_org(org) + ".service"


def tenant_dir(org: str, root: Path = TENANT_ROOT) -> Path:
    return root / canonical_org(org)


def legacy_organization(tenant_root: Path = TENANT_ROOT) -> str | None:
    """Empresa do perfil principal (unit sem sufixo); nula se ela tambem tiver perfil isolado."""
    try:
        org = json.loads((tenant_root.parent / "agent.json").read_text()).get("organization_id")
    except (OSError, ValueError, AttributeError):
        return None
    if not isinstance(org, str) or not UUID_RE.match(org) or (tenant_root / org / "agent.json").is_file():
        return None
    return org


def context_name(org: str) -> str:
    return "uwi-" + uuid.UUID(canonical_org(org)).hex


_UNIT_RE = re.compile(r"^union-pbx-agent@[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.service$")
_SYSTEMCTL_SINGLE = {"enable", "disable", "start", "stop", "restart", "is-active", "is-enabled"}
_ASTERISK_FIXED = {"core show version", "core show channels count"}
_ASTERISK_CONTEXT = re.compile(r"^dialplan show uwi-[0-9a-f]{32}$")
_AGENT_ACTIONS = {"init", "configure", "internal-routes", "call-modes-init", "universal-telephony-init"}


def validate_argv(argv: list[str]) -> list[str]:
    """Allowlist de comandos que o provisionador pode executar na VPS."""
    if not isinstance(argv, list) or not argv or not all(isinstance(item, str) for item in argv):
        raise ProvisionerError("Comando nao permitido.")
    head = argv[0]
    if head == "systemctl":
        if len(argv) == 2 and argv[1] == "daemon-reload":
            return argv
        # A unica operacao sobre o atualizador: inicia-lo, sem argumentos vindos do CRM.
        if argv == ["systemctl", "start", "--no-block", UPDATER_UNIT]:
            return argv
        if len(argv) >= 3 and argv[1] == "enable" and argv[2] == "--now" and len(argv) == 4 and _UNIT_RE.match(argv[3]):
            return argv
        if len(argv) >= 3 and argv[1] == "disable" and argv[2] == "--now" and len(argv) == 4 and _UNIT_RE.match(argv[3]):
            return argv
        if len(argv) >= 3 and argv[1] in _SYSTEMCTL_SINGLE and argv[1] not in ("enable", "disable") \
                and all(_UNIT_RE.match(item) or item == LEGACY_UNIT for item in argv[2:]):
            return argv
        raise ProvisionerError("Comando systemctl nao permitido.")
    if head == "asterisk":
        if len(argv) == 3 and argv[1] == "-rx" and (argv[2] in _ASTERISK_FIXED or _ASTERISK_CONTEXT.match(argv[2])):
            return argv
        raise ProvisionerError("Comando asterisk nao permitido.")
    if head == "openssl":
        if len(argv) == 6 and argv[1:5] == ["genpkey", "-algorithm", "ED25519", "-out"]:
            return argv
        if len(argv) == 9 and argv[1] == "pkey" and argv[2] == "-in" and argv[4:8] == ["-pubout", "-outform", "DER", "-out"]:
            return argv
        if len(argv) == 8 and argv[1:3] == ["pkeyutl", "-sign"] and argv[3] == "-inkey" and argv[5] == "-rawin" and argv[6] == "-in":
            return argv
        raise ProvisionerError("Comando openssl nao permitido.")
    if head == "python3":
        # Conferencia dos arquivos gerenciados: argumentos fixos, nada vindo do CRM.
        if argv == ["python3", str(RECONCILE_SCRIPT), "--report", str(RECONCILE_REPORT)]:
            return argv
        # python3 <agent.py> --profile <uuid> <acao> [id empresa]
        if len(argv) >= 5 and argv[1] == str(AGENT_SCRIPT) and argv[2] == "--profile" and argv[4] in _AGENT_ACTIONS:
            canonical_org(argv[3])
            if argv[4] == "configure":
                if len(argv) != 7:
                    raise ProvisionerError("Comando do agente invalido.")
                canonical_org(argv[5]); canonical_org(argv[6])
                if argv[6] != argv[3]:
                    raise ProvisionerError("Comando do agente invalido.")
            elif argv[4] == "call-modes-init":
                # Somente o catalogo inicial da propria empresa, no estado privado dela.
                if argv[5:] != ["--snapshot-file", str(AGENT_STATE_ROOT / argv[3] / CALL_MODES_SNAPSHOT)]:
                    raise ProvisionerError("Comando do agente invalido.")
            elif len(argv) != 5:
                raise ProvisionerError("Comando do agente invalido.")
            return argv
        raise ProvisionerError("Comando python nao permitido.")
    raise ProvisionerError("Comando nao permitido.")


class Runner:
    """Executa somente comandos validados, sem shell, com tempo limite."""

    def run(self, argv: list[str], timeout: int = 60, input_data: bytes | None = None, check: bool = True) -> tuple[int, str]:
        validate_argv(argv)
        env = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "PYTHONUNBUFFERED": "1"}
        try:
            result = subprocess.run(argv, input=input_data, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout,
                                    check=False, env=env, cwd=str(AGENT_DIR) if AGENT_DIR.exists() else "/")
        except subprocess.TimeoutExpired:
            raise ProvisionerError("Tempo esgotado ao executar uma operacao local.", retryable=True) from None
        output = result.stdout.decode(errors="replace")
        if check and result.returncode != 0:
            name = Path(argv[0]).name
            # Causa real no journal (varias linhas) e no CRM (uma linha), sempre sem segredos.
            log("Comando " + name + " falhou (codigo " + str(result.returncode) + "): " + sanitize_diagnostic(output, 1500, 12))
            detail = sanitize_diagnostic(output, 140)
            raise ProvisionerError("Operacao local falhou (" + name + ", codigo " + str(result.returncode) + ")"
                                   + (": " + detail if detail else "."), retryable=False)
        return result.returncode, output

    def sign_raw(self, argv: list[str]) -> bytes:
        """Assinatura Ed25519 (saida binaria); somente o comando openssl pkeyutl da allowlist."""
        validate_argv(argv)
        if argv[:3] != ["openssl", "pkeyutl", "-sign"]:
            raise ProvisionerError("Comando nao permitido.")
        result = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20, check=False)
        if result.returncode != 0:
            raise ProvisionerError("Falha ao assinar a requisicao.")
        return result.stdout


# ---------------------------------------------------------------------------
# Metricas e inventario
# ---------------------------------------------------------------------------
def parse_cpu(stat_text: str) -> tuple[int, int]:
    first = stat_text.splitlines()[0].split()
    values = [int(item) for item in first[1:9]]
    return sum(values) - values[3] - values[4], sum(values)  # ocupado, total (descarta idle/iowait)


def parse_meminfo(text: str) -> tuple[float, float]:
    data = {}
    for line in text.splitlines():
        name, _, rest = line.partition(":")
        if rest.strip().endswith("kB"):
            data[name] = int(rest.split()[0])
    total = data.get("MemTotal", 0) / 1024
    available = data.get("MemAvailable", data.get("MemFree", 0)) / 1024
    return round(total, 1), round(max(total - available, 0), 1)


def parse_active_channels(output: str) -> int:
    found = re.search(r"(?m)^\s*(\d+)\s+active channels", output)
    if not found:
        raise ProvisionerError("Nao foi possivel verificar chamadas ativas.", retryable=True)
    return int(found.group(1))


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def directory_bytes(pattern: str) -> int:
    """Soma dos arquivos de cada pasta que casa o padrao; links nao sao seguidos."""
    path = Path(pattern)
    total = 0
    for folder in ([path] if "*" not in pattern else path.parent.glob(path.name)):
        for root, _, names in os.walk(folder):
            for name in names:
                try:
                    total += os.lstat(os.path.join(root, name)).st_size
                except OSError:
                    pass
    return total


class Sampler:
    """Coleta barata de metricas (a cada 60 s) e inventario dos perfis da VPS."""

    def __init__(self, runner, tenant_root: Path = TENANT_ROOT, proc_root: Path = Path("/proc"), interval: float = 60.0):
        self.runner, self.tenant_root, self.proc_root, self.interval = runner, tenant_root, proc_root, interval
        self._cpu = None
        self._at = 0.0
        self._cache: tuple[dict, list] = ({}, [])
        self._asterisk_version: str | None = None
        self._version_at = 0.0

    def tenants(self) -> list[str]:
        if not self.tenant_root.is_dir():
            return []
        found = []
        for child in sorted(self.tenant_root.iterdir()):
            if UUID_RE.match(child.name) and (child / "agent.json").is_file():
                found.append(child.name)
        return found[:200]

    def legacy_organization(self) -> str | None:
        return legacy_organization(self.tenant_root)

    def observed(self, desired_orgs=()) -> list[dict]:
        orgs = self.tenants()
        states = {}
        if orgs:
            _, output = self.runner.run(["systemctl", "is-active"] + [unit_name(org) for org in orgs], check=False)
            lines = output.split()
            for org, state in zip(orgs, lines):
                states[org] = "active" if state == "active" else "inactive"
        result = [{"organization_id": org, "service": states.get(org, "inactive")} for org in orgs]
        legacy = self.legacy_organization()
        if legacy:
            result.append({"organization_id": legacy, "service": "active" if self.legacy_active() else "inactive"})
        for org in desired_orgs:
            if org not in states and org != legacy and UUID_RE.match(str(org)):
                result.append({"organization_id": org, "service": "missing"})
        return result[:200]

    def metrics(self) -> dict:
        metrics: dict[str, float] = {}
        try:
            busy, total = parse_cpu((self.proc_root / "stat").read_text())
            if self._cpu is not None and total > self._cpu[1]:
                metrics["cpu_percent"] = round(100.0 * (busy - self._cpu[0]) / (total - self._cpu[1]), 1)
            self._cpu = (busy, total)
            mem_total, mem_used = parse_meminfo((self.proc_root / "meminfo").read_text())
            metrics["mem_total_mb"], metrics["mem_used_mb"] = mem_total, mem_used
            metrics["uptime_s"] = float((self.proc_root / "uptime").read_text().split()[0])
            usage = shutil.disk_usage("/")
            metrics["disk_total_gb"], metrics["disk_used_gb"] = round(usage.total / 1e9, 1), round(usage.used / 1e9, 1)
            metrics["disk_free_gb"] = round(usage.free / 1e9, 2)
            for name, patterns in STORAGE_PATHS.items():
                metrics[name] = round(sum(directory_bytes(pattern) for pattern in patterns) / 1e9, 2)
            metrics["load1"] = round(os.getloadavg()[0], 2)
        except (OSError, ValueError, IndexError, AttributeError):
            pass
        return metrics

    def asterisk_version(self) -> str | None:
        if self._asterisk_version is None or time.monotonic() - self._version_at > 3600:
            try:
                code, output = self.runner.run(["asterisk", "-rx", "core show version"], timeout=10, check=False)
                found = re.search(r"Asterisk\s+([0-9][0-9A-Za-z.\-+]*)", output)
                self._asterisk_version = ("Asterisk " + found.group(1)) if code == 0 and found else None
            except ProvisionerError:
                self._asterisk_version = None
            self._version_at = time.monotonic()
        return self._asterisk_version

    def legacy_active(self) -> int:
        """O perfil principal usa a unit sem sufixo e tambem e um agente em execucao."""
        _, output = self.runner.run(["systemctl", "is-active", LEGACY_UNIT], check=False)
        return 1 if output.strip() == "active" else 0

    def snapshot(self, desired_orgs=()) -> tuple[dict, list]:
        if time.monotonic() - self._at >= self.interval or not self._cache[0]:
            metrics = self.metrics()
            try:
                _, output = self.runner.run(["asterisk", "-rx", "core show channels count"], timeout=10, check=False)
                metrics["active_calls"] = float(parse_active_channels(output))
            except ProvisionerError:
                pass
            observed = self.observed(desired_orgs)
            # O perfil principal ja esta no inventario quando a empresa dele e conhecida.
            metrics["agents_running"] = float(sum(1 for item in observed if item["service"] == "active")
                                              + (0 if self.legacy_organization() else self.legacy_active()))
            self._cache, self._at = (metrics, observed), time.monotonic()
        return self._cache


# ---------------------------------------------------------------------------
# Cliente assinado
# ---------------------------------------------------------------------------
def write_atomic(path: Path, content: bytes, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name("." + path.name + "." + secrets.token_hex(6))
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()


def write_like(path: Path, content: bytes) -> None:
    """Substitui o arquivo preservando modo, dono e grupo (o Asterisk precisa continuar lendo)."""
    info = path.stat()
    temporary = path.with_name("." + path.name + "." + secrets.token_hex(6))
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.chown(temporary, info.st_uid, info.st_gid)
        except (PermissionError, AttributeError):
            pass  # somente em testes sem privilegio
        os.chmod(temporary, info.st_mode & 0o7777)
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()


def generate_keypair(runner, private_path: Path) -> str:
    """Gera Ed25519 localmente. Devolve a chave publica Base64 de 44 caracteres."""
    private_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    old_umask = os.umask(0o077)
    try:
        runner.run(["openssl", "genpkey", "-algorithm", "ED25519", "-out", str(private_path)])
    finally:
        os.umask(old_umask)
    os.chmod(private_path, 0o600)
    return public_key_of(runner, private_path)


def public_key_of(runner, private_path: Path) -> str:
    runner.run(["openssl", "pkey", "-in", str(private_path), "-pubout", "-outform", "DER", "-out", str(private_path) + ".pub.der"])
    der_path = Path(str(private_path) + ".pub.der")
    try:
        der = der_path.read_bytes()
    finally:
        der_path.unlink(missing_ok=True)
    if len(der) != 44 or not der.startswith(ED25519_SPKI_PREFIX):
        raise ProvisionerError("Formato de chave Ed25519 inesperado.")
    public = base64.b64encode(der[12:]).decode()
    if not PUBLIC_KEY_RE.match(public):
        raise ProvisionerError("Chave publica invalida.")
    return public


class Api:
    def __init__(self, runner, config_dir: Path = CONFIG_DIR, state_dir: Path = STATE_DIR, url: str = URL, opener=urllib.request.urlopen):
        self.runner, self.config_dir, self.state_dir, self.url, self.opener = runner, config_dir, state_dir, url, opener
        self.private = config_dir / "private.pem"
        self.identity = config_dir / "vps.json"
        self.sequence_file = state_dir / "sequence"

    def vps_id(self) -> str:
        data = json.loads(self.identity.read_text())
        if not isinstance(data.get("vps_id"), str) or not UUID_RE.match(data["vps_id"]):
            raise ProvisionerError("Identidade da VPS invalida.")
        return data["vps_id"]

    def sign(self, message: bytes, private: Path | None = None) -> str:
        path = self.state_dir / (".sign-" + secrets.token_hex(8))
        try:
            write_atomic(path, message)
            signature = self.runner.sign_raw(["openssl", "pkeyutl", "-sign", "-inkey", str(private or self.private), "-rawin", "-in", str(path)])
        finally:
            path.unlink(missing_ok=True)
        return base64.b64encode(signature).decode()

    def _next_sequence(self) -> int:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        with open(self.state_dir / "sequence.lock", "a") as lock:
            if fcntl is not None:
                fcntl.flock(lock, fcntl.LOCK_EX)
            current = int(self.sequence_file.read_text()) if self.sequence_file.exists() else 0
            current += 1
            write_atomic(self.sequence_file, str(current).encode())
        return current

    def call(self, body: dict) -> dict:
        encoded = json.dumps(body, separators=(",", ":"), ensure_ascii=True).encode()
        stamp = str(int(time.time() * 1000))
        sequence = self._next_sequence()
        signature = self.sign(stamp.encode() + b"\n" + str(sequence).encode() + b"\n" + encoded)
        request = urllib.request.Request(self.url, encoded, method="POST", headers={
            "Content-Type": "application/json", "X-Pbx-Vps": self.vps_id(), "X-Pbx-Time": stamp,
            "X-Pbx-Sequence": str(sequence), "X-Pbx-Signature": signature, "User-Agent": "union-pbx-provisioner/" + VERSION})
        try:
            with self.opener(request, timeout=20) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            raise ProvisionerError("Ponte HTTP " + str(error.code) + ".", retryable=error.code >= 500) from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise ProvisionerError("Ponte indisponivel.", retryable=True) from None
        except ValueError:
            raise ProvisionerError("Resposta invalida da ponte.", retryable=True) from None


# ---------------------------------------------------------------------------
# Execucao de jobs
# ---------------------------------------------------------------------------
class Provisioner:
    def __init__(self, api, runner, sampler, *, tenant_root: Path = TENANT_ROOT, state_dir: Path = STATE_DIR,
                 asterisk_files=ASTERISK_FILES, agent_script: Path = AGENT_SCRIPT, unit_template: Path = UNIT_TEMPLATE,
                 sleep=time.sleep, monotonic=time.monotonic, agent_state_root: Path = AGENT_STATE_ROOT,
                 updates_dir: Path = UPDATES_DIR, host_settings: Path = HOST_SETTINGS, sounds: Path = SOUNDS_DIR,
                 universal_dir: Path = UNIVERSAL_DIR, universal_dropin: Path = UNIVERSAL_DROPIN):
        self.api, self.runner, self.sampler = api, runner, sampler
        self.agent_state_root, self.universal_dir, self.universal_dropin = agent_state_root, universal_dir, universal_dropin
        self.prepare_attempts: dict[str, tuple[float, int]] = {}
        self.updates_dir, self.host_settings = Path(updates_dir), Path(host_settings)
        self.sounds, self._next_audio, self._audio_report = Path(sounds), 0.0, {}
        self._next_reconcile, self._reconcile = 0.0, None
        self.tenant_root, self.state_dir, self.asterisk_files = tenant_root, state_dir, tuple(asterisk_files)
        self.agent_script, self.unit_template, self.sleep, self.monotonic = agent_script, unit_template, sleep, monotonic
        self.state_file = state_dir / "state.json"
        self.desired_hash: str | None = None
        self.desired: list[dict] = []
        self.restart_attempts: dict[str, tuple[float, int]] = {}
        self._last_error = ("", 0.0)
        self._load_state()

    # -- estado local ------------------------------------------------------
    def _load_state(self) -> None:
        try:
            data = json.loads(self.state_file.read_text())
            self.desired_hash = data.get("desired_hash") if isinstance(data.get("desired_hash"), str) else None
            self.desired = [item for item in data.get("desired", []) if isinstance(item, dict)]
        except (OSError, ValueError):
            pass

    def _save_state(self) -> None:
        write_atomic(self.state_file, json.dumps({"desired_hash": self.desired_hash, "desired": self.desired}).encode())

    def rate_limited_log(self, message: str) -> None:
        now = self.monotonic()
        if message != self._last_error[0] or now - self._last_error[1] > 600:
            log(message)
            self._last_error = (message, now)

    # -- ciclo principal ---------------------------------------------------
    def agent_version(self) -> str:
        return VERSION

    def installed_release(self) -> dict | None:
        """Versao realmente instalada (checksum dos arquivos em disco), comparada pelo CRM com a oficial."""
        try:
            import release
            return release.installed_report(self.agent_script.parent)
        except (ImportError, OSError, ValueError):
            return None

    def poll_once(self, idle: bool = True) -> int:
        """Um ciclo: batimento, trabalho (se houver) e reconciliacao. Devolve a espera sugerida."""
        metrics, observed = self.sampler.snapshot([item["organization_id"] for item in self.desired])
        metrics = {**metrics, **self.maintain_audio(metrics)}
        reconcile = self.reconcile_files(metrics)
        reply = self.api.call({"action": "poll", "idle": idle, "agent_version": self.agent_version(),
                               "asterisk_version": self.sampler.asterisk_version(), "metrics": metrics, "observed": observed,
                               "desired_hash": self.desired_hash, "release": self.installed_release(), "updater": True,
                               **({"reconcile": reconcile} if reconcile else {})})
        if isinstance(reply.get("desired"), list):
            self.desired = [item for item in reply["desired"] if isinstance(item, dict)][:200]
            self.desired_hash = reply.get("desired_hash") if isinstance(reply.get("desired_hash"), str) else None
            self._save_state()
        self.apply_host_settings(reply.get("settings"))
        self.flush_update_status()
        update = reply.get("update")
        if isinstance(update, dict):
            self.start_update(update)
        job = reply.get("job")
        if isinstance(job, dict):
            self.execute(job)
            return 2
        self.reconcile(observed)
        self.prepare_telephony(observed)
        wait = reply.get("next_poll_seconds")
        return int(wait) if isinstance(wait, int) and 2 <= wait <= 120 else 30

    def apply_host_settings(self, settings) -> None:
        """Grava para a captura (que roda como asterisk) a reserva de disco definida no CRM."""
        value = settings.get("recording_min_free_bytes") if isinstance(settings, dict) else None
        if type(value) is not int or not 1024 ** 3 <= value <= 50 * 1024 ** 3:
            return
        content = json.dumps({"recording_min_free_bytes": value}).encode()
        try:
            if self.host_settings.is_file() and self.host_settings.read_bytes() == content:
                return
            write_atomic(self.host_settings, content, 0o644)
            os.chmod(self.host_settings, 0o644)
        except OSError:
            self.rate_limited_log("Reserva de disco nao gravada.")

    def maintain_audio(self, metrics: dict) -> dict:
        """Uma vez por dia, sem chamadas: uma copia por conteudo e limpeza do que ficou sem referencia."""
        if self.monotonic() >= self._next_audio and metrics.get("active_calls") == 0 and self.sounds.is_dir():
            self._next_audio = self.monotonic() + 24 * 3600
            try:
                import audio_store
                self._report_audio(audio_store.dedupe(self.sounds))
                audio_store.clean(self.sounds, state=self.state_dir.parent / "audio-unused.json")
                self._report_audio(audio_store.usage(self.sounds))
            except (ImportError, OSError, ValueError) as error:
                self.rate_limited_log("Manutencao dos audios adiada: " + type(error).__name__)
        return self._audio_report

    def reconcile_files(self, metrics: dict) -> dict | None:
        """A cada 6 horas, sem chamadas: confere os arquivos gerenciados e corrige so formatos conhecidos."""
        if self.monotonic() >= self._next_reconcile and metrics.get("active_calls") == 0 \
                and (self.agent_script.parent / RECONCILE_SCRIPT.name).is_file():
            self._next_reconcile = self.monotonic() + 6 * 3600
            try:
                self.runner.run(["python3", str(RECONCILE_SCRIPT), "--report", str(RECONCILE_REPORT)], timeout=900)
                report = json.loads(RECONCILE_REPORT.read_text())
                if isinstance(report, dict) and isinstance(report.get("profiles"), list):
                    self._reconcile = report
                    for item in report["profiles"]:
                        if item.get("status") in ("repaired", "attention"):
                            log("Conferencia de arquivos " + str(item.get("profile")) + ": " + str(item.get("status")))
            except (ProvisionerError, OSError, ValueError, AttributeError) as error:
                self.rate_limited_log("Conferencia de arquivos adiada: " + type(error).__name__)
        return self._reconcile

    def _report_audio(self, report: dict) -> None:
        self._audio_report = {"audio_mb": round(report["physical_bytes"] / 1e6, 2),
                              "audio_saved_mb": round(report["saved_bytes"] / 1e6, 2)}

    def flush_update_status(self) -> None:
        """Reenvia o resultado final que o atualizador nao conseguiu entregar ao CRM."""
        path = self.updates_dir / "status.json"
        try:
            status = json.loads(path.read_text())
            if status.get("unsent") is not True or status.get("state") not in ("validating", "failed", "rolled_back", "cancelled") \
                    or not UUID_RE.match(str(status.get("id"))) or time.time() - int(status.get("at")) < 60:
                return
            self.api.call({"action": "update_report", "update_id": status["id"], "state": status["state"],
                           "detail": status.get("detail")})
            write_atomic(path, json.dumps({**status, "unsent": False}).encode())
        except (ProvisionerError, OSError, ValueError, TypeError, AttributeError):
            return

    def start_update(self, update: dict) -> None:
        """Entrega o pedido ao atualizador (unit propria). A assinatura e conferida por ele, nao aqui."""
        if update.get("action") not in ("install", "rollback") or not UUID_RE.match(str(update.get("id"))):
            return
        request = {key: update.get(key) for key in ("id", "action", "manifest", "signature", "url")}
        try:
            write_atomic(self.updates_dir / "request.json", json.dumps(request).encode())
            self.runner.run(["systemctl", "start", "--no-block", UPDATER_UNIT])
        except (ProvisionerError, OSError) as error:
            self.rate_limited_log("Atualizacao adiada: " + str(error))

    def reconcile(self, observed: list[dict]) -> None:
        """Aproxima o estado real do desejado, somente para centrais provisionadas por este fluxo."""
        state = {item["organization_id"]: item["service"] for item in observed}
        now = self.monotonic()
        for item in self.desired:
            org, wanted = item.get("organization_id"), item.get("state")
            if not isinstance(org, str) or not UUID_RE.match(org) or wanted not in ("active", "suspended"):
                continue
            current = state.get(org, "missing")
            try:
                if wanted == "active" and current == "inactive" and (tenant_dir(org, self.tenant_root) / "agent.json").is_file():
                    last, count = self.restart_attempts.get(org, (None, 0))
                    # Recuo exponencial: evita laco de reinicios e consumo na VPS.
                    if last is None or now - last >= min(120 * (2 ** count), 1800):
                        self.restart_attempts[org] = (now, count + 1)
                        self.runner.run(["systemctl", "start", unit_name(org)], check=False)
                        log("Reconciliacao: servico da central reiniciado (" + org[:8] + ")")
                elif wanted == "active" and current == "active":
                    self.restart_attempts.pop(org, None)
                elif wanted == "suspended" and current == "active":
                    self.runner.run(["systemctl", "stop", unit_name(org)], check=False)
                    log("Reconciliacao: central suspensa parada (" + org[:8] + ")")
            except ProvisionerError as error:
                self.rate_limited_log("Reconciliacao adiada: " + str(error))

    # -- preparacao da telefonia universal ---------------------------------
    def pending_telephony(self, org: str) -> list[str]:
        state = self.agent_state_root / canonical_org(org)
        return [action for action, name in (("call-modes-init", "call-modes.json"),
                                            ("universal-telephony-init", "universal-telephony.json"))
                if not (state / name).exists()]

    def prepare_telephony(self, observed: list[dict]) -> None:
        """Completa centrais ativas criadas so com o basico, uma por ciclo e nunca com chamada em andamento."""
        if not (self.universal_dir.is_dir() and self.universal_dropin.is_file()):
            return
        state = {item["organization_id"]: item["service"] for item in observed}
        now = self.monotonic()
        for item in self.desired:
            org = item.get("organization_id")
            if item.get("state") != "active" or not isinstance(org, str) or not UUID_RE.match(org):
                continue
            if state.get(org) != "active" or not (tenant_dir(org, self.tenant_root) / "agent.json").is_file():
                continue
            actions = self.pending_telephony(org)
            last, count = self.prepare_attempts.get(org, (None, 0))
            if not actions or count >= PREPARE_MAX_ATTEMPTS or (last is not None and now - last < PREPARE_RETRY_SECONDS):
                continue
            try:
                if self.active_calls():
                    return
                self.prepare_attempts[org] = (now, count + 1)
                self.prepare_center(org, actions)
            except (ProvisionerError, OSError, ValueError, KeyError, TypeError) as error:
                self.rate_limited_log("Preparacao da telefonia adiada (" + org[:8] + "): " + str(error))
            return

    def prepare_center(self, org: str, actions: list[str]) -> None:
        self.backup_asterisk(org)
        self.runner.run(["systemctl", "stop", unit_name(org)])
        try:
            for action in actions:
                if action != "call-modes-init":
                    self.agent_cmd(org, action)
                    continue
                snapshot = self.write_initial_call_modes(org)
                try:
                    self.agent_cmd(org, action, "--snapshot-file", str(snapshot))
                finally:
                    snapshot.unlink(missing_ok=True)
            log("Central preparada para a telefonia universal (" + org[:8] + ")")
        finally:
            self.runner.run(["systemctl", "start", unit_name(org)], check=False)

    def write_initial_call_modes(self, org: str) -> Path:
        """Ramais ja aplicados, liberados para ligar e receber, no mesmo formato e ordem que o CRM envia."""
        state = self.agent_state_root / canonical_org(org)
        rows = []
        for path in (state / "extensions").glob("*.json"):
            row = json.loads(path.read_text())
            if row.get("organization_id") != org:
                raise ProvisionerError("Ramal local de outra empresa.")
            rows.append({"id": row["id"], "endpoint_name": row["endpoint"], "number": row["number"],
                         "internal_mode": "both", "external_mode": "both", "mode": "both",
                         "enabled": row["enabled"], "is_managed": True})
        rows.sort(key=lambda row: (row["number"], row["id"]))
        target = state / CALL_MODES_SNAPSHOT
        write_atomic(target, json.dumps({"organization_id": org, "revision": 1, "extensions": rows}).encode())
        return target

    # -- relatorio de etapas -----------------------------------------------
    def report(self, job_id: str, step: str, status: str, detail: str | None = None) -> None:
        try:
            self.api.call({"action": "step", "job_id": job_id, "step": step, "status": status, "detail": detail})
        except ProvisionerError as error:
            # Falha ao relatar nao interrompe a operacao local; o lease sera renovado na proxima etapa.
            self.rate_limited_log("Relato de etapa adiado: " + str(error))

    def step(self, job: dict, key: str, action) -> str:
        job_id = job["id"]
        self.report(job_id, key, "running", None)
        try:
            detail = action() or "Concluido."
        except ProvisionerError as error:
            self.report(job_id, key, "failed", str(error)[:200])
            raise
        self.report(job_id, key, "done", str(detail)[:200])
        return detail

    def finish(self, job: dict, ok: bool, error: str | None = None, retryable: bool = False) -> None:
        for attempt in range(3):
            try:
                self.api.call({"action": "finish", "job_id": job["id"], "ok": ok, "error": error, "retryable": retryable})
                return
            except ProvisionerError as failure:
                if attempt == 2:
                    # O lease vence e o servidor recupera o job; o estado local ja e idempotente.
                    self.rate_limited_log("Conclusao nao confirmada: " + str(failure))
                    return
                self.sleep(2 + attempt * 3)

    def execute(self, job: dict) -> None:
        kind = job.get("kind")
        try:
            if kind not in JOB_KINDS:
                raise ProvisionerError("Operacao desconhecida.")
            org = canonical_org(job.get("organization_id"))
            if not isinstance(job.get("id"), str) or not UUID_RE.match(job["id"]):
                raise ProvisionerError("Operacao invalida.")
        except ProvisionerError as error:
            if isinstance(job.get("id"), str):
                self.finish(job, False, str(error), False)
            return
        if org == legacy_organization(self.tenant_root):
            # A central principal usa a unit sem sufixo: criar um perfil para ela duplicaria o agente.
            if kind != "validate":
                self.finish(job, False, "A central principal desta VPS e gerenciada fora deste fluxo; somente a validacao e aceita.", False)
                return
            job = {**job, "is_platform": True}
        log("Operacao " + kind + " iniciada (" + org[:8] + ", tentativa " + str(job.get("attempt")) + ")")
        handlers = {"provision": self.job_provision, "restart": self.job_restart, "validate": self.job_validate,
                    "suspend": self.job_suspend, "resume": self.job_resume, "revoke": self.job_revoke,
                    "rotate_key": self.job_rotate, "update_agent": self.job_update}
        try:
            handlers[kind](job, org)
            self.finish(job, True)
            log("Operacao " + kind + " concluida (" + org[:8] + ")")
        except ProvisionerError as error:
            self.finish(job, False, str(error), error.retryable)
            log("Operacao " + kind + " falhou (" + org[:8] + "): " + str(error))
        except Exception as error:  # nunca derruba o processo nem vaza detalhes
            self.finish(job, False, "Falha inesperada na VPS.", True)
            log("Operacao " + kind + " falhou com " + type(error).__name__)

    # -- utilitarios de estado real ---------------------------------------
    def unit_state(self, org: str) -> tuple[bool, bool]:
        _, enabled = self.runner.run(["systemctl", "is-enabled", unit_name(org)], check=False)
        _, active = self.runner.run(["systemctl", "is-active", unit_name(org)], check=False)
        return enabled.strip() == "enabled", active.strip() == "active"

    def active_calls(self) -> int:
        _, output = self.runner.run(["asterisk", "-rx", "core show channels count"], timeout=15)
        return parse_active_channels(output)

    def profile_ready(self, org: str) -> bool:
        base = tenant_dir(org, self.tenant_root)
        return all((base / name).is_file() for name in ("private.pem", "public.key"))

    def backup_asterisk(self, job_id: str) -> tuple[Path, dict]:
        stamp = time.strftime("%Y%m%d-%H%M%S") + "-" + job_id[:8]
        target = self.state_dir / "backups" / stamp
        target.mkdir(parents=True, exist_ok=True, mode=0o700)
        hashes = {}
        for path in self.asterisk_files:
            if path.is_file():
                write_atomic(target / path.name, path.read_bytes())
                hashes[path.name] = hashlib.sha256(path.read_bytes()).hexdigest()
        folder = self.state_dir / "backups"
        for old in sorted(folder.iterdir())[:-MAX_BACKUPS]:
            shutil.rmtree(old, ignore_errors=True)  # limita crescimento em disco
        return target, hashes

    def wait_no_calls(self, job: dict, step: str) -> None:
        deadline = self.monotonic() + CALL_WAIT_SECONDS
        last_report = 0.0
        while True:
            count = self.active_calls()
            if count == 0:
                return
            if self.monotonic() >= deadline:
                raise ProvisionerError("Ha chamadas em andamento; a ativacao sera repetida sem interrompe-las.", retryable=True)
            if self.monotonic() - last_report >= 30:
                self.report(job["id"], step, "running", "Aguardando as chamadas em andamento terminarem (" + str(count) + ").")
                last_report = self.monotonic()
            self.sleep(5)

    def wait_agent_ready(self, job: dict, timeout: int = READY_WAIT_SECONDS) -> None:
        deadline = self.monotonic() + timeout
        self.sleep(6)
        while True:
            reply = self.api.call({"action": "agent_ready", "job_id": job["id"]})
            if reply.get("ready") is True:
                return
            if self.monotonic() >= deadline:
                raise ProvisionerError("O agente da empresa nao confirmou comunicacao a tempo.", retryable=True)
            self.sleep(8)

    def agent_cmd(self, org: str, action: str, *extra: str) -> str:
        argv = ["python3", str(self.agent_script), "--profile", org, action, *extra]
        # O Runner real valida esta linha contra a allowlist (caminho do agente fixo, UUID canonico).
        _, output = self.runner.run(argv, timeout=180)
        return output

    # -- jobs --------------------------------------------------------------
    def job_provision(self, job: dict, org: str) -> None:
        if job.get("is_platform"):
            raise ProvisionerError("A central da plataforma usa o perfil legado e nao e provisionada aqui.")
        params = job.get("params") if isinstance(job.get("params"), dict) else {}
        base = tenant_dir(org, self.tenant_root)
        context: dict = {"unit_new": False, "include_changed": False, "routes_done": False}
        job_id = job["id"]

        def prepare() -> str:
            if not self.agent_script.is_file() or not self.unit_template.is_file():
                raise ProvisionerError("A instalacao do agente central esta incompleta na VPS.")
            self.runner.run(["asterisk", "-rx", "core show version"], timeout=15)
            if shutil.disk_usage("/").free < 500 * 1024 * 1024:
                raise ProvisionerError("Espaco em disco insuficiente na VPS.")
            existing = base / "agent.json"
            if existing.is_file() and not params.get("fresh_key"):
                try:
                    local_agent = json.loads(existing.read_text()).get("agent_id")
                except (OSError, ValueError):
                    local_agent = None
                if job.get("agent_id") and local_agent and local_agent != job.get("agent_id"):
                    raise ProvisionerError("Ja existe um perfil com outra identidade; ele nao sera sobrescrito.")
            context["backup"], context["hashes"] = self.backup_asterisk(job_id)
            return "Configuracoes salvas e VPS pronta."

        def profile() -> str:
            if params.get("fresh_key") and base.exists():
                archive = base / "archive" / time.strftime("%Y%m%d-%H%M%S")
                archive.mkdir(parents=True, exist_ok=True, mode=0o700)
                for name in ("private.pem", "public.key", "agent.json"):
                    if (base / name).exists():
                        os.replace(base / name, archive / name)
            _, running = self.unit_state(org)
            if running:
                return "Perfil ja existente e em execucao; mantido sem alteracoes."
            # Tentativa anterior interrompida: chaves/arquivo do perfil sem o registro (agent.json) concluido.
            # `init` e idempotente e retoma sem refazer o que ja existe (e sem trocar uma identidade registrada).
            resumed = not (base / "agent.json").is_file() and any((base / name).exists() for name in ("private.pem", "public.key"))
            if resumed:
                log("Perfil parcial encontrado (" + org[:8] + "); retomando sem recriar o que ja existe")
            main = self.asterisk_files[0]
            before = main.read_bytes() if main.is_file() else b""
            # `init` e idempotente: so cria o que falta (chave, arquivo do perfil, include).
            self.agent_cmd(org, "init")
            after = main.read_bytes() if main.is_file() else b""
            context["include_changed"] = after != before
            context["after_init_hash"] = hashlib.sha256(after).hexdigest()
            if not self.profile_ready(org):
                raise ProvisionerError("O perfil nao foi criado corretamente.")
            if resumed:
                return "Perfil parcial de uma tentativa anterior retomado e concluido."
            return "Perfil e chaves criados na VPS." if context["include_changed"] or not self.routes_loaded(org) else "Perfil existente verificado."

        def secure() -> str:
            public = (base / "public.key").read_text().strip()
            if not PUBLIC_KEY_RE.match(public):
                raise ProvisionerError("Chave publica local invalida.")
            reply = self.api.call({"action": "register_agent", "job_id": job_id, "public_key": public})
            agent_id = reply.get("agent_id")
            if not isinstance(agent_id, str) or not UUID_RE.match(agent_id):
                raise ProvisionerError("A autorizacao da chave nao foi confirmada.", retryable=True)
            self.agent_cmd(org, "configure", agent_id, org)
            return "Chave autorizada; a chave privada permanece na VPS."

        def services() -> str:
            if self.routes_loaded(org):
                context["routes_done"] = True
            else:
                self.wait_no_calls(job, "services")
                self.agent_cmd(org, "internal-routes")
                context["routes_done"] = True
            enabled, active = self.unit_state(org)
            if not (enabled and active):
                context["unit_new"] = not enabled
                self.runner.run(["systemctl", "enable", "--now", unit_name(org)])
            return "Rotas carregadas e servico da central em execucao."

        def validate() -> str:
            enabled, active = self.unit_state(org)
            if not (enabled and active):
                raise ProvisionerError("O servico da central nao ficou ativo.", retryable=True)
            if not self.routes_loaded(org):
                raise ProvisionerError("O Asterisk nao carregou as rotas da empresa.", retryable=True)
            self.wait_agent_ready(job)
            return "Comunicacao confirmada com o CRM e o Asterisk."

        try:
            self.step(job, "prepare", prepare)
            self.step(job, "profile", profile)
            self.step(job, "secure_channel", secure)
            self.step(job, "services", services)
            self.step(job, "validate", validate)
            self.report(job_id, "activated", "done", "Central ativada.")
        except Exception:
            self.rollback_provision(org, context)
            raise

    def routes_loaded(self, org: str) -> bool:
        _, output = self.runner.run(["asterisk", "-rx", "dialplan show " + context_name(org)], timeout=15, check=False)
        return "There is no existence" not in output and context_name(org) in output

    def rollback_provision(self, org: str, context: dict) -> None:
        """Reversao segura: para somente o servico NOVO desta empresa e reverte o include se nada o carregou."""
        try:
            if context.get("unit_new"):
                self.runner.run(["systemctl", "disable", "--now", unit_name(org)], check=False)
            backup = context.get("backup")
            if context.get("include_changed") and not context.get("routes_done") and backup:
                main = self.asterisk_files[0]
                saved = backup / main.name
                # So restaura se o arquivo continua exatamente como o `init` desta tentativa o deixou,
                # isto e, ninguem mais o alterou nesse intervalo.
                if saved.is_file() and main.is_file() and context.get("after_init_hash") == hashlib.sha256(main.read_bytes()).hexdigest():
                    write_like(main, saved.read_bytes())
                    log("Reversao: include do perfil removido do pjsip.conf (" + org[:8] + ")")
        except (ProvisionerError, OSError) as error:
            log("Reversao parcial: " + str(error))

    def job_restart(self, job: dict, org: str) -> None:
        if job.get("is_platform"):
            self.step(job, "run", lambda: self.restart_legacy())
        else:
            self.ensure_profile_exists(org)
            self.step(job, "run", lambda: self.restart_unit(org))
        self.step(job, "validate", lambda: self.validate_running(job, org))

    def restart_legacy(self) -> str:
        raise ProvisionerError("O perfil legado da plataforma nao e reiniciado por este fluxo.")

    def ensure_profile_exists(self, org: str) -> None:
        if not (tenant_dir(org, self.tenant_root) / "agent.json").is_file():
            raise ProvisionerError("Perfil da empresa nao encontrado na VPS.")

    def restart_unit(self, org: str) -> str:
        # Apenas o servico desta empresa; o Asterisk e as demais centrais nao sao tocados.
        self.runner.run(["systemctl", "restart", unit_name(org)])
        return "Servico da empresa reiniciado."

    def validate_running(self, job: dict, org: str) -> str:
        if job.get("is_platform"):
            _, state = self.runner.run(["systemctl", "is-active", LEGACY_UNIT], check=False)
            if state.strip() != "active":
                raise ProvisionerError("O agente legado da plataforma nao esta ativo.")
            return "Agente legado ativo."
        enabled, active = self.unit_state(org)
        if not active:
            raise ProvisionerError("O servico da central nao esta ativo.", retryable=True)
        if job.get("kind") in ("restart", "validate", "update_agent", "rotate_key"):
            if not self.routes_loaded(org):
                raise ProvisionerError("O Asterisk nao possui as rotas da empresa.")
            self.wait_agent_ready(job)
        return "Conexao validada."

    def job_validate(self, job: dict, org: str) -> None:
        self.step(job, "run", lambda: "Verificando o estado real da central.")
        self.step(job, "validate", lambda: self.validate_running(job, org))

    def job_suspend(self, job: dict, org: str) -> None:
        self.ensure_profile_exists(org)
        def stop() -> str:
            self.runner.run(["systemctl", "disable", "--now", unit_name(org)])
            return "Servico da empresa parado; as demais centrais seguem ativas."
        self.step(job, "run", stop)
        self.step(job, "validate", lambda: self.expect_stopped(org))

    def expect_stopped(self, org: str) -> str:
        _, active = self.unit_state(org)
        if active:
            raise ProvisionerError("O servico continuou ativo.", retryable=True)
        return "Confirmado: servico parado."

    def job_resume(self, job: dict, org: str) -> None:
        self.ensure_profile_exists(org)
        def start() -> str:
            self.runner.run(["systemctl", "enable", "--now", unit_name(org)])
            return "Servico da empresa iniciado."
        self.step(job, "run", start)
        def check() -> str:
            _, active = self.unit_state(org)
            if not active:
                raise ProvisionerError("O servico nao ficou ativo.", retryable=True)
            return "Servico ativo."
        self.step(job, "validate", check)

    def job_revoke(self, job: dict, org: str) -> None:
        def revoke() -> str:
            base = tenant_dir(org, self.tenant_root)
            if base.exists():
                self.runner.run(["systemctl", "disable", "--now", unit_name(org)], check=False)
                archive = base / "revoked" / time.strftime("%Y%m%d-%H%M%S")
                archive.mkdir(parents=True, exist_ok=True, mode=0o700)
                for name in ("private.pem", "agent.json"):
                    if (base / name).exists():
                        os.replace(base / name, archive / name)  # a chave revogada nunca volta a assinar
            return "Servico parado e identidade local arquivada."
        self.step(job, "run", revoke)
        self.step(job, "validate", lambda: self.expect_stopped(org))

    def job_rotate(self, job: dict, org: str) -> None:
        base = tenant_dir(org, self.tenant_root)
        self.ensure_profile_exists(org)
        next_key, previous = base / "private.pem.next", base / "private.pem.prev"
        def rotate() -> str:
            public = generate_keypair(self.runner, next_key)
            self.api.call({"action": "stage_agent_key", "job_id": job["id"], "public_key": public})
            # Troca atomica: a ponte aceita a chave antiga ate a primeira assinatura da nova.
            shutil.copy2(base / "private.pem", previous)
            os.replace(next_key, base / "private.pem")
            write_atomic(base / "public.key", (public + "\n").encode())
            self.runner.run(["systemctl", "restart", unit_name(org)])
            return "Chave nova gerada na VPS e servico reiniciado."
        self.step(job, "run", rotate)
        try:
            self.step(job, "validate", lambda: self.validate_running(job, org))
        except ProvisionerError:
            if previous.exists():  # volta para a chave anterior, ainda valida no CRM
                os.replace(previous, base / "private.pem")
                self.runner.run(["systemctl", "restart", unit_name(org)], check=False)
            raise
        previous.unlink(missing_ok=True)

    def job_update(self, job: dict, org: str) -> None:
        self.ensure_profile_exists(org)
        def reload() -> str:
            if not self.agent_script.is_file():
                raise ProvisionerError("O pacote do agente nao esta instalado na VPS.")
            self.runner.run(["systemctl", "restart", unit_name(org)])
            return "Agente reiniciado com a versao " + self.agent_version() + "."
        self.step(job, "run", reload)
        self.step(job, "validate", lambda: self.validate_running(job, org))


# ---------------------------------------------------------------------------
# Execucao e CLI
# ---------------------------------------------------------------------------
def require_root() -> None:
    if os.geteuid() != 0:
        raise ProvisionerError("Execute como root na VPS.")


def enroll(token: str, runner=None, api_url: str = URL, config_dir: Path = CONFIG_DIR, state_dir: Path = STATE_DIR, opener=urllib.request.urlopen) -> str:
    runner = runner or Runner()
    if not re.match(r"^uwpv1_[a-f0-9]{64}$", token):
        raise ProvisionerError("Token de instalacao invalido.")
    config_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    state_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    private = config_dir / "private.pem"
    if private.exists():
        raise ProvisionerError("Esta VPS ja possui identidade. Para recadastrar, arquive a chave anterior.")
    public = generate_keypair(runner, private)
    api = Api(runner, config_dir, state_dir, api_url, opener)
    body = json.dumps({"action": "enroll", "token": token, "public_key": public, "agent_version": VERSION},
                      separators=(",", ":"), ensure_ascii=True).encode()
    stamp = str(int(time.time() * 1000))
    signature = api.sign(stamp.encode() + b"\n0\n" + body)
    request = urllib.request.Request(api_url, body, method="POST", headers={
        "Content-Type": "application/json", "X-Pbx-Time": stamp, "X-Pbx-Sequence": "0", "X-Pbx-Signature": signature,
        "User-Agent": "union-pbx-provisioner/" + VERSION})
    try:
        with opener(request, timeout=20) as response:
            reply = json.load(response)
    except urllib.error.HTTPError as error:
        private.unlink(missing_ok=True)
        raise ProvisionerError("Cadastro recusado (HTTP " + str(error.code) + "). Gere um novo token no CRM.") from None
    except (urllib.error.URLError, OSError, ValueError):
        private.unlink(missing_ok=True)
        raise ProvisionerError("Nao foi possivel contatar o CRM.") from None
    vps_id = reply.get("vps_id")
    if reply.get("accepted") is not True or not isinstance(vps_id, str) or not UUID_RE.match(vps_id):
        private.unlink(missing_ok=True)
        raise ProvisionerError("Cadastro nao confirmado.")
    write_atomic(config_dir / "public.key", (public + "\n").encode())
    write_atomic(config_dir / "vps.json", json.dumps({"vps_id": vps_id, "url": api_url}).encode())
    return vps_id


def run_forever() -> int:
    require_root()
    from process_lock import exclusive
    runner = Runner()
    api = Api(runner)
    sampler = Sampler(runner)
    provisioner = Provisioner(api, runner, sampler)
    failures = 0
    with exclusive(STATE_DIR / "instance.lock"):
        log("Provisionador " + VERSION + " iniciado")
        while True:
            try:
                wait = provisioner.poll_once()
                failures = 0
            except ProvisionerError as error:
                failures += 1
                provisioner.rate_limited_log("Ciclo adiado: " + str(error))
                wait = min(5 * (2 ** min(failures, 5)), 120)
            except Exception as error:
                failures += 1
                provisioner.rate_limited_log("Ciclo adiado: " + type(error).__name__)
                wait = min(5 * (2 ** min(failures, 5)), 120)
            time.sleep(wait * random.uniform(0.9, 1.1))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Provisionador central Union PABX")
    actions = parser.add_subparsers(dest="action", required=True)
    cadastro = actions.add_parser("enroll")
    cadastro.add_argument("--token-stdin", action="store_true", help="le o token da entrada padrao")
    actions.add_parser("run")
    actions.add_parser("once")
    actions.add_parser("status")
    args = parser.parse_args(argv)
    try:
        if args.action == "status":
            print(json.dumps({"version": VERSION, "enrolled": (CONFIG_DIR / "vps.json").is_file(),
                              "tenants": Sampler(Runner()).tenants()}))
            return 0
        require_root()
        if args.action == "enroll":
            token = sys.stdin.readline().strip() if args.token_stdin else ""
            vps_id = enroll(token)
            print("VPS cadastrada no CRM. Identificacao: " + vps_id)
        elif args.action == "once":
            runner = Runner()
            print("Proxima consulta em " + str(Provisioner(Api(runner), runner, Sampler(runner)).poll_once()) + " s")
        else:
            return run_forever()
    except ProvisionerError as error:
        print("Erro: " + str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
