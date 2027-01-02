#!/usr/bin/env python3
"""Union PABX signed outbound agent. Python stdlib + OpenSSL 3, no inbound port."""
import argparse
import base64
import grp
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import urllib.request
import urllib.error
import uuid
from contextlib import contextmanager

URL = "https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/union-pbx-agent"
CONFIG_DIR = Path("/etc/union-pbx-agent")
STATE_DIR = Path("/var/lib/union-pbx-agent")
SIP_DIR = Path("/etc/asterisk/pjsip.d")
PJSIP_FILE = Path("/etc/asterisk/pjsip.conf")
MASTER_FILE = SIP_DIR / "union-managed.conf"
INCLUDE = '#include "pjsip.d/union-managed.conf"'
DIALPLAN_MAIN = Path("/etc/asterisk/extensions.conf")
DIALPLAN_BROWSER = Path("/etc/asterisk/extensions.d/union-browser.conf")
DIALPLAN_MANAGED = Path("/etc/asterisk/extensions.d/union-internal-managed.conf")
DIALPLAN_FILE_INCLUDE = '#include "extensions.d/union-internal-managed.conf"'
DIALPLAN_CONTEXT = "union-pbx-local-extensions"
DIALPLAN_CONTEXT_INCLUDE = "include => union-pbx-local-extensions"
QUEUE_MAIN = Path("/etc/asterisk/queues.conf")
QUEUE_DIR = Path("/etc/asterisk/queues.d")
QUEUE_FILE = QUEUE_DIR / "union-managed-queues.conf"
QUEUE_MAIN_INCLUDE = '#include "queues.d/union-managed-queues.conf"'
QUEUE_TEST_FILE = Path("/etc/asterisk/extensions.d/union-queue-tests.conf")
QUEUE_TEST_INCLUDE = '#include "extensions.d/union-queue-tests.conf"'
QUEUE_TEST_CONTEXT = "union-pbx-queue-tests"
QUEUE_TEST_CONTEXT_INCLUDE = "include => union-pbx-queue-tests"
QUEUE_STATE_DIR = STATE_DIR / "queues"
QUEUE_STRATEGIES = {"ringall", "rrmemory", "linear"}

PRIVATE_KEY = CONFIG_DIR / "private.pem"
PUBLIC_KEY = CONFIG_DIR / "public.key"
AGENT_CONFIG = CONFIG_DIR / "agent.json"
SEQUENCE_FILE = STATE_DIR / "sequence"
ENDPOINT_RE = re.compile(r"^uw-[a-f0-9]{32}$")
PASSWORD_RE = re.compile(r"^[A-Za-z0-9_-]{35,100}$")
REVISION_RE = re.compile(r"^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$")
PROFILE_ID = None
OPERATION_LOCK = Path('/var/lib/union-pbx-agent/asterisk-config.lock')
BACKUP_DIR = Path('/var/lib/union-pbx-agent/config-backups')
# Backups dos arquivos do Asterisk feitos pelo agente. Ficam dentro de /var/lib/union-pbx-agent (gravavel nas
# duas units do systemd, que usam ProtectHome/ProtectSystem=strict), nunca em /root. Compartilhado por todos os
# perfis: nao depende do perfil selecionado.
LOCAL_BACKUP_DIR = Path('/var/lib/union-pbx-agent/backups')
LOCAL_BACKUP_KEEP = 100
LOCAL_MANAGER_CONFIG = Path('/etc/union-pbx-agent/local-manager.json')
TENANT_CONFIG_ROOT = Path('/etc/union-pbx-agent/tenants')

class AgentError(Exception):
    pass

class Busy(AgentError):
    pass

class OperationLockBusy(Busy):
    """Only local lock contention; not a failed isolation check."""


def runtime_api():
    # Also works when operator tools load this worker under an isolated module
    # name, without requiring a second instance or altering global namespaces.
    from types import SimpleNamespace
    return SimpleNamespace(**globals())


def flow_support():
    try:
        import flow_runtime
        return flow_runtime
    except ImportError:
        suffix=uuid.UUID(PROFILE_ID).hex if PROFILE_ID else 'union'
        if (DIALPLAN_MANAGED.parent/('union-call-flows-'+suffix+'.conf')).exists() or any((STATE_DIR/'flows').glob('*.json')):
            raise AgentError('Reinstale o pacote completo de fluxos antes de modificar as rotas.') from None
        # An older partial installation can still serve existing phone features;
        # it never advertises or receives flow commands.
        return None


def trunk_support():
    if PROFILE_ID is None:return None  # The manual Union/FVX path is unchanged.
    try:
        import sip_trunk_runtime
        return sip_trunk_runtime
    except ImportError:
        suffix=uuid.UUID(PROFILE_ID).hex
        if ((STATE_DIR/'sip-trunks.json').exists() or
            (SIP_DIR/('uw-trunks-'+suffix+'.conf')).exists() or
            (DIALPLAN_MANAGED.parent/('uw-trunks-'+suffix+'.conf')).exists()):
            raise AgentError('Reinstale o pacote completo de troncos antes de modificar as rotas.') from None
        return None


def recording_support():
    try:
        import recording_runtime
        return recording_runtime
    except ImportError:
        if any((STATE_DIR/name).exists() for name in ('recordings-runtime.json','recordings.json')):
            raise AgentError('Reinstale o pacote completo de gravacoes antes de modificar as rotas.') from None
        return None


def legacy_trunk_support():
    if PROFILE_ID is not None:return None
    try:
        import legacy_trunks
        return legacy_trunks
    except ImportError:
        if (STATE_DIR/'legacy-trunks-runtime.json').exists():
            raise AgentError('Reinstale o pacote completo de controle do tronco existente.') from None
        return None


def call_mode_support():
    try:
        import call_mode_runtime
        return call_mode_runtime
    except ImportError:
        if (STATE_DIR/'call-modes.json').exists():
            raise AgentError('Reinstale o pacote de permissoes dos ramais.') from None
        return None


def universal_support():
    try:
        import universal_telephony_runtime
        return universal_telephony_runtime
    except ImportError:
        if (STATE_DIR/'universal-telephony.json').exists():
            raise AgentError('Reinstale o pacote universal antes de alterar a telefonia.') from None
        return None


def universal_report_state(report):
    value=json.loads(json.dumps(report))
    for row in value.get('observed',{}).get('connections',[]):
        row.pop('checked_at',None)
    return value


def universal_capabilities(capabilities,config):
    if capabilities['protocol_version'] not in (2,3):return None
    try:
        runtime=universal_support()
        if runtime is None:return None
        features=runtime.capability(runtime_api(),config['organization_id'])
        capabilities['features'].extend(features)
        if 'universal_telephony_v1' in features:
            pending=runtime.report(runtime_api())
            applied=runtime.applied_state(runtime_api())
            if type(applied.get('revision')) is int and applied['revision']>0 and applied.get('hash') is not None:
                capabilities['universal_revision']=applied['revision']
                capabilities['universal_hash']=applied['hash']
            if type(pending.get('revision')) is int and pending['revision']>0 and pending.get('status') in ('applied','failed'):
                if _should_send_report('universal',universal_report_state(pending),60):
                    try:
                        refresh=getattr(runtime,'fresh_report',None)
                        if callable(refresh):
                            with operation_lock():pending=refresh(runtime_api())
                        capabilities['universal_report']=pending
                    except Exception:
                        # Omit stale observations without losing snapshot/lease
                        # polling. Never re-date cached registration observations.
                        pass
        return runtime
    except Exception:return None


def universal_apply_bundle(bundle,snapshot):
    from universal_runtime_adapter import apply_bundle
    return apply_bundle(runtime_api(),bundle,snapshot)


def universal_verify_bundle(bundle,snapshot):
    from universal_runtime_adapter import verify_bundle
    return verify_bundle(runtime_api(),bundle,snapshot)


def universal_observe(org,snapshot=None):
    from universal_runtime_adapter import observe
    return observe(runtime_api(),org,snapshot)


def universal_observe_operational(org,snapshot):
    from universal_runtime_adapter import observe
    return observe(runtime_api(),org,snapshot,operational=True)


def universal_observe_capacity(org,snapshot):
    from universal_runtime_adapter import observe
    return observe(runtime_api(),org,snapshot,operational='capacity')


def universal_context_bindings(snapshot):
    from universal_runtime_adapter import context_bindings
    return context_bindings(runtime_api(),snapshot)


def universal_transports():
    from universal_runtime_adapter import transports
    return transports(runtime_api())


def universal_legacy_coverage(org):
    from universal_runtime_adapter import legacy_coverage
    return legacy_coverage(runtime_api(),org)


def universal_claimed_identities(org):
    from universal_runtime_adapter import claimed_identities
    return claimed_identities(runtime_api(),org)


def universal_claimed_networks(org):
    from universal_runtime_adapter import claimed_networks
    return claimed_networks(runtime_api(),org)


def universal_renew_lease(org,expiry):
    from universal_runtime_adapter import renew_lease
    return renew_lease(runtime_api(),org,expiry)


@contextmanager
def operation_lock():
    from process_lock import exclusive, LockBusy
    try:
        with exclusive(OPERATION_LOCK):
            yield
    except LockBusy as exc:
        raise OperationLockBusy(str(exc)) from None


def guarded_reload(command_name):
    assert_no_calls()
    return asterisk(command_name)


def select_profile(profile_id):
    global PROFILE_ID,CONFIG_DIR,STATE_DIR,MASTER_FILE,INCLUDE,PRIVATE_KEY,PUBLIC_KEY,AGENT_CONFIG,SEQUENCE_FILE
    global DIALPLAN_MANAGED,DIALPLAN_FILE_INCLUDE,DIALPLAN_CONTEXT,DIALPLAN_CONTEXT_INCLUDE
    global QUEUE_FILE,QUEUE_MAIN_INCLUDE,QUEUE_TEST_FILE,QUEUE_TEST_INCLUDE,QUEUE_TEST_CONTEXT,QUEUE_TEST_CONTEXT_INCLUDE,QUEUE_STATE_DIR
    if PROFILE_ID is not None and profile_id!=PROFILE_ID:
        raise AgentError('Um processo nao pode trocar de perfil de organizacao.')
    try:
        from tenant_profile import profile_paths
        profile=profile_paths(profile_id)
    except (ValueError,ImportError):
        raise AgentError('Modulo ou identidade do perfil indisponivel.') from None
    PROFILE_ID=profile.organization_id
    CONFIG_DIR,STATE_DIR=profile.config_dir,profile.state_dir
    MASTER_FILE,INCLUDE=profile.master_file,profile.pjsip_include
    PRIVATE_KEY,PUBLIC_KEY=CONFIG_DIR/'private.pem',CONFIG_DIR/'public.key'
    AGENT_CONFIG,SEQUENCE_FILE=CONFIG_DIR/'agent.json',STATE_DIR/'sequence'
    DIALPLAN_MANAGED,DIALPLAN_FILE_INCLUDE=profile.dialplan_file,profile.dialplan_include
    DIALPLAN_CONTEXT=profile.context
    DIALPLAN_CONTEXT_INCLUDE='include => '+profile.context
    QUEUE_FILE,QUEUE_MAIN_INCLUDE=profile.queue_file,profile.queue_include
    QUEUE_TEST_FILE,QUEUE_TEST_INCLUDE=profile.queue_routes_file,profile.queue_routes_include
    QUEUE_TEST_CONTEXT=profile.queue_context
    QUEUE_TEST_CONTEXT_INCLUDE='include => '+profile.queue_context
    QUEUE_STATE_DIR=STATE_DIR/'queues'


def resolve_organization(value,pending_ok=False):
    """Onde vive a central de uma organizacao nesta VPS: None = configuracao principal (agent.json,
    central da plataforma); o proprio UUID = perfil isolado em tenants/<uuid>. Unico ponto de resolucao
    para quem opera por organizacao. `pending_ok` aceita um perfil isolado ainda sem agent.json."""
    try:
        if str(uuid.UUID(value))!=value:raise ValueError()
    except (ValueError,AttributeError,TypeError):
        raise AgentError('O perfil exige um UUID canonico de organizacao.') from None
    def owner(path):
        if path.is_symlink():raise AgentError('Configuracao de perfil insegura.')
        if not path.is_file():return None
        try:return json.loads(path.read_text()).get('organization_id')
        except (OSError,ValueError,AttributeError):
            raise AgentError('Configuracao de perfil ilegivel.') from None
    principal=owner(TENANT_CONFIG_ROOT.parent/'agent.json')
    isolated=owner(TENANT_CONFIG_ROOT/value/'agent.json')
    if isolated is not None and principal==value:
        raise AgentError('Organizacao configurada duas vezes nesta VPS; corrija antes de continuar.')
    if principal==value:return None
    if isolated==value:return value
    if isolated is not None:raise AgentError('A configuracao do perfil pertence a outra organizacao.')
    if pending_ok:return value
    raise AgentError('Esta organizacao nao tem central configurada nesta VPS.')


def select_organization(value,pending_ok=False):
    profile=resolve_organization(value,pending_ok)
    if profile is not None:select_profile(profile)
    return profile


def validate_profile_config(config):
    if not isinstance(config,dict) or (PROFILE_ID is not None and config.get('organization_id')!=PROFILE_ID):
        raise AgentError('A configuracao nao pertence ao perfil selecionado.')


def validate_local_owner(state):
    if PROFILE_ID is not None and state.get('organization_id')!=PROFILE_ID:
        raise AgentError('Estado local de outra organizacao bloqueado neste perfil.')

def require_root():
    if os.geteuid() != 0:
        raise AgentError("Execute o agente como root na VPS.")

_PEM_RE = re.compile(r"-----BEGIN [A-Z ]*-----.*?(?:-----END [A-Z ]*-----|\Z)", re.S)
_SECRET_ASSIGN_RE = re.compile(
    r"(?i)\b(password|passwd|secret|token|api[-_ ]?key|apikey|authorization|bearer|credential|md5_cred|auth_token|signature)s?\b"
    r"(\s*[=:]\s*|\s+)(\"[^\"]*\"|'[^']*'|\S+)")
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*")
_OPAQUE_RE = re.compile(r"[A-Za-z0-9+_=-]{32,}")
_SAFE_IDENTIFIER_RE = re.compile(
    r"^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|uw-[0-9a-f]{32}|uwi-[0-9a-f]{32})$")
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]|\x1b\[[0-9;]*[A-Za-z]")

def sanitize_diagnostic(text, limit=200, lines=1):
    """Resume a saida de um comando para log/erro sem segredos (chaves, senhas, tokens, assinaturas)."""
    if isinstance(text, bytes):
        text = text.decode("utf-8", "replace")
    text = _CONTROL_RE.sub("", str(text or ""))
    text = _PEM_RE.sub("[chave removida]", text)
    text = _JWT_RE.sub("[token removido]", text)
    text = _SECRET_ASSIGN_RE.sub(lambda found: found.group(1) + "=[removido]", text)
    text = _OPAQUE_RE.sub(lambda found: found.group(0) if _SAFE_IDENTIFIER_RE.match(found.group(0)) else "[removido]", text)
    kept = [line.strip() for line in text.splitlines() if line.strip()][-max(lines, 1):]
    return " | ".join(kept)[-limit:]

def command(*args, input_data=None):
    result = subprocess.run(args, input=input_data, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, check=False, timeout=20)
    if result.returncode != 0:
        detail = sanitize_diagnostic(result.stderr, 160)
        raise AgentError("Falha no comando permitido: " + str(args[0:2]) + (" (" + detail + ")" if detail else ""))
    return result.stdout

def write_atomic(path, content, mode=0o600, gid=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name("." + path.name + "." + secrets.token_hex(6))
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        if gid is not None:
            # Main files may be 0600 owned by the Asterisk service account.
            # Preserve their owner before rename so reload can still read them.
            owner=path.stat().st_uid if path.exists() else 0
            os.chown(temporary, owner, gid)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()

def ensure_local_backup_dir():
    """Garante o diretorio de backups (0700) e confirma que ele aceita escrita antes de qualquer alteracao."""
    directory = LOCAL_BACKUP_DIR
    try:
        if directory.is_symlink():
            raise AgentError("O diretorio de backups nao pode ser um link simbolico: " + str(directory))
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(directory, 0o700)
        probe = directory / (".escrita-" + secrets.token_hex(6))
        os.close(os.open(probe, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
        probe.unlink()
    except OSError as error:
        raise AgentError("Nao foi possivel gravar backups em " + str(directory) + ": "
                         + (error.strerror or type(error).__name__)) from None
    return directory

_BACKUP_NAME_RE = re.compile(r"^(?P<group>.+)-\d{8}-\d{6}(?:-[0-9a-f]{8})?$")

def save_local_backup(name, content):
    """Grava um backup em LOCAL_BACKUP_DIR (0700, arquivo 0600) e limita o acumulo por tipo de arquivo."""
    directory = ensure_local_backup_dir()
    if "/" in name or name.startswith("."):
        raise AgentError("Nome de backup invalido.")
    try:
        write_atomic(directory / name, content, 0o600)
    except OSError as error:
        raise AgentError("Nao foi possivel gravar o backup " + name + ": " + (error.strerror or type(error).__name__)) from None
    found = _BACKUP_NAME_RE.match(name)
    if found:
        siblings = sorted(path for path in directory.iterdir()
                          if path.is_file() and not path.is_symlink()
                          and (match := _BACKUP_NAME_RE.match(path.name)) and match.group("group") == found.group("group"))
        for old in siblings[:-LOCAL_BACKUP_KEEP]:
            try:
                old.unlink()
            except OSError:
                pass
    return directory / name

def json_bytes(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()

def generate_private_key():
    """Gera a chave Ed25519 em arquivo temporario e so entao a publica no lugar (nunca fica chave pela metade)."""
    temporary = PRIVATE_KEY.with_name("." + PRIVATE_KEY.name + "." + secrets.token_hex(6))
    try:
        command("openssl", "genpkey", "-algorithm", "ED25519", "-out", str(temporary))
        os.chmod(temporary, 0o600)
        os.replace(temporary, PRIVATE_KEY)
    finally:
        if temporary.exists():
            temporary.unlink()

def init():
    require_root()
    CONFIG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    STATE_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    (STATE_DIR / "extensions").mkdir(parents=True, exist_ok=True, mode=0o700)
    for path in (CONFIG_DIR, STATE_DIR, STATE_DIR / "extensions"):
        os.chmod(path, 0o700)
    if not PJSIP_FILE.exists():
        raise AgentError("pjsip.conf não encontrado.")
    # Falha antes de criar qualquer chave ou arquivo se o local de backups nao aceitar escrita.
    ensure_local_backup_dir()
    if not PRIVATE_KEY.exists():
        generate_private_key()
    try:
        der = command("openssl", "pkey", "-in", str(PRIVATE_KEY), "-pubout", "-outform", "DER")
    except AgentError:
        # Chave truncada por uma interrupcao: so e refeita se este perfil nunca foi registrado.
        # Um perfil ja configurado (agent.json) jamais troca de identidade por aqui.
        if AGENT_CONFIG.exists():
            raise
        invalid = PRIVATE_KEY.with_name(PRIVATE_KEY.name + ".invalida-" + time.strftime("%Y%m%d-%H%M%S"))
        os.replace(PRIVATE_KEY, invalid)
        generate_private_key()
        der = command("openssl", "pkey", "-in", str(PRIVATE_KEY), "-pubout", "-outform", "DER")
    if not der.startswith(bytes.fromhex("302a300506032b6570032100")) or len(der) != 44:
        raise AgentError("Formato de chave Ed25519 inesperado.")
    public = base64.b64encode(der[12:]).decode()
    write_atomic(PUBLIC_KEY, (public + "\n").encode())
    asterisk_group = grp.getgrnam("asterisk").gr_gid
    if not MASTER_FILE.exists():
        initial=render_master() if PROFILE_ID is not None else b"; Union PABX managed endpoints - empty until provisioned.\n"
        write_atomic(MASTER_FILE, initial, 0o640, asterisk_group)
    existing = PJSIP_FILE.read_text()
    if INCLUDE not in existing.splitlines():
        save_local_backup("pjsip.conf.antes-union-agent-" + time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(4),
                          existing.encode())
        with PJSIP_FILE.open("a") as stream:
            stream.write(("\n" if not existing.endswith("\n") else "") + "\n" + INCLUDE + "\n")
        print("Inclusão criada com backup. As configurações FVX e union-301 permaneceram intactas.")
    print("Agente inicializado. CHAVE PUBLICA (pode copiar para o CRM):")
    print(public)

def configure(agent_id, organization_id):
    require_root()
    validate_profile_config({'organization_id':organization_id})
    if not PRIVATE_KEY.exists():
        raise AgentError("Execute init antes de configurar.")
    for field in (agent_id, organization_id):
        if str(uuid.UUID(field)) != field:
            raise AgentError("IDs devem ser UUIDs válidos.")
    write_atomic(AGENT_CONFIG, json_bytes({
        "agent_id": agent_id, "organization_id": organization_id, "url": URL
    }))
    print("Agente vinculado. Use 'once --dry-run' para inspecionar pendências.")

def signed_request(body):
    require_root()
    if not AGENT_CONFIG.exists() or not PRIVATE_KEY.exists():
        raise AgentError("Agente não configurado. Use init e configure.")
    config = json.loads(AGENT_CONFIG.read_text())
    validate_profile_config(config)
    sequence = int(SEQUENCE_FILE.read_text()) if SEQUENCE_FILE.exists() else 0
    sequence += 1
    write_atomic(SEQUENCE_FILE, str(sequence).encode())
    encoded = json.dumps(body, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    time_header = str(int(time.time() * 1000))
    message = time_header.encode() + b"\n" + str(sequence).encode() + b"\n" + encoded
    message_file = STATE_DIR / (".sign-" + secrets.token_hex(12))
    try:
        write_atomic(message_file, message, 0o600)
        signature = base64.b64encode(command(
            "openssl", "pkeyutl", "-sign", "-inkey", str(PRIVATE_KEY),
            "-rawin", "-in", str(message_file)
        )).decode()
    finally:
        message_file.unlink(missing_ok=True)
    request = urllib.request.Request(config["url"], encoded, method="POST", headers={
        "Content-Type": "application/json",
        "X-Pbx-Agent": config["agent_id"],
        "X-Pbx-Time": time_header,
        "X-Pbx-Sequence": str(sequence),
        "X-Pbx-Signature": signature,
        "User-Agent": "union-pbx-agent/1.0",
    })
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        raise AgentError("Ponte HTTP " + str(exc.code) + ". Verifique ID, horário e autorização.") from exc
    except urllib.error.URLError as exc:
        raise AgentError("Ponte indisponível. Nenhuma configuração foi aplicada.") from exc

def sip_conf(endpoint, number, password):
    auth = endpoint + "-auth"
    context=DIALPLAN_CONTEXT if PROFILE_ID is not None else 'union-internal'
    modes=call_mode_support()
    if modes is not None:context=modes.source_context(runtime_api())
    transfer=('set_var=TRANSFER_CONTEXT='+context+'\n') if PROFILE_ID is not None or context.startswith('uwcm-') else ''
    return (f"[{endpoint}]\n"
        "type=aor\nmax_contacts=1\nremove_existing=yes\nqualify_frequency=30\n\n"
        f"[{auth}]\ntype=auth\nauth_type=userpass\nusername={endpoint}\npassword={password}\n\n"
        f"[{endpoint}]\ntype=endpoint\ntransport=transport-ws\n"
        f"aors={endpoint}\nauth={auth}\ncontext={context}\n"+transfer+
        "disallow=all\nallow=alaw,ulaw\nwebrtc=yes\ndirect_media=no\n"
        "force_rport=yes\nrewrite_contact=yes\nrtp_symmetric=yes\n"
        f"callerid=Ramal {number} <{number}>\n\n")

def validate_job(job, org_id):
    validate_profile_config({'organization_id':org_id})
    job_id = str(uuid.UUID(str(job["id"])))
    if job_id != job["id"] or job.get("organization_id") != org_id:
        raise AgentError("Identidade de organização ou trabalho inválida.")
    endpoint = job.get("endpoint_name")
    if not isinstance(endpoint, str) or not ENDPOINT_RE.fullmatch(endpoint):
        raise AgentError("Endpoint inválido. Nada será aplicado.")
    number = job.get("number")
    if type(number) is not int or not (100 <= number <= 9999) or 850 <= number <= 900:
        raise AgentError("Numeração de ramal inválida.")
    if type(job.get("desired_enabled")) is not bool or not REVISION_RE.fullmatch(str(job.get("updated_at", ""))):
        raise AgentError("Estado ou revisão de ramal inválidos.")
    return job_id

def render_master(overrides=None):
    states = {}
    for path in (STATE_DIR / "extensions").glob("*.json"):
        if not re.fullmatch(r"[a-f0-9-]{36}\.json", path.name):
            raise AgentError("Nome de arquivo de estado inesperado.")
        state = json.loads(path.read_text())
        validate_local_owner(state)
        endpoint = state["endpoint"]
        if not ENDPOINT_RE.fullmatch(endpoint) or not PASSWORD_RE.fullmatch(state["password"]):
            raise AgentError("Estado local inválido, nenhuma configuração será recarregada.")
        if endpoint in states:
            raise AgentError("Endpoints duplicados no estado local.")
        states[endpoint] = state
    if overrides:
        for state in overrides:
            validate_local_owner(state)
            states[state["endpoint"]] = state
    parts = ["; Union-managed WebRTC endpoints. Never edit this file manually.\n"]
    for endpoint, state in sorted(states.items()):
        if state["enabled"]:
            parts.append(sip_conf(endpoint, state["number"], state["password"]))
    return "".join(parts).encode()

def render_internal_routes(overrides=None, recording_override=None):
    """Generate an exact-number, internal-only dialplan. No public-number patterns."""
    states = {}
    for path in (STATE_DIR / "extensions").glob("*.json"):
        state = json.loads(path.read_text())
        validate_local_owner(state)
        extension_id = str(uuid.UUID(str(state["id"])))
        if path.stem != extension_id:
            raise AgentError("Arquivo de ramal sem identidade correspondente.")
        if not ENDPOINT_RE.fullmatch(str(state.get("endpoint", ""))):
            raise AgentError("Endpoint de ramal invalido.")
        if not PASSWORD_RE.fullmatch(str(state.get("password", ""))):
            raise AgentError("Segredo SIP local invalido.")
        states[state["endpoint"]] = state
    if overrides:
        for state in overrides:
            validate_local_owner(state)
            if not ENDPOINT_RE.fullmatch(str(state.get("endpoint", ""))):
                raise AgentError("Sobrescrita de endpoint invalida.")
            states[state["endpoint"]] = state
    routes = {} if PROFILE_ID is not None else {301: "union-301"}
    for endpoint, state in sorted(states.items()):
        if not state.get("enabled"):
            continue
        number = state.get("number")
        if type(number) is not int or number < 100 or number > 9999 or 850 <= number <= 900 or (number==301 and PROFILE_ID is None):
            raise AgentError("Numero de ramal reservado ou invalido.")
        if number in routes:
            raise AgentError("Numero de ramal duplicado no dialplan.")
        routes[number] = endpoint
    lines = [
        "; Gerado pelo agente Union PABX. Apenas chamadas internas por numero exato.\n",
        f"[{DIALPLAN_CONTEXT}]\n",
    ]
    for number, endpoint in sorted(routes.items()):
        lines.append(f"exten => {number},1,Dial(PJSIP/{endpoint},25)\n")
        lines.append(" same => n,Hangup()\n")
    if PROFILE_ID is not None:
        lines.extend(['exten => 900,1,Answer()\n',' same => n,Echo()\n',' same => n,Hangup()\n'])
    trunk_runtime=trunk_support()
    if trunk_runtime is not None:
        lines.append(trunk_runtime.internal_attachment(runtime_api()))
    # O roteamento de filas é opcional e nunca altera o contexto de entrada FVX.
    if QUEUE_TEST_FILE.is_file():
        lines.append(QUEUE_TEST_CONTEXT_INCLUDE + "\n")
        lines.append(QUEUE_TEST_INCLUDE + "\n")
    flow_runtime=flow_support()
    if flow_runtime is not None:
        flow_file,flow_dispatch,flow_include=flow_runtime.attachment(runtime_api())
        if flow_file.is_file():lines.extend(['include => '+flow_dispatch+'\n',flow_include+'\n'])
    universal=universal_support()
    if universal is not None:
        from universal_runtime_adapter import internal_attachment
        lines.append(internal_attachment(runtime_api()))
    raw="".join(lines).encode("utf-8")
    modes=call_mode_support()
    if modes is not None:raw=modes.decorate(runtime_api(),raw)
    recording=recording_support()
    if recording is not None:raw=recording.decorate(runtime_api(),raw,'internal',recording_override)
    return raw, sorted(routes)


def install_internal_routes():
    """One-time opt-in setup for internal routing; does not change the FVX inbound context."""
    if PROFILE_ID is not None:
        return install_profile_routes()
    require_root()
    if not all(path.is_file() for path in (DIALPLAN_MAIN,DIALPLAN_BROWSER,MASTER_FILE)):
        raise AgentError("Arquivos esperados do Asterisk nao foram encontrados.")
    assert_no_calls()
    previous_fvx = asterisk("pjsip show registrations")
    main_before = DIALPLAN_MAIN.read_bytes()
    browser_before = DIALPLAN_BROWSER.read_bytes()
    main_stat = DIALPLAN_MAIN.stat()
    browser_stat = DIALPLAN_BROWSER.stat()
    had_routes = DIALPLAN_MANAGED.exists()
    routes_before = DIALPLAN_MANAGED.read_bytes() if had_routes else None
    browser_text = browser_before.decode("utf-8")
    context_matches = list(re.finditer(r"(?m)^\[union-internal\]\s*$", browser_text))
    if len(context_matches) != 1:
        raise AgentError("Contexto union-internal deve existir uma unica vez.")
    start = context_matches[0].end()
    next_context = re.search(r"(?m)^\[[^\]]+\]", browser_text[start:])
    end = start + next_context.start() if next_context else len(browser_text)
    section = browser_text[start:end]
    if DIALPLAN_CONTEXT_INCLUDE not in section.splitlines():
        browser_text = browser_text[:start] + "\n" + DIALPLAN_CONTEXT_INCLUDE + browser_text[start:]
    main_text = main_before.decode("utf-8")
    if DIALPLAN_FILE_INCLUDE not in main_text.splitlines():
        main_text += ("" if main_text.endswith("\n") else "\n") + "\n" + DIALPLAN_FILE_INCLUDE + "\n"
    generated, numbers = render_internal_routes()
    group = grp.getgrnam("asterisk").gr_gid

    # Backups outside the Asterisk include directory are never parsed as live dialplans.
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for path, old in ((DIALPLAN_MAIN,main_before),(DIALPLAN_BROWSER,browser_before)):
        save_local_backup(f"{path.name}.before-local-pbx-{stamp}",old)
    try:
        write_atomic(DIALPLAN_MANAGED,generated,0o640,group)
        if main_text.encode() != main_before:
            write_atomic(DIALPLAN_MAIN,main_text.encode(),main_stat.st_mode & 0o777,main_stat.st_gid)
        if browser_text.encode() != browser_before:
            write_atomic(DIALPLAN_BROWSER,browser_text.encode(),browser_stat.st_mode & 0o777,browser_stat.st_gid)
        result=guarded_reload("dialplan reload")
        if "reloaded" not in result.lower():
            raise AgentError("Asterisk nao confirmou a recarga do dialplan.")
        detail=asterisk("dialplan show " + DIALPLAN_CONTEXT)
        for number in numbers:
            if not re.search(r"(?m)^\s*'?" + str(number) + r"'?\s*=>",detail):
                raise AgentError("Rota interna nao foi confirmada no Asterisk.")
        echo=asterisk("dialplan show union-internal")
        if "900" not in echo:
            raise AgentError("O teste interno 900 deixou de estar disponivel.")
        assert_fvx(previous_fvx)
    except Exception:
        write_atomic(DIALPLAN_MAIN,main_before,main_stat.st_mode & 0o777,main_stat.st_gid)
        write_atomic(DIALPLAN_BROWSER,browser_before,browser_stat.st_mode & 0o777,browser_stat.st_gid)
        if had_routes:
            write_atomic(DIALPLAN_MANAGED,routes_before,0o640,group)
        else:
            DIALPLAN_MANAGED.unlink(missing_ok=True)
        try:
            guarded_reload("dialplan reload")
        except Exception:
            print("CRITICO: nao foi possivel validar rollback do dialplan.",file=sys.stderr)
        raise
    print("Rotas internas configuradas: " + ", ".join(str(n) for n in numbers))
    print("Linha FVX e suas rotas de entrada permanecem inalteradas.")


def queue_identity(queue_id):
    return "uwq-" + uuid.UUID(str(queue_id)).hex


def validate_queue_job(job, org_id):
    """Whitelist all values before touching any Asterisk configuration file."""
    if not isinstance(job, dict):
        raise AgentError("Trabalho de fila invalido.")
    if PROFILE_ID is not None and org_id!=PROFILE_ID:
        raise AgentError('Fila de outra organizacao bloqueada neste perfil.')
    queue_id = str(uuid.UUID(str(job["id"])))
    if queue_id != job["id"] or job.get("organization_id") != org_id:
        raise AgentError("Fila pertence a outra organizacao.")
    name = job.get("name")
    if not isinstance(name, str) or not 2 <= len(name.strip()) <= 80:
        raise AgentError("Nome de fila invalido.")
    test_number = job.get("test_extension")
    if type(test_number) is not int or not 850 <= test_number <= 899:
        raise AgentError("Numero de teste da fila fora do intervalo permitido.")
    if job.get("strategy") not in QUEUE_STRATEGIES:
        raise AgentError("Estrategia de fila invalida.")
    ring_seconds = job.get("ring_seconds")
    wait_seconds = job.get("max_wait_seconds")
    if type(ring_seconds) is not int or not 10 <= ring_seconds <= 40:
        raise AgentError("Tempo de toque invalido.")
    if type(wait_seconds) is not int or not (wait_seconds == 0 or 30 <= wait_seconds <= 300):
        raise AgentError("Tempo maximo de espera invalido.")
    if type(job.get("enabled")) is not bool:
        raise AgentError("Situacao da fila invalida.")
    if not REVISION_RE.fullmatch(str(job.get("updated_at", ""))):
        raise AgentError("Revisao de fila invalida.")
    members = job.get("members", [])
    if not isinstance(members, list) or len(members)>20 or (job["enabled"] and not members):
        raise AgentError("Quantidade de participantes da fila invalida.")
    numbers, endpoints, positions = set(), set(), set()
    for member in members:
        if not isinstance(member, dict):
            raise AgentError("Participante invalido.")
        if member.get("organization_id") != org_id:
            raise AgentError("Participante pertence a outra organizacao.")
        number = member.get("number")
        endpoint = member.get("endpoint_name")
        position = member.get("position")
        if PROFILE_ID is not None and endpoint=='union-301':
            raise AgentError('O ramal manual Union nao pertence a este perfil.')
        if type(number) is not int or not 100 <= number <= 9999 or 850 <= number <= 900:
            raise AgentError("Numero de participante invalido.")
        if not (endpoint=="union-301" and number==301 or
                isinstance(endpoint,str) and ENDPOINT_RE.fullmatch(endpoint)):
            raise AgentError("Endpoint de participante nao permitido.")
        if type(position) is not int or position<1 or position>20:
            raise AgentError("Ordem de participante invalida.")
        if member.get("desired_enabled") is not True or (
            member.get("provisioning_status") not in ("manual","applied")
        ):
            raise AgentError("Fila inclui ramal nao provisionado ou desativado.")
        if number in numbers or endpoint in endpoints or position in positions:
            raise AgentError("Participante duplicado.")
        numbers.add(number)
        endpoints.add(endpoint)
        positions.add(position)
    return queue_id


def queue_states(overrides=None):
    data = {}
    if QUEUE_STATE_DIR.is_dir():
        for path in QUEUE_STATE_DIR.glob("*.json"):
            if not re.fullmatch(r"[a-f0-9-]{36}\.json",path.name):
                raise AgentError("Arquivo de estado de fila inesperado.")
            state=json.loads(path.read_text())
            validate_local_owner(state)
            queue_id=validate_queue_job(state,state.get("organization_id"))
            if path.stem != queue_id:
                raise AgentError("Estado de fila com identidade divergente.")
            data[queue_id]=state
    for state in overrides or []:
        validate_local_owner(state)
        queue_id=validate_queue_job(state,state.get("organization_id"))
        data[queue_id]=state
    return data


def queue_reception(state):
    """Local, opt-in queue reception; never inherit another tenant's audio."""
    path=CONFIG_DIR / 'queue-reception.json'
    if not path.exists():
        return None
    if path.is_symlink() or not path.is_file() or path.stat().st_uid != 0 or path.stat().st_mode & 0o022:
        raise AgentError('Configuracao local de recepcao insegura.')
    document=json.loads(path.read_text())
    if not isinstance(document,dict):
        raise AgentError('Configuracao local de recepcao invalida.')
    config=document.get(state['id'])
    if config is None:
        return None
    if not isinstance(config,dict) or set(config)-{'welcome','wait','periodic','periodic_sequence','timeout','interval','busy','timeout_action','timeout_target_id','transfer'}:
        raise AgentError('Configuracao de recepcao invalida.')
    prefix='union/'+uuid.UUID(state['organization_id']).hex+'/'
    sequence=config.get('periodic_sequence',[])
    if not isinstance(sequence,list) or len(sequence)>2 or any(not isinstance(x,str) for x in sequence):raise AgentError('Sequencia local de avisos invalida.')
    for value in [config.get(key) for key in ('welcome','wait','periodic','timeout','busy','transfer')]+sequence:
        if value is not None:
            if not isinstance(value,str) or not re.fullmatch(re.escape(prefix)+r'[a-f0-9]{32}-[a-f0-9]{64}',value):
                raise AgentError('Aviso de recepcao fora desta empresa.')
            audio=Path('/var/lib/asterisk/sounds')/(value+'.wav')
            if not audio.is_file() or audio.is_symlink():
                raise AgentError('Aviso de recepcao nao instalado.')
    interval=config.get('interval',30)
    if type(interval) is not int or not 15<=interval<=120:
        raise AgentError('Intervalo de aviso invalido.')
    validate_timeout_policy(config)
    return {**config,'interval':interval}


def validate_timeout_policy(config):
    action=config.get('timeout_action','hangup')
    target=config.get('timeout_target_id')
    if action not in ('hangup','queue','extension') or ((action in ('queue','extension')) != (target is not None)):
        raise AgentError('Destino apos espera invalido.')
    if target is not None:
        try:
            if str(uuid.UUID(target))!=target:raise ValueError()
        except (ValueError,TypeError,AttributeError):
            raise AgentError('Destino apos espera invalido.') from None


def timeout_destination(state,reception,states):
    """Resolve only locally provisioned tenant destinations; missing means hangup."""
    action=reception.get('timeout_action','hangup')
    target=reception.get('timeout_target_id')
    org=state['organization_id']
    if action=='queue':
        item=states.get(target)
        if item and target!=state['id'] and item.get('enabled') is True and item.get('organization_id')==org:
            return (QUEUE_TEST_CONTEXT,item['test_extension'],'UW_Q_'+uuid.UUID(target).hex)
    elif action=='extension':
        path=STATE_DIR/'extensions'/(target+'.json')
        if path.is_file() and not path.is_symlink():
            try:
                item=json.loads(path.read_text())
                from call_flows import target_number
                number=target_number({'kind':'extension','id':target},org,{target:item},{},PROFILE_ID is None)
                return ('union-internal' if PROFILE_ID is None else DIALPLAN_CONTEXT,number,None)
            except (OSError,ValueError,KeyError,TypeError):
                pass
    return None


def guard_timeout_destination(kind,target_id,enabled,number):
    # Do not let a stale generated Goto acquire a different destination.
    # Edit the source queue's timeout policy first.
    states=queue_states()
    for queue in states.values():
        if not queue['enabled']:continue
        reception=queue_reception(queue)
        if not reception or reception.get('timeout_action')!=kind or reception.get('timeout_target_id')!=target_id:continue
        dest=timeout_destination(queue,reception,states)
        if dest and (not enabled or dest[1]!=number):
            raise Busy('Remova o destino apos espera da fila antes de desativar ou renumerar.')


def catalog_support():
    try:
        import audio_catalog
        return audio_catalog
    except ImportError:
        if (STATE_DIR/'queue-music.json').exists():
            raise AgentError('Reinstale o pacote do catalogo de audios antes de modificar as filas.') from None
        return None


def render_queue_configs(overrides=None, recording_override=None):
    states=queue_states(overrides)
    catalog=catalog_support()
    music=catalog.music_classes(runtime_api()) if catalog is not None else {}
    queue_lines=["; Filas internas gerenciadas pela Union. Nao modificar manualmente.\n"]
    dial_lines=[
        "; Testes internos das filas; a linha FVX nao e encaminhada aqui.\n",
        "["+QUEUE_TEST_CONTEXT+"]\n",
    ]
    used_numbers=set()
    active_names=[]
    for queue_id,state in sorted(states.items(),key=lambda item:item[1]["test_extension"]):
        if not state["enabled"]:
            continue
        test_number=state["test_extension"]
        if test_number in used_numbers:
            raise AgentError("Colisao de numeros de teste entre filas.")
        used_numbers.add(test_number)
        name=queue_identity(queue_id)
        active_names.append(name)
        reception=queue_reception(state)
        queue_lines.extend([
            "\n["+name+"]\n",
            "strategy="+state["strategy"]+"\n",
            # Ring-all must not cancel and recreate every offered SIP dialog.
            # Queue() still enforces its own total wait (including shorter route limits).
            "timeout="+str(state["max_wait_seconds"] if state["strategy"]=="ringall" else state["ring_seconds"])+"\n",
            "timeoutpriority=app\n",
            "retry=1\n",
            "autofill=yes\n",
            "joinempty=yes\n",
            "leavewhenempty=no\n",
            "ringinuse=no\n",
            "wrapuptime=5\n",
            "autopause=no\n",
            "musicclass="+music.get(queue_id,"default")+"\n",
        ])
        if reception is not None and (reception.get("periodic_sequence") or reception.get("periodic")):
            sequence=reception.get("periodic_sequence") or [reception["periodic"]]
            queue_lines.extend(["periodic-announce="+",".join(sequence)+"\n",
                                "periodic-announce-frequency="+str(reception["interval"])+"\n"])
        for member in sorted(state["members"], key=lambda m:m["position"]):
            queue_lines.append("member => PJSIP/"+member["endpoint_name"]+
                               ",0,Ramal "+str(member["number"])+"\n")
        dial_lines.append("exten => "+str(test_number)+",1,NoOp(Aguardando atendimento)\n")
        if reception is not None:
            # Preserve the installed dialplan byte-for-byte for unconfigured policies.
            # Only a queue with an outgoing timeout transfer can participate in a cycle.
            if reception.get('timeout_action')=='queue' and state["max_wait_seconds"]:
                dial_lines.append(" same => n,Set(UW_Q_"+uuid.UUID(queue_id).hex+"=1)\n")
            # Metadata only: a hangup during the greeting is an unanswered queue call.
            dial_lines.append(" same => n,Set(CDR(userfield)=uw:queue)\n")
            dial_lines.append(" same => n,Answer()\n")
            if reception.get("welcome"):
                if reception.get("wait") or reception.get("busy"):
                    dial_lines.append(' same => n,GotoIf($["${UW_FLOW_GREETED}"="1"]?queue_wait)\n')
                dial_lines.append(" same => n,Playback("+reception["welcome"]+")\n")
            if reception.get("busy"):
                # Only announce unavailability when no member can immediately answer.
                # The periodic announcement is generic, even if members later become free.
                dial_lines.append(" same => n(queue_wait),GotoIf($[${QUEUE_MEMBER("+name+",ready)} > 0]?queue_available)\n")
                dial_lines.append(" same => n,GotoIf($[${QUEUE_MEMBER("+name+",logged)} = 0]?queue_available)\n")
                dial_lines.append(" same => n,Playback("+reception["busy"]+")\n")
                dial_lines.append(" same => n,Goto(queue_ready)\n")
                if reception.get("wait"):
                    dial_lines.append(" same => n(queue_available),Playback("+reception["wait"]+")\n")
                else:
                    dial_lines.append(" same => n(queue_available),NoOp(Encaminhando atendimento)\n")
                dial_lines.append(" same => n(queue_ready),Set(UW_FLOW_GREETED=0)\n")
            elif reception.get("wait"):
                dial_lines.append(" same => n(queue_wait),Playback("+reception["wait"]+")\n")
                dial_lines.append(" same => n,Set(UW_FLOW_GREETED=0)\n")
        dial_lines.append(" same => n,Queue("+name+("," if reception is not None else ",r")+",,,"+
                          (str(state["max_wait_seconds"]) if state["max_wait_seconds"] else "")+")\n")
        if reception is not None and reception.get("timeout"):
            dial_lines.extend([' same => n,GotoIf($["${QUEUESTATUS}"="TIMEOUT"]?queue_timeout)\n',
                               " same => n,Hangup()\n"])
            dest=timeout_destination(state,reception,states) if state["max_wait_seconds"] else None
            if dest and reception.get('transfer'):
                context,number,visited=dest
                dial_lines.append(" same => n(queue_timeout),NoOp(Encaminhamento apos espera)\n")
                if visited:dial_lines.append(' same => n,GotoIf($["${'+visited+'}"="1"]?queue_end)\n')
                dial_lines.extend([" same => n,Playback("+reception['transfer']+")\n",
                                   " same => n,Set(UW_FLOW_GREETED=1)\n",
                                   " same => n,Goto("+context+","+str(number)+",1)\n",
                                   " same => n(queue_end),Playback("+reception["timeout"]+")\n"])
            else:dial_lines.append(" same => n(queue_timeout),Playback("+reception["timeout"]+")\n")
        dial_lines.append(" same => n,Hangup()\n")
    routes="".join(dial_lines).encode()
    modes=call_mode_support()
    if modes is not None:routes=modes.decorate(runtime_api(),routes)
    recording=recording_support()
    if recording is not None:routes=recording.decorate(runtime_api(),routes,'internal',recording_override)
    return "".join(queue_lines).encode(), routes, active_names, used_numbers


def validate_queue_member_ownership(job,org_id):
    validate_queue_job(job,org_id)
    if not job['enabled']:
        return
    owned={}
    for path in (STATE_DIR/'extensions').glob('*.json'):
        try:
            state=json.loads(path.read_text())
            if not isinstance(state,dict):raise ValueError()
            identity=str(uuid.UUID(state['id']))
            if identity!=state['id'] or path.stem!=identity:raise ValueError()
        except (OSError,ValueError,KeyError,TypeError,AttributeError):
            raise AgentError('Estado local do ramal indisponivel ou invalido.') from None
        if state.get('organization_id')!=org_id:
            raise AgentError('Estado local de outra organizacao bloqueado na fila.')
        endpoint=state.get('endpoint')
        if not isinstance(endpoint,str) or not ENDPOINT_RE.fullmatch(endpoint) or endpoint in owned:
            raise AgentError('Identidade local de ramal invalida ou duplicada.')
        owned[endpoint]=state
    for member in job['members']:
        endpoint,number=member['endpoint_name'],member['number']
        if PROFILE_ID is None and endpoint=='union-301' and number==301:
            continue
        state=owned.get(endpoint)
        if (not state or state.get('enabled') is not True or type(state.get('number')) is not int or
                state['number']!=number or not PASSWORD_RE.fullmatch(str(state.get('password','')))):
            raise AgentError('Integrante nao corresponde a um ramal provisionado desta organizacao.')


def isolated_queue_mode():
    configured=LOCAL_MANAGER_CONFIG.exists() or LOCAL_MANAGER_CONFIG.is_symlink()
    if not configured and (PROFILE_ID is not None or any(TENANT_CONFIG_ROOT.glob('*/agent.json'))):
        raise Busy('Recarga global bloqueada: perfis exigem controle local de filas configurado.')
    return configured


def ensure_queue_control_ready():
    if isolated_queue_mode():
        try:
            import local_queue_reload as manager
        except ImportError:
            raise Busy('Modulo do controle local de filas indisponivel.') from None
        try:
            manager.check_ready()
        except manager.ManagerError:
            raise Busy('Aguardando autenticacao do controle local de filas.') from None


def reload_queue_definitions(names,changed_queue=None):
    # Empty profile bootstrap creates a context, not a queue. Never issue a
    # reload with an empty queue argument or loop over every configured queue.
    if PROFILE_ID is not None and changed_queue is None and not names and not queue_states():
        return
    if isolated_queue_mode():
        if changed_queue is None:
            raise Busy('A recarga isolada exige uma unica fila validada.')
        queue_id=validate_queue_job(changed_queue,changed_queue.get('organization_id'))
        validate_queue_member_ownership(changed_queue,changed_queue.get('organization_id'))
        try:
            import local_queue_reload as manager
        except ImportError:
            raise Busy('Modulo do controle local de filas indisponivel.') from None
        try:
            assert_no_calls()
            manager.reload_queue(queue_identity(queue_id),before_reload=assert_no_calls)
        except manager.ManagerError:
            raise Busy('Nao foi possivel confirmar a recarga local da fila.') from None
        return
    # Compatibility is allowed only before any tenant profile is configured.
    queue_result=guarded_reload('module reload app_queue.so')
    if 'reloaded successfully' not in queue_result.lower():
        raise AgentError('O Asterisk nao confirmou a recarga do modulo de filas.')


def verify_queue_members(job,output):
    queue_id=validate_queue_job(job,job.get('organization_id'))
    name=queue_identity(queue_id)
    text=strip_ansi(output)
    if not job['enabled']:
        if not re.search(r'(?m)^No such queue:\s*'+re.escape(name)+r'\.\s*$',text):
            raise AgentError('A fila desativada ainda existe ou nao foi possivel confirmar sua ausencia.')
        return
    header=r'(?m)^'+re.escape(name)+r" has \d+ calls?\b.*\bin '"+re.escape(job['strategy'])+r"' strategy\b"
    if not re.search(header,text):
        raise AgentError('Fila ou estrategia nao confirmada no Asterisk.')
    expected={'PJSIP/'+member['endpoint_name'] for member in job['members']}
    observed=[]
    in_members=False
    for line in text.splitlines():
        if line.strip()=='Members:':
            in_members=True;continue
        if not in_members:continue
        if line.strip() in ('No Callers','Callers:'):break
        if not line.strip():continue
        match=re.search(r'\((PJSIP/[A-Za-z0-9_-]+)\)',line)
        if not match:
            raise AgentError('Integrante inesperado na fila aplicada.')
        observed.append(match.group(1))
    if len(observed)!=len(set(observed)) or set(observed)!=expected:
        raise AgentError('Integrantes aplicados divergem da fila desta organizacao.')


def _check_queue_reload(names,numbers,old_fvx,changed_queue=None):
    assert_no_calls()
    reload_queue_definitions(names,changed_queue=changed_queue)
    dial_result=guarded_reload("dialplan reload")
    if "reloaded" not in dial_result.lower():
        raise AgentError("A recarga do dialplan de filas nao foi confirmada.")
    output=asterisk("dialplan show "+QUEUE_TEST_CONTEXT)
    for number in numbers:
        if not re.search(r"(?m)^\s*'?" + str(number) + r"'?\s*=>",output):
            raise AgentError("Numero de teste da fila nao apareceu no Asterisk.")
    states=queue_states()
    states_by_name={queue_identity(identity):state for identity,state in states.items()}
    for name in names:
        detail=asterisk("queue show "+name)
        if name not in states_by_name:
            raise AgentError('Fila sem estado local validado.')
        verify_queue_members(states_by_name[name],detail)
    # Confirm disabled queues were actually removed from the Asterisk registry.
    for queue_id,state in states.items():
        if not state["enabled"]:
            old=asterisk("queue show "+queue_identity(queue_id))
            verify_queue_members(state,old)
    assert_fvx(old_fvx)


def module_is_running(module_list, module_name):
    """Distinguish 'Running' from 'Not Running' in Asterisk module list."""
    for line in module_list.splitlines():
        fields=line.split()
        if fields and fields[0]==module_name:
            return bool(re.search(r"\s+\d+\s+Running(?:\s|$)",line))
    return False


def install_profile_routes():
    """Operator-only bootstrap. Never edits the legacy browser/inbound context."""
    require_root()
    if PROFILE_ID is None:
        raise AgentError('Selecione um perfil de organizacao.')
    if not all(path.is_file() for path in (MASTER_FILE,DIALPLAN_MAIN,QUEUE_MAIN)):
        raise AgentError('Execute init e confira os arquivos principais antes do bootstrap.')
    if not PJSIP_FILE.is_file() or INCLUDE not in PJSIP_FILE.read_text().splitlines():
        raise AgentError('A inclusao PJSIP exata do perfil nao foi preparada pelo init.')
    assert_no_calls()
    previous_fvx=asterisk('pjsip show registrations')
    queues,routes,names,numbers=render_queue_configs()
    if queue_states():
        raise Busy('Bootstrap de perfis com filas aguarda recarga isolada validada.')
    # Queue routes must already be included while rendering the internal context.
    internal,extension_numbers=render_internal_routes()
    if QUEUE_TEST_INCLUDE not in internal.decode().splitlines():
        internal+=(QUEUE_TEST_CONTEXT_INCLUDE+'\n'+QUEUE_TEST_INCLUDE+'\n').encode()
    snapshots={}
    paths=(DIALPLAN_MAIN,QUEUE_MAIN,DIALPLAN_MANAGED,QUEUE_FILE,QUEUE_TEST_FILE)
    backup=BACKUP_DIR/(PROFILE_ID+'-'+time.strftime('%Y%m%d-%H%M%S')+'-'+secrets.token_hex(4))
    BACKUP_DIR.mkdir(parents=True,exist_ok=True,mode=0o700)
    backup.mkdir(mode=0o700)
    group=grp.getgrnam('asterisk').gr_gid
    for index,path in enumerate(paths):
        if path.is_file():
            stat=path.stat()
            snapshots[path]=(path.read_bytes(),stat.st_mode & 0o777,stat.st_gid)
            write_atomic(backup/(str(index)+'-'+path.name),snapshots[path][0])
        else:
            snapshots[path]=None
    write_atomic(backup/'manifest.json',json_bytes({str(path):state is not None for path,state in snapshots.items()}))
    try:
        write_atomic(QUEUE_FILE,queues,0o640,group)
        write_atomic(QUEUE_TEST_FILE,routes,0o640,group)
        write_atomic(DIALPLAN_MANAGED,internal,0o640,group)
        for path,include in ((DIALPLAN_MAIN,DIALPLAN_FILE_INCLUDE),(QUEUE_MAIN,QUEUE_MAIN_INCLUDE)):
            old,mode,gid=snapshots[path]
            text=old.decode()
            if include not in text.splitlines():
                text+=('' if text.endswith('\n') else '\n')+'\n'+include+'\n'
                write_atomic(path,text.encode(),mode,gid)
        assert_no_calls()
        result=guarded_reload('module reload res_pjsip.so')
        if 'reloaded successfully' not in result.lower():
            raise AgentError('Recarga PJSIP do perfil nao confirmada.')
        _check_queue_reload(names,numbers,previous_fvx)
        detail=asterisk('dialplan show '+DIALPLAN_CONTEXT)
        for number in extension_numbers+[900]:
            if not re.search(r"(?m)^\s*'?"+str(number)+r"'?\s*=>",detail):
                raise AgentError('Rota isolada nao apareceu no contexto do perfil.')
    except Exception:
        for path,state in snapshots.items():
            if state is None:path.unlink(missing_ok=True)
            else:write_atomic(path,*state)
        try:
            assert_no_calls()
            guarded_reload('module reload res_pjsip.so')
            reload_queue_definitions(names)
            guarded_reload('dialplan reload')
        except Exception:
            print('CRITICO: arquivos restaurados; recarga de reversao nao confirmada. Revise apos liberar chamadas.',file=sys.stderr)
        raise
    print('Contexto interno e filas preparados para o perfil '+PROFILE_ID+'. Backup: '+str(backup))


def install_queues():
    """Optional one-time queue setup. Inbound FVX remains exactly as configured."""
    if PROFILE_ID is not None:
        return install_profile_routes()
    require_root()
    if isolated_queue_mode():
        raise Busy('queues-init legado nao se aplica apos configurar o controle local; gerencie uma fila por vez.')
    missing=[str(path) for path in (QUEUE_MAIN,DIALPLAN_MANAGED,MASTER_FILE)
             if not path.is_file()]
    if missing:
        raise AgentError("Arquivos obrigatorios do Asterisk ausentes: "+", ".join(missing))
    assert_no_calls()
    previous_fvx=asterisk("pjsip show registrations")
    module=asterisk("module show like app_queue")
    if not module_is_running(module, "app_queue.so"):
        raise AgentError("Modulo app_queue.so nao esta em execucao. Verifique queues.conf e a configuracao de modules.conf.")
    queue_main_before=QUEUE_MAIN.read_bytes()
    queue_main_stat=QUEUE_MAIN.stat()
    dialplan_before=DIALPLAN_MANAGED.read_bytes()
    dialplan_stat=DIALPLAN_MANAGED.stat()
    had_config=QUEUE_FILE.is_file()
    config_before=QUEUE_FILE.read_bytes() if had_config else None
    had_routes=QUEUE_TEST_FILE.is_file()
    routes_before=QUEUE_TEST_FILE.read_bytes() if had_routes else None
    QUEUE_DIR.mkdir(parents=True,exist_ok=True)
    QUEUE_STATE_DIR.mkdir(parents=True,exist_ok=True)
    group=grp.getgrnam("asterisk").gr_gid
    os.chown(QUEUE_DIR,0,group)
    os.chmod(QUEUE_DIR,0o750)
    os.chmod(QUEUE_STATE_DIR,0o700)
    include_text=queue_main_before.decode()
    if QUEUE_MAIN_INCLUDE not in include_text.splitlines():
        include_text+=("" if include_text.endswith("\n") else "\n")+"\n"+QUEUE_MAIN_INCLUDE+"\n"
    queues_content,test_content,names,numbers=render_queue_configs()
    stamp=time.strftime("%Y%m%d-%H%M%S")
    save_local_backup("queues.conf.before-union-queues-"+stamp,queue_main_before)
    save_local_backup("union-internal-managed.conf.before-queues-"+stamp,dialplan_before)
    try:
        write_atomic(QUEUE_FILE,queues_content,0o640,group)
        write_atomic(QUEUE_TEST_FILE,test_content,0o640,group)
        refreshed_dialplan,_=render_internal_routes()
        write_atomic(DIALPLAN_MANAGED,refreshed_dialplan,dialplan_stat.st_mode & 0o777,dialplan_stat.st_gid)
        if include_text.encode()!=queue_main_before:
            write_atomic(QUEUE_MAIN,include_text.encode(),
                queue_main_stat.st_mode & 0o777,queue_main_stat.st_gid)
        _check_queue_reload(names,numbers,previous_fvx)
        internal=asterisk("dialplan show union-internal")
        if "900" not in internal or "union-pbx-local-extensions" not in internal:
            raise AgentError("O roteamento interno existente nao foi preservado.")
    except Exception:
        write_atomic(QUEUE_MAIN,queue_main_before,
            queue_main_stat.st_mode & 0o777,queue_main_stat.st_gid)
        write_atomic(DIALPLAN_MANAGED,dialplan_before,
            dialplan_stat.st_mode & 0o777,dialplan_stat.st_gid)
        if had_config:
            write_atomic(QUEUE_FILE,config_before,0o640,group)
        else:
            QUEUE_FILE.unlink(missing_ok=True)
        if had_routes:
            write_atomic(QUEUE_TEST_FILE,routes_before,0o640,group)
        else:
            QUEUE_TEST_FILE.unlink(missing_ok=True)
        try:
            reload_queue_definitions(names)
            guarded_reload("dialplan reload")
        except Exception:
            print("CRITICO: confirme o rollback do modulo de filas.",file=sys.stderr)
        raise
    print("Motor de filas habilitado para testes internos. Linha FVX e ramais preservados.")


def apply_managed_queue_job(job,org_id):
    # No new preference means the pre-existing local queue-reception.json
    # stays untouched. Strip transport-only signed URLs before saving state.
    audio=job.get('audio')
    if 'reception' not in job:
        return apply_queue_job({k:v for k,v in job.items() if k!='audio'},org_id)
    queue_id=validate_queue_job(job,org_id)
    clean={k:v for k,v in job.items() if k not in ('reception','audio')}
    catalog=catalog_support()
    if audio and catalog is None:raise AgentError('Catalogo de audios indisponivel.')
    config=job['reception']
    if not isinstance(config,dict) or set(config) not in ({'enabled','voice','welcome','interval'},{'enabled','voice','welcome','interval','periodic_enabled','periodic_sequence'},{'enabled','voice','welcome','interval','periodic_enabled','periodic_sequence','timeout_action','timeout_target_id'}) or type(config.get('periodic_enabled',True)) is not bool or type(config['enabled']) is not bool or config['voice'] not in ('feminino','masculino') or type(config['interval']) is not int or not 15<=config['interval']<=120:
        raise AgentError('Recepcao gerenciada invalida.')
    validate_timeout_policy(config)
    if not config['enabled'] and config.get('timeout_action','hangup')!='hangup':raise AgentError('Recepcao desativada.')
    sequence=config.get('periodic_sequence',['periodic'])
    if not isinstance(sequence,list) or not 1<=len(sequence)<=2 or any(x not in ('periodic','wait') for x in sequence) or len(set(sequence))!=len(sequence):raise AgentError('Sequencia de avisos invalida.')
    if not config['enabled'] and config['welcome'] is not None:
        raise AgentError('Recepcao desabilitada nao aceita avisos.')
    assert_no_calls()
    local={'interval':config['interval']}
    music=None
    if config['enabled']:
        meta=config['welcome']
        if meta is not None:
            if not isinstance(meta,dict) or meta.get('organization_id')!=org_id or meta.get('storage_path')!=org_id+'/'+str(meta.get('id'))+'.wav':
                raise AgentError('Aviso de outra empresa.')
        from standard_reception import standard_assets
        group=grp.getgrnam('asterisk').gr_gid
        # Aviso padrao do catalogo primeiro; a escolha feita na fila tem prioridade.
        chosen=catalog.default_overrides(runtime_api(),config['voice']) if catalog is not None else {}
        if audio:chosen.update(catalog.overrides(runtime_api(),audio,catalog.RECEPTION_ROLES))
        if 'welcome' in chosen:meta=None
        local.update(standard_assets(org_id,config['voice'],group,include_welcome=meta is None,**({'overrides':chosen} if chosen else {})))
        if audio and 'music' in audio:music=catalog.fetch(runtime_api(),audio['music'],catalog.MAX_MUSIC_SECONDS)
        if config.get('timeout_action','hangup') in ('queue','extension'):
            from standard_reception import transfer_asset
            local.update(timeout_action=config['timeout_action'],timeout_target_id=config['timeout_target_id'],transfer=transfer_asset(org_id,config['voice'],group))
            if not timeout_destination(job,local,queue_states()):raise AgentError('Destino apos espera indisponivel na central.')
        if not config.get('periodic_enabled',True):local.pop('periodic',None)
        elif sequence!=['periodic']:
            if any(not local.get(key) for key in sequence):raise AgentError('Aviso indisponivel.')
            if len({local[key] for key in sequence})!=len(sequence):raise AgentError('Avisos identicos na sequencia.')
            local['periodic_sequence']=[local[key] for key in sequence]
        if meta is not None:
            from flow_runtime import prepare_asset,SOUNDS_ROOT
            from call_flows import prompt_stem
            local['welcome']=prompt_stem(meta['id'],org_id,{meta['id']:meta})
            prepare_asset(SOUNDS_ROOT,meta,meta.get('url'),group)
    path=CONFIG_DIR/'queue-reception.json'
    if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_uid!=0 or path.stat().st_mode&0o022)):
        raise AgentError('Configuracao local de recepcao insegura.')
    previous=path.read_bytes() if path.exists() else None
    document=json.loads(previous) if previous is not None else {}
    if not isinstance(document,dict):raise AgentError('Configuracao de recepcao invalida.')
    if config['enabled']:document[queue_id]=local
    else:document.pop(queue_id,None)
    assert_no_calls()
    undo_music=None
    try:
        # Somente agentes com catalogo recebem `audio`; sem ele a musica atual fica como esta.
        if audio is not None and catalog is not None and (music is not None or queue_id in catalog.music_classes(runtime_api())):
            undo_music=catalog.install_music(runtime_api(),org_id,queue_id,music,grp.getgrnam('asterisk').gr_gid)
        write_atomic(path,json_bytes(document),0o600)
        apply_queue_job(clean,org_id)
    except BaseException:
        if undo_music is not None:undo_music()
        if previous is None:path.unlink(missing_ok=True)
        else:write_atomic(path,previous,0o600)
        raise


def apply_queue_job(job,org_id):
    queue_id=validate_queue_job(job,org_id)
    guard_timeout_destination('queue',queue_id,job['enabled'],job['test_extension'])
    flow_runtime=flow_support()
    if flow_runtime is not None:flow_runtime.guard_target_update(runtime_api(),'queue',queue_id,job['enabled'],job['test_extension'])
    validate_queue_member_ownership(job,org_id)
    ensure_queue_control_ready()
    if not (QUEUE_FILE.is_file() and QUEUE_TEST_FILE.is_file()):
        raise Busy("Aguardando habilitacao das filas com o comando queues-init.")
    assert_no_calls()
    old_fvx=asterisk("pjsip show registrations")
    state_file=QUEUE_STATE_DIR/(queue_id+".json")
    old_state=state_file.read_bytes() if state_file.is_file() else None
    old_config=QUEUE_FILE.read_bytes()
    old_routes=QUEUE_TEST_FILE.read_bytes()
    old_dialplan=DIALPLAN_MANAGED.read_bytes()
    old_stat=DIALPLAN_MANAGED.stat()
    group=grp.getgrnam("asterisk").gr_gid
    # Prevent a stale or forged update from moving a configured queue to another tenant.
    if old_state:
        current=json.loads(old_state)
        if current.get("organization_id")!=org_id:
            raise AgentError("Organizacao da fila nao pode ser alterada.")
    proposed_queues,proposed_routes,names,numbers=render_queue_configs([job])
    try:
        write_atomic(state_file,json_bytes(job))
        write_atomic(QUEUE_FILE,proposed_queues,0o640,group)
        write_atomic(QUEUE_TEST_FILE,proposed_routes,0o640,group)
        # Existing 301/302 routes are regenerated unchanged, with a queue-test include.
        dialplan,_=render_internal_routes()
        write_atomic(DIALPLAN_MANAGED,dialplan,old_stat.st_mode & 0o777,old_stat.st_gid)
        _check_queue_reload(names,numbers,old_fvx,changed_queue=job)
    except Exception:
        if old_state is None:
            state_file.unlink(missing_ok=True)
        else:
            write_atomic(state_file,old_state)
        write_atomic(QUEUE_FILE,old_config,0o640,group)
        write_atomic(QUEUE_TEST_FILE,old_routes,0o640,group)
        write_atomic(DIALPLAN_MANAGED,old_dialplan,old_stat.st_mode & 0o777,old_stat.st_gid)
        try:
            assert_no_calls()
            reload_queue_definitions(names,changed_queue=job)
            guarded_reload("dialplan reload")
            restored=json.loads(old_state) if old_state is not None else {**job,'enabled':False}
            verify_queue_members(restored,asterisk('queue show '+queue_identity(queue_id)))
        except Exception:
            print("CRITICO: nao foi possivel confirmar rollback da fila.",file=sys.stderr)
        raise
    print("Fila de teste "+str(job["test_extension"])+": "+
      ("ativa" if job["enabled"] else "desativada")+".")


def asterisk(command_name):
    return command("asterisk", "-rx", command_name).decode(errors="replace")

def assert_no_calls():
    result = asterisk("core show channels count")
    found = re.search(r"(?m)^\s*(\d+)\s+active channels", result)
    if not found:
        raise AgentError("Não foi possível verificar chamadas ativas.")
    if int(found.group(1)) > 0:
        raise Busy("Há chamadas em andamento; provisionamento adiado sem interrompê-las.")

def assert_fvx(previous):
    # If the FVX trunk was registered before the reload, it must remain registered.
    old = [line for line in previous.splitlines() if "union-fvx-registration/" in line]
    if old and any("Registered" in line for line in old):
        current = asterisk("pjsip show registrations")
        new = [line for line in current.splitlines() if "union-fvx-registration/" in line]
        if not new or not any("Registered" in line for line in new):
            raise AgentError("Registro FVX não confirmado após o reload; revertendo.")

def apply_job(job, org_id):
    job_id = validate_job(job, org_id)
    guard_timeout_destination('extension',job_id,job['desired_enabled'],job['number'])
    flow_runtime=flow_support()
    if flow_runtime is not None:flow_runtime.guard_target_update(runtime_api(),'extension',job_id,job['desired_enabled'],job['number'])
    endpoint, number = job["endpoint_name"], job["number"]
    if not job['desired_enabled'] and any(queue['enabled'] and any(
            member['endpoint_name']==endpoint for member in queue['members']) for queue in queue_states().values()):
        raise Busy('Remova o ramal das filas ativas antes de desativar; aguardando reconciliacao da fila.')
    state_path = STATE_DIR / "extensions" / (job_id + ".json")
    old_state = state_path.read_bytes() if state_path.exists() else None
    old_master = MASTER_FILE.read_bytes()
    old_dialplan = DIALPLAN_MANAGED.read_bytes() if DIALPLAN_MANAGED.exists() else None
    old_fvx = asterisk("pjsip show registrations")
    assert_no_calls()
    if old_state:
        state = json.loads(old_state)
        if state["endpoint"] != endpoint or state["organization_id"] != org_id:
            raise AgentError("Identidade do ramal mudou; operação bloqueada.")
    else:
        state = {
            "id": job_id, "endpoint": endpoint,
            "organization_id": org_id,
            "password": secrets.token_urlsafe(40),
        }
    state["number"] = number
    state["enabled"] = job["desired_enabled"]
    proposed = render_master([state])
    proposed_routes,route_numbers = render_internal_routes([state]) if old_dialplan is not None else (None,[])
    group = grp.getgrnam("asterisk").gr_gid
    try:
        write_atomic(state_path, json_bytes(state))
        write_atomic(MASTER_FILE, proposed, 0o640, group)
        if proposed_routes is not None:
            write_atomic(DIALPLAN_MANAGED,proposed_routes,0o640,group)
        result = guarded_reload("module reload res_pjsip.so")
        if "reloaded successfully" not in result.lower():
            raise AgentError("Asterisk não confirmou o reload.")
        detail = asterisk("pjsip show endpoint " + endpoint)
        present = bool(re.search(r"(?m)^\s*Endpoint:\s+" + re.escape(endpoint) + r"\b", detail))
        if present != state["enabled"]:
            raise AgentError("Estado do endpoint não corresponde ao solicitado.")
        if proposed_routes is not None:
            output=guarded_reload("dialplan reload")
            if "reloaded" not in output.lower():
                raise AgentError("Falha na recarga do dialplan interno.")
            detail=asterisk("dialplan show " + DIALPLAN_CONTEXT)
            for dial_number in route_numbers:
                if not re.search(r"(?m)^\s*'?" + str(dial_number) + r"'?\s*=>",detail):
                    raise AgentError("Numero interno ausente do Asterisk.")
        assert_fvx(old_fvx)
    except Exception:
        if old_state is None:
            state_path.unlink(missing_ok=True)
        else:
            write_atomic(state_path, old_state)
        write_atomic(MASTER_FILE, old_master, 0o640, group)
        if old_dialplan is not None:
            write_atomic(DIALPLAN_MANAGED,old_dialplan,0o640,group)
            try:
                guarded_reload("dialplan reload")
            except Exception:
                print("CRITICO: falha no rollback do dialplan.",file=sys.stderr)
        try:
            guarded_reload("module reload res_pjsip.so")
        except Exception:
            print("CRÍTICO: falha na recarga de rollback; revise Asterisk manualmente.", file=sys.stderr)
        raise
    print(f"Ramal {number}: configuração {'ativada' if state['enabled'] else 'desativada'} ({endpoint}).")

def encrypt_login_for_browser(request, org_id):
    """RSA-OAEP-SHA256: only the authorized browser's ephemeral key can decrypt."""
    login_id = str(uuid.UUID(str(request["id"])))
    extension_id = str(uuid.UUID(str(request["extension_id"])))
    if request.get("organization_id") != org_id:
        raise AgentError("Solicitação de login pertence a outra empresa.")
    public_key = request.get("public_key_base64")
    if not isinstance(public_key, str) or not (350 <= len(public_key) <= 700):
        raise AgentError("Chave pública de login inválida.")
    try:
        der = base64.b64decode(public_key, validate=True)
    except Exception as exc:
        raise AgentError("Chave pública Base64 inválida.") from exc
    if not 280 <= len(der) <= 510:
        raise AgentError("Chave RSA incompatível.")
    state_file = STATE_DIR / "extensions" / (extension_id + ".json")
    if not state_file.is_file():
        raise AgentError("O ramal vinculado ainda não foi provisionado.")
    state = json.loads(state_file.read_text())
    if state.get("id") != extension_id or state.get("organization_id") != org_id:
        raise AgentError("Vínculo do ramal não corresponde à organização.")
    if not state.get("enabled") or not ENDPOINT_RE.fullmatch(str(state.get("endpoint",""))):
        raise AgentError("Ramal desativado ou inválido.")
    password = state.get("password")
    if not isinstance(password,str) or not PASSWORD_RE.fullmatch(password):
        raise AgentError("Credencial SIP local indisponível.")

    # Temp files must never be logged, copied to /tmp or sent to Supabase in plaintext.
    tmpid = secrets.token_hex(12)
    pubfile = STATE_DIR / (".rsa-public-" + tmpid)
    secretfile = STATE_DIR / (".sip-secret-" + tmpid)
    try:
        write_atomic(pubfile, der, 0o600)
        write_atomic(secretfile, password.encode(), 0o600)
        ciphertext = command("openssl", "pkeyutl", "-encrypt",
            "-pubin", "-keyform", "DER", "-inkey", str(pubfile),
            "-pkeyopt", "rsa_padding_mode:oaep",
            "-pkeyopt", "rsa_oaep_md:sha256",
            "-pkeyopt", "rsa_mgf1_md:sha256",
            "-in", str(secretfile))
        if len(ciphertext) != 256:
            raise AgentError("O navegador exige uma chave RSA de 2048 bits.")
        return login_id, base64.b64encode(ciphertext).decode()
    finally:
        pubfile.unlink(missing_ok=True)
        secretfile.unlink(missing_ok=True)


def strip_ansi(value):
    """Asterisk CLI may emit ANSI colors inside (Not in use) and (Unavailable)."""
    return re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", value)


def _queue_member_state(line):
    """Parse Asterisk queue show state; never treat unknown as available."""
    line = strip_ansi(line)
    if re.search(r"\(paused(?:[:)]|\s)", line, re.IGNORECASE):
        return "paused"
    match = re.search(
        r"\((Not in use|In use|Unavailable|Busy|Ringing|Unknown|On Hold)\)",
        line, re.IGNORECASE,
    )
    if not match:
        return "unknown"
    value = match.group(1).lower()
    return {
        "not in use": "available",
        "in use": "busy",
        "unavailable": "unavailable",
        "busy": "busy",
        "ringing": "ringing",
        "unknown": "unknown",
        "on hold": "busy",
    }[value]


def gather_queue_telemetry():
    """Read-only snapshot. One Asterisk CLI command per agent cycle."""
    states = queue_states()
    active = [(queue_id, state) for queue_id, state in states.items()
              if state["enabled"]]
    if not active:
        return []
    raw = strip_ansi(asterisk("queue show"))
    observed = {}
    current = None
    for line in raw.splitlines():
        header = re.match(r"^(\S+) has (\d+) calls?\b", line)
        if header:
            current = header.group(1)
            observed[current] = {"waiting": min(int(header.group(2)), 500),
                                 "lines": []}
        elif current is not None:
            observed[current]["lines"].append(line)
    result = []
    for queue_id,state in active[:10]:
        name = queue_identity(queue_id)
        snapshot = observed.get(name)
        members = []
        for member in sorted(state["members"], key=lambda m: m["position"]):
            endpoint = member["endpoint_name"]
            status = "unknown"
            if snapshot:
                for line in snapshot["lines"]:
                    if re.search(r"\(PJSIP/"+re.escape(endpoint)+r"\)",line):
                        status = _queue_member_state(line)
                        break
            members.append({"number": member["number"], "state": status})
        result.append({
            "queue_id":queue_id,
            "queue_state":"active" if snapshot else "missing",
            "waiting_count":snapshot["waiting"] if snapshot else 0,
            "members":members,
        })
    return result


def parse_extension_presence(raw, endpoints):
    """Observe only server-assigned endpoints. A malformed snapshot never means offline."""
    if not isinstance(raw, str):
        raise AgentError("Snapshot de ramais inválido.")
    rows = {}
    count = 0
    for line in raw.splitlines():
        line = line.strip()
        if not line.startswith("Contact:"):
            continue
        body = line[len("Contact:"):].strip()
        if body.startswith("<Aor/"):
            continue
        match = re.fullmatch(r"([^/\s]+)/\S+\s+\S+\s+(\S+)\s+\S+", body)
        if not match:
            raise AgentError("Estado PJSIP inesperado.")
        endpoint, status = match.groups()
        count += 1
        if endpoint not in endpoints:
            continue
        state = {"avail": "online", "unavail": "offline",
                 "nonqual": "unknown", "unknown": "unknown"}.get(status.lower(), "unknown")
        # An endpoint with more than one contact is online if any is reachable.
        previous = rows.get(endpoint, "offline")
        rank = {"offline": 0, "unknown": 1, "online": 2}
        rows[endpoint] = max((previous, state), key=rank.__getitem__)
    summary = re.search(r"(?m)^\s*Objects found:\s*(\d+)\s*$", raw)
    empty = bool(re.search(r"(?m)^\s*No objects found\.?\s*$", raw))
    if not ((summary and int(summary.group(1)) == count) or (empty and count == 0)):
        raise AgentError("Lista de contatos PJSIP incompleta.")
    return [{"endpoint_name": endpoint, "state": rows.get(endpoint, "offline")}
            for endpoint in sorted(endpoints)]


# Server inventory is from the last authenticated poll, never from other tenants' contacts.
_PRESENCE_ENDPOINTS = {}



def remember_presence_inventory(config, payload):
    endpoints = payload.get("history_endpoints")
    if not isinstance(endpoints, list) or len(endpoints) > 1200:
        _PRESENCE_ENDPOINTS.pop(config["organization_id"], None)
        return
    _PRESENCE_ENDPOINTS[config["organization_id"]] = {
        value for value in endpoints if isinstance(value, str) and
        (ENDPOINT_RE.fullmatch(value) or value == "union-301")
    }


def availability_capability():
    try:
        from queue_availability import process_jobs
        return 2, process_jobs
    except Exception:
        # Partial installation must not advertise commands it cannot execute.
        return 1, None


def _verify_loaded_context(context,source,numbers,includes):
    from collections import Counter
    output=strip_ansi(asterisk('dialplan show '+context))
    if not re.search(r"\[ Context '"+re.escape(context)+r"' created by 'pbx_config' \]",output):
        raise AgentError('Contexto isolado nao carregado.')
    actual_includes=re.findall(r"(?m)^\s*Include\s*=>\s*'([^']+)'",output)
    if Counter(actual_includes)!=Counter(includes):raise AgentError('Inclusoes de contexto nao isoladas.')
    observed=re.findall(r"(?m)^\s*'([^']+)'\s*=>",output)
    if Counter(observed)!=Counter(str(number) for number in numbers):
        raise AgentError('Destinos carregados divergem do perfil.')
    expected=[];current_extension=None;priorities={}
    for line in source.decode().splitlines():
        line=line.strip()
        if line.startswith('exten =>'):
            current_extension,priority,application=line.split('=>',1)[1].strip().split(',',2)
        elif line.startswith('same =>'):
            priority,application=line.split('=>',1)[1].strip().split(',',1)
        else:continue
        match=re.fullmatch(r'(n|[0-9]+)(?:\(([A-Za-z0-9_-]+)\))?',priority)
        if not match or current_extension is None:raise AgentError('Prioridade esperada invalida.')
        number=priorities.get(current_extension,0)+1 if match[1]=='n' else int(match[1])
        priorities[current_extension]=number
        expected.append((current_extension,number,match[2] or '',application))
    actual=[];current_extension=None
    for line in output.splitlines():
        match=re.match(r"^\s*(?:'([^']+)'\s*=>\s*)?(?:\[([^\]]+)\]\s*)?([0-9]+)\.\s+(.+?)\s+\[",line)
        if not match:continue
        if match[1] is not None:current_extension=match[1]
        actual.append((current_extension,int(match[3]),match[2] or '',match[4]))
    if Counter(actual)!=Counter(expected):raise AgentError('Aplicacoes carregadas divergem do perfil.')


def verify_profile_runtime():
    """Read the files AND the running engine before advertising tenant commands."""
    with operation_lock():
        _verify_profile_runtime_locked()


def endpoint_matches_profile(detail):
    detail=strip_ansi(detail)
    contexts=re.findall(r'(?m)^\s*context\s*:\s*([^\s]+)\s*$',detail)
    # Sorcery may expand set_var into its individual field names in CLI output.
    transfers=re.findall(r'(?m)^\s*TRANSFER_CONTEXT\s*:\s*([^\s]+)\s*$',detail)
    for value in re.findall(r'(?m)^\s*set_var\s*:\s*([^\r\n]*)$',detail):
        transfers.extend(item.strip().split('=',1)[1] for item in value.split(',')
                         if item.strip().startswith('TRANSFER_CONTEXT='))
    modes=call_mode_support()
    expected=modes.source_context(runtime_api()) if modes is not None else DIALPLAN_CONTEXT
    return contexts==[expected] and transfers==[expected]


def _verify_profile_runtime_locked():
    """Caller holds the global operation lock, including the operator audit."""
    if PROFILE_ID is None:raise AgentError('A verificacao exige perfil isolado.')
    ensure_queue_control_ready()
    for path,include in ((PJSIP_FILE,INCLUDE),(DIALPLAN_MAIN,DIALPLAN_FILE_INCLUDE),(QUEUE_MAIN,QUEUE_MAIN_INCLUDE)):
        if path.is_symlink() or not path.is_file() or path.read_text().splitlines().count(include)!=1:
            raise AgentError('Inclusao exata do perfil nao confirmada.')
    queues,routes,_,queue_numbers=render_queue_configs()
    internal,numbers=render_internal_routes()
    for path,expected in ((MASTER_FILE,render_master()),(DIALPLAN_MANAGED,internal),
                          (QUEUE_FILE,queues),(QUEUE_TEST_FILE,routes)):
        if path.is_symlink() or not path.is_file() or path.read_bytes()!=expected:
            raise AgentError('Arquivos isolados divergem do estado local.')
    flow_runtime=flow_support()
    flow_file,flow_dispatch,_=flow_runtime.attachment(runtime_api()) if flow_runtime is not None else (None,None,None)
    includes=[QUEUE_TEST_CONTEXT]+([flow_dispatch] if flow_file is not None and flow_file.is_file() else [])
    trunk_runtime=trunk_support()
    if trunk_runtime is not None:
        trunk_file,trunk_context,_=trunk_runtime.attachment(runtime_api())
        trunk_paths=trunk_runtime.paths(runtime_api())
        if any(path.exists() or path.is_symlink() for path in trunk_paths[:3]):
            if trunk_file.is_file():includes.append(trunk_context)
            trunk_runtime.verify(runtime_api(),PROFILE_ID)
    if universal_support() is not None:
        from universal_runtime_adapter import internal_attachment
        if internal_attachment(runtime_api()):
            from universal_telephony import context as universal_context
            includes.append(universal_context(PROFILE_ID))
    _verify_loaded_context(DIALPLAN_CONTEXT,internal,numbers+[900],includes)
    if flow_file is not None and flow_file.is_file():flow_runtime.verify(runtime_api(),PROFILE_ID)
    _verify_loaded_context(QUEUE_TEST_CONTEXT,routes,sorted(queue_numbers),[])
    deadline=time.monotonic()+10
    for path in (STATE_DIR/'extensions').glob('*.json'):
        if time.monotonic()>deadline:raise Busy('Validacao do perfil excedeu o prazo.')
        state=json.loads(path.read_text())
        if not state['enabled']:continue
        detail=strip_ansi(asterisk('pjsip show endpoint '+state['endpoint']))
        if not endpoint_matches_profile(detail):
            raise AgentError('Endpoint ou transferencia fora do contexto isolado.')
    for identity,queue in queue_states().items():
        if time.monotonic()>deadline:raise Busy('Validacao do perfil excedeu o prazo.')
        validate_queue_member_ownership(queue,PROFILE_ID)
        verify_queue_members(queue,asterisk('queue show '+queue_identity(identity)))


def runtime_capability(protocol):
    if PROFILE_ID is None:return {'protocol_version':protocol}
    if protocol!=2:return {'protocol_version':1}
    deadline=time.monotonic()+8.0
    while True:
        try:
            verify_profile_runtime()
            break
        except OperationLockBusy:
            # The observer and other organizations may hold the shared lock.
            # Retry only contention, never reuse a cached isolation proof.
            remaining=deadline-time.monotonic()
            if remaining<=0:raise
            time.sleep(min(remaining,0.15+secrets.randbelow(200)/1000))
        except Exception as exc:
            print('Admissao isolada indisponivel: '+type(exc).__name__,file=sys.stderr)
            return {'protocol_version':1}
    return {'protocol_version':3,'profile_id':PROFILE_ID,'profile_context':DIALPLAN_CONTEXT}


# Heartbeats continuam a cada 30s. Relatórios de estado idêntico só
# precisam de reconciliação periódica; uma nova revisão sai imediatamente.
_SENT_REPORT_STATES = {}
_NEXT_RECORDING_HOUSEKEEP_AT = 0.0


def _should_send_report(kind, report, interval_seconds=180):
    if not isinstance(report, dict):
        return True
    if report.get('status') == 'failed':
        return True
    key = (str(STATE_DIR), kind)
    fingerprint = json.dumps(report, sort_keys=True, separators=(',', ':'))
    previous = _SENT_REPORT_STATES.get(key)
    return previous is None or previous[0] != fingerprint or time.monotonic()-previous[1] >= interval_seconds


def _mark_report_sent(kind, report):
    key = (str(STATE_DIR), kind)
    fingerprint = json.dumps(report, sort_keys=True, separators=(',', ':'))
    _SENT_REPORT_STATES[key] = (fingerprint, time.monotonic())


def cycle(dry_run=False):
    global _NEXT_RECORDING_HOUSEKEEP_AT
    config = json.loads(AGENT_CONFIG.read_text())
    validate_profile_config(config)
    try:
        telemetry = [] if dry_run else gather_queue_telemetry()
    except Exception as exc:
        # Failed telemetry must never block provisioning or browser login.
        print("Telemetria indisponivel: "+type(exc).__name__, file=sys.stderr)
        telemetry = []
    protocol, availability_processor = availability_capability()
    try:
        capabilities=runtime_capability(protocol)
    except OperationLockBusy:
        # No poll this cycle: the previous verified proof expires naturally.
        # Never advertise protocol 3 without a new check, or revoke it for
        # momentary contention. Real validation failures still send protocol 1.
        print('Admissao adiada: bloqueio local ocupado',file=sys.stderr)
        return
    if capabilities['protocol_version']==1:availability_processor=None
    try:
        from flow_runtime import capability as flow_capability
        capabilities['features']=flow_capability(runtime_api(),config['organization_id'])
    except Exception:
        capabilities['features']=[]
    if capabilities['protocol_version']==3:
        trunk_runtime=trunk_support()
        if trunk_runtime is not None:
            capabilities['features'].extend(trunk_runtime.capability(runtime_api(),config['organization_id']))
    recording=None
    if capabilities['protocol_version'] in (2,3):
        try:
            recording=recording_support()
            if recording is not None:
                capabilities['features'].extend(recording.capability(runtime_api(),config['organization_id']))
                if 'recordings_v1' in capabilities['features']:
                    pending=recording.report(runtime_api())
                    if pending is not None and _should_send_report('recording', pending):capabilities['recording_report']=pending
        except Exception:
            recording=None
    legacy=None
    if capabilities['protocol_version']==2 and PROFILE_ID is None:
        try:
            legacy=legacy_trunk_support()
            if legacy is not None:
                capabilities['features'].extend(legacy.capability(runtime_api(),config['organization_id']))
                if 'legacy_trunks_v1' in capabilities['features']:
                    capabilities['legacy_trunk_reports']=legacy.report(runtime_api(),config['organization_id'])
        except Exception:
            legacy=None
    modes=None
    if capabilities['protocol_version'] in (2,3):
        try:
            modes=call_mode_support()
            if modes is not None:
                capabilities['features'].extend(modes.capability(runtime_api(),config['organization_id']))
                if 'call_modes_v2' in capabilities['features']:
                    pending=modes.report(runtime_api())
                    if pending is not None and _should_send_report('call_modes', pending):capabilities['call_modes_report']=pending
        except Exception:
            modes=None
    universal=universal_capabilities(capabilities,config)
    if capabilities["protocol_version"] in (2,3) and "flows-v1" in capabilities["features"] and len(capabilities["features"])<32:
        try:
            from standard_reception import pack_ready
            if pack_ready():
                capabilities["features"].append("queue-reception-v1")
                if len(capabilities["features"])<32:capabilities["features"].append("queue-routing-v1")
        except (ImportError,OSError):
            pass  # Incomplete installation must not interrupt existing calls or login.
    catalog=None
    if "queue-reception-v1" in capabilities["features"] and len(capabilities["features"])<32:
        try:
            catalog=catalog_support()
            if catalog is not None and catalog.capability():
                capabilities["features"].append("audio-catalog-v1")
                if len(capabilities["features"])<32:
                    capabilities["audio_defaults"]=catalog.defaults_report(runtime_api(),config["organization_id"])
                    capabilities["features"].append("audio-defaults-v1")
                manifest=None if dry_run else catalog.sync_request(config["organization_id"],
                                                                  defaults=catalog.catalog_defaults(runtime_api()))
                if manifest is not None:capabilities["audio_sync"]=manifest
        except Exception as exc:
            print("Catalogo de audios indisponivel: "+type(exc).__name__,file=sys.stderr)
    payload = signed_request({"action":"poll", "telemetry": telemetry, **capabilities})
    if catalog is not None and not dry_run:
        # Antes dos trabalhos: a fila e sempre aplicada com o aviso padrao vigente.
        try:
            catalog.apply_defaults(runtime_api(),payload.get("audio_defaults"))
            catalog.publish_defaults(runtime_api(),config,payload.get("audio_defaults_publish"))
        except Exception as exc:
            print("Avisos padrao nao sincronizados: "+type(exc).__name__,file=sys.stderr)
        try:
            catalog.publish_requested(runtime_api(),config,payload.get("preview_publish"))
        except Exception as exc:
            # A previa nunca pode atrapalhar ramais, filas ou login.
            print("Previa nao publicada: "+type(exc).__name__,file=sys.stderr)
    remember_presence_inventory(config, payload)
    if "universal_report" in capabilities:_mark_report_sent("universal",universal_report_state(capabilities["universal_report"]))
    for kind, field in (('recording', 'recording_report'), ('call_modes', 'call_modes_report')):
        if field in capabilities:
            _mark_report_sent(kind, capabilities[field])
    jobs = payload.get("jobs", [])
    if not isinstance(jobs, list) or len(jobs) > 10:
        raise AgentError("Resposta de jobs inválida.")
    queue_jobs = payload.get("queue_jobs", [])
    if not isinstance(queue_jobs,list) or len(queue_jobs)>10:
        raise AgentError("Resposta de filas invalida.")
    logins = payload.get("login_requests", [])
    if not isinstance(logins, list) or len(logins) > 10:
        raise AgentError("Resposta de solicitações de acesso inválida.")
    if not jobs and not logins and not queue_jobs and dry_run:
        print("Sem ramais, filas ou solicitações de acesso pendentes.")
    for job in jobs:
        try:
            validate_job(job, config["organization_id"])
            if dry_run:
                print(f"Prévia: ramal {job['number']}, ativar={job['desired_enabled']}, endpoint={job['endpoint_name']}")
                continue
            with operation_lock():
                apply_job(job, config["organization_id"])
            status, error = "applied", None
        except Busy as exc:
            print(str(exc))
            continue
        except Exception as exc:
            status, error = "failed", str(exc)[:220]
            print("Falha no provisionamento: " + error, file=sys.stderr)
        if not dry_run:
            reply = signed_request({"action":"report", "id":job["id"], "version":job["updated_at"],
                                    "status":status, "error":error})
            if reply.get("stale"):
                print("Cadastro modificado durante a aplicação; versão nova será processada.")
            elif not reply.get("accepted"):
                raise AgentError("Ponte não confirmou a versão do ramal.")

    for queue in queue_jobs:
        try:
            validate_queue_job(queue,config["organization_id"])
            if dry_run:
                print("Previa: fila interna "+
                  str(queue["test_extension"])+" com "+str(len(queue["members"]))+" ramais.")
                continue
            with operation_lock():
                if "reception" in queue and "queue-reception-v1" not in capabilities["features"]:raise AgentError("Recepcao indisponivel.")
                apply_managed_queue_job(queue,config["organization_id"])
            status,error="applied",None
        except Busy as exc:
            print(str(exc))
            continue  # Mantem a fila pendente; nao interrompe chamadas existentes.
        except Exception as exc:
            status,error="failed",str(exc)[:220]
            print("Falha no provisionamento da fila: "+type(exc).__name__,file=sys.stderr)
        if not dry_run:
            result=signed_request({"action":"report_queue",
              "id":queue["id"],"version":queue["updated_at"],
              "status":status,"error":error})
            if result.get("stale"):
                print("Fila alterada durante o provisionamento; uma nova versao sera aplicada.")
            elif not result.get("accepted"):
                raise AgentError("A ponte nao confirmou a fila.")

    for login in logins:
        try:
            if dry_run:
                print("Prévia: entrega segura de credencial pendente (sem mostrar senha).")
                continue
            login_id, ciphertext = encrypt_login_for_browser(login, config["organization_id"])
            result = signed_request({
                "action": "report_login",
                "id": login_id,
                "ciphertext": ciphertext,
            })
            if not result.get("accepted"):
                print("Solicitação expirada ou invalidada; nenhuma senha foi entregue.")
        except Exception as exc:
            # Do not include any credentials in diagnostic logs.
            print("Entrega criptografada adiada: " + type(exc).__name__, file=sys.stderr)

    # Availability is opt-in and runs after provisioning and secure logins. No
    # global queue commands and no reload are needed to pause one exact member.
    if not dry_run:
        try:
            availability_jobs = payload.get("availability_jobs", [])
            if availability_jobs and availability_processor is not None:
                with operation_lock():
                    results = availability_processor(availability_jobs, config["organization_id"], queue_states())
                if results:
                    signed_request({"action":"report_availability", "results":results})
        except Exception as exc:
            print("Disponibilidade adiada: " + type(exc).__name__, file=sys.stderr)

    # Optional metadata delivery runs after all phone operations. No CDR backend
    # means no work, and a failure does not block provisioning or secure logins.
    if not dry_run:
        try:
            endpoints = payload.get("history_endpoints")
            if (isinstance(endpoints, list) and 0 < len(endpoints) <= 1200 and
                    all(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,80}", value)
                        for value in endpoints)):
                from call_history import sync_history
                sync_history(Path("/var/log/asterisk/cdr-custom/union-calls.csv"),
                             STATE_DIR / "call-history-cursor.json", set(endpoints),
                             lambda records: signed_request({"action": "report_calls", "records": records}))
        except Exception as exc:
            print("Historico adiado: " + type(exc).__name__, file=sys.stderr)

    # Whole snapshots are independent of extension jobs and never expose SIP
    # credentials to progress logs or reports. Legacy Union never enters here.
    if not dry_run and 'sip_trunks' in payload and 'sip_trunks_v1' in capabilities.get('features',[]):
        try:
            trunk_runtime=trunk_support()
            results=trunk_runtime.apply_snapshot(runtime_api(),payload['sip_trunks'],config['organization_id'])
            if results:
                signed_request({'action':'report_sip_trunks','results':results})
        except Busy:
            pass
        except Exception as exc:
            print('Troncos adiados: '+type(exc).__name__,file=sys.stderr)
            results=trunk_runtime.failure_reports(payload['sip_trunks'],config['organization_id'])
            if results:
                signed_request({'action':'report_sip_trunks','results':results})

    # Existing line controls are signed and prepared explicitly. They never
    # rewrite credentials, dialplan, or another organization's files.
    if not dry_run and legacy is not None and 'legacy_trunks' in payload and 'legacy_trunks_v1' in capabilities.get('features',[]):
        try:
            legacy.apply_snapshot(runtime_api(),payload['legacy_trunks'],config['organization_id'])
        except Busy:
            pass
        except Exception as exc:
            print('Controle do tronco existente adiado: '+type(exc).__name__,file=sys.stderr)

    if not dry_run and modes is not None and 'call_modes' in payload and 'call_modes_v2' in capabilities.get('features',[]):
        snapshot=payload['call_modes']
        prior=modes.report(runtime_api())
        try:
            if not (prior and prior['status']=='failed' and prior['revision']==snapshot['revision']):
                modes.apply_snapshot(runtime_api(),snapshot,config['organization_id'])
                modes.report(runtime_api(),{'revision':snapshot['revision'],'status':'applied'})
        except Busy:
            pass
        except Exception as exc:
            print('Permissoes dos ramais adiadas: '+type(exc).__name__,file=sys.stderr)
            modes.report(runtime_api(),{'revision':snapshot['revision'],'status':'failed'})

    if not dry_run and universal is not None and 'universal_telephony' in payload and 'universal_telephony_v1' in capabilities.get('features',[]):
        try:
            with operation_lock():universal.apply_snapshot(runtime_api(),payload['universal_telephony'],config['organization_id'])
        except Busy:pass
        except Exception as exc:
            print('Telefonia universal adiada: '+type(exc).__name__,file=sys.stderr)

    # Media work runs last so slow downloads cannot delay browser credentials.
    flow_jobs=payload.get('flow_jobs',[])
    if not isinstance(flow_jobs,list) or len(flow_jobs)>10:raise AgentError('Resposta de fluxos invalida.')
    for state in flow_jobs:
        try:
            if 'flows-v1' not in capabilities.get('features',[]):raise AgentError('Fluxos indisponiveis neste agente.')
            if dry_run:
                print('Previa: fluxo interno pendente; nenhuma configuracao aplicada.')
                continue
            from flow_runtime import apply as apply_flow
            apply_flow(runtime_api(),state,config['organization_id'])
            status,error='applied',None
        except Busy:
            continue
        except Exception as exc:
            status,error='failed','Nao foi possivel aplicar o fluxo: '+type(exc).__name__
            # Keep cloud errors generic; only bounded, known validation messages in local logs.
            from call_flows import FlowError
            from flow_runtime import FlowRuntimeError
            detail=str(exc)[:240] if isinstance(exc,(FlowError,FlowRuntimeError,AgentError)) else type(exc).__name__
            print('Fluxo nao aplicado: '+detail,file=sys.stderr,flush=True)
        if not dry_run:
            flow=state.get('flow',{}) if isinstance(state,dict) else {}
            result=signed_request({'action':'report_flow','id':flow.get('id'),
                                  'version':flow.get('updated_at'),'status':status,'error':error})
            if not (result.get('accepted') or result.get('stale')):raise AgentError('Ponte nao confirmou o fluxo.')

    # Recording policy and media run last. No capture is enabled by installation,
    # and a media failure cannot delay this cycle's delivered browser logins.
    if not dry_run and recording is not None and 'recording_policy' in payload and 'recordings_v1' in capabilities.get('features',[]):
        try:
            recording.apply_snapshot(runtime_api(),payload['recording_policy'],config['organization_id'])
        except Busy:
            pass
        except Exception as exc:
            print('Gravacoes adiadas: '+type(exc).__name__,file=sys.stderr)
            policy=payload.get('recording_policy')
            try:
                if isinstance(policy,dict):recording.report(runtime_api(),{'revision':policy['revision'],'status':'failed','error':'Nao foi possivel aplicar a politica.'})
            except Exception:
                pass
        try:
            if (recording.CONFIG_ROOT/(config['organization_id']+'.json')).exists():
                from recording_upload import sync
                sync(runtime_api(),config['organization_id'],set(payload.get('history_endpoints',[])))
        except Exception as exc:
            print('Envio de gravacao adiado: '+type(exc).__name__,file=sys.stderr)

    # Expiry is independent of capture/upload success. In particular, an old
    # malformed file or failed transfer must never block platform housekeeping.
    if (not dry_run and (STATE_DIR/'recordings-runtime.json').exists()
            and time.monotonic() >= _NEXT_RECORDING_HOUSEKEEP_AT):
        try:
            from recording_upload import housekeep
            errors = housekeep(runtime_api(),platform=PROFILE_ID is None)
            for error_type in errors:
                print('Retencao adiada: '+error_type,file=sys.stderr)
            # Sem arquivos vencidos, não chamar Supabase em todo poll.
            # Em falha, tentar novamente após 60s.
            _NEXT_RECORDING_HOUSEKEEP_AT = time.monotonic()+(60 if errors else 900)
        except Exception as exc:
            _NEXT_RECORDING_HOUSEKEEP_AT = time.monotonic()+60
            print('Retencao adiada: '+type(exc).__name__,file=sys.stderr)


def main():
    parser=argparse.ArgumentParser(description="Agente assinado Union PABX (sem porta pública)")
    parser.add_argument('--profile',help='UUID da organizacao; omitir somente para o perfil legado Union')
    actions=parser.add_subparsers(dest="action",required=True)
    actions.add_parser("init")
    actions.add_parser("public-key")
    actions.add_parser("internal-routes")
    actions.add_parser("queues-init")
    actions.add_parser("sip-trunks-init")
    actions.add_parser("universal-telephony-init")
    actions.add_parser("recordings-init")
    mode_init=actions.add_parser('call-modes-init')
    mode_init.add_argument('--snapshot-file',required=True)
    legacy_init=actions.add_parser("legacy-trunks-init")
    legacy_init.add_argument('--trunk-id',required=True)
    configure_action=actions.add_parser("configure")
    configure_action.add_argument("agent_id")
    configure_action.add_argument("organization_id")
    once=actions.add_parser("once")
    once.add_argument("--dry-run",action="store_true")
    actions.add_parser("run")
    args=parser.parse_args()
    try:
        if args.profile is not None:
            # init/configure criam o perfil isolado; as demais acoes resolvem onde a central ja esta.
            if args.action in ('init','configure'):select_profile(args.profile)
            else:select_organization(args.profile,pending_ok=args.action=='public-key')
        if args.action=="public-key":
            print(PUBLIC_KEY.read_text().strip())
        else:
            require_root()
            from process_lock import exclusive
            with exclusive(STATE_DIR/'instance.lock'):
                if args.action in ('init','internal-routes','queues-init'):
                    with operation_lock():
                        {'init':init,'internal-routes':install_internal_routes,'queues-init':install_queues}[args.action]()
                elif args.action=='universal-telephony-init':
                    from universal_runtime_adapter import prepare
                    from universal_telephony_runtime import init as init_universal
                    org=json.loads(AGENT_CONFIG.read_text())['organization_id']
                    with operation_lock():
                        prepare(runtime_api(),org)
                        init_universal(runtime_api(),org)
                elif args.action=='sip-trunks-init':
                    from sip_trunk_runtime import init as init_trunks
                    init_trunks(runtime_api(),PROFILE_ID)
                elif args.action=='recordings-init':
                    from recording_runtime import init as init_recordings
                    init_recordings(runtime_api(),json.loads(AGENT_CONFIG.read_text())['organization_id'])
                elif args.action=='call-modes-init':
                    from call_mode_runtime import init as init_call_modes
                    from recording_runtime import trusted
                    snapshot_file=Path(args.snapshot_file)
                    trusted(snapshot_file,True)
                    init_call_modes(runtime_api(),json.loads(AGENT_CONFIG.read_text())['organization_id'],json.loads(snapshot_file.read_text()))
                elif args.action=='legacy-trunks-init':
                    from legacy_trunks import init as init_legacy_trunk
                    init_legacy_trunk(runtime_api(),json.loads(AGENT_CONFIG.read_text())['organization_id'],args.trunk_id)
                elif args.action=="configure":
                    configure(args.agent_id,args.organization_id)
                elif args.action=="once":
                    cycle(args.dry_run)
                elif args.action=="run":
                    try:
                        from extension_presence import Watcher
                        watcher=Watcher()
                    except Exception:
                        watcher=None
                        print('Observador de ramais indisponivel; operacao normal preservada.',file=sys.stderr)
                    try:
                        while True:
                            try:
                                cycle()
                            except Exception as exc:
                                print("Agente: " + str(exc),file=sys.stderr,flush=True)
                            if watcher is None:
                                time.sleep(30)
                                continue
                            try:
                                config=json.loads(AGENT_CONFIG.read_text())
                                watcher.sync_inventory(_PRESENCE_ENDPOINTS.get(config["organization_id"],set()))
                            except Exception:
                                time.sleep(30)
                                continue
                            until=time.monotonic()+30
                            def report_presence(items):
                                if not items:return
                                reply=signed_request({"action":"report_extension_presence","extension_presence":items})
                                if reply.get("accepted") is not True:
                                    raise AgentError("Presença não confirmada.")
                            while time.monotonic()<until:
                                watcher.step(lambda endpoints:parse_extension_presence(strip_ansi(asterisk("pjsip show contacts")),endpoints),
                                             report_presence,min(0.25,until-time.monotonic()))
                    finally:
                        if watcher is not None:watcher.close()
    except Exception as exc:
        print("Erro: " + str(exc),file=sys.stderr)
        return 1
    return 0

if __name__=="__main__":
    raise SystemExit(main())
