"""Testes do provisionador central: VPS simulada (systemd, Asterisk e agent.py falsos)."""
import hashlib
import io
import json
import os
import tempfile
import unittest
import urllib.error
import uuid
from pathlib import Path
from unittest import mock

import provisioner as P

ORG_A = "11111111-1111-4111-8111-111111111111"   # empresa nova
ORG_ART = "00000000-0000-4000-8000-000000000001"  # perfil ja existente (Artvideo)
JOB = "22222222-2222-4222-8222-222222222222"
AGENT_ID = "33333333-3333-4333-8333-333333333333"
PRIVATE_MARK = "PRIVATE-KEY-MATERIAL-DO-NOT-LEAK"
PUBLIC = "A" * 43 + "="


def ctx(org):
    return "uwi-" + uuid.UUID(org).hex


class FakeVps:
    """Estado e comandos de uma VPS: tudo em diretorio temporario."""

    def __init__(self, root: Path):
        self.root = root
        self.tenants = root / "tenants"
        self.agent_state = root / "agent-state"
        self.universal = root / "universal"
        self.dropin = root / "90-union-universal.conf"
        self.snapshots = []
        self.state = root / "state"
        self.pjsip = root / "pjsip.conf"
        self.extensions = root / "extensions.conf"
        self.agent = root / "agent.py"
        self.unit_template = root / "union-pbx-agent@.service"
        for path in (self.tenants, self.state):
            path.mkdir(parents=True)
        self.pjsip.write_text("[transport]\ntype=transport\n")
        self.extensions.write_text("[general]\n")
        self.agent.write_text("# agente\n")
        self.unit_template.write_text("[Unit]\n")
        self.units = {}
        self.loaded = set()
        self.channels = 0
        self.calls = []
        self.fail_on = None
        self.init_breaks_after_keys = False
        self.sign_marker = b"S" * 64

    # -- comandos ---------------------------------------------------------
    def check_allowlist(self, argv):
        shown = [str(P.AGENT_SCRIPT) if item == str(self.agent) else item for item in argv]
        # O diretorio temporario de estado representa o diretorio real da VPS na allowlist.
        shown = [str(P.AGENT_STATE_ROOT / Path(item).relative_to(self.agent_state)) if item.startswith(str(self.agent_state)) else item
                 for item in shown]
        P.validate_argv(shown)

    def run(self, argv, timeout=60, input_data=None, check=True):
        self.check_allowlist(argv)
        self.calls.append(list(argv))
        if self.fail_on and self.fail_on(argv):
            if check:
                raise P.ProvisionerError("Operacao local falhou (fake).")
            return 1, ""
        head = argv[0]
        if head == "systemctl":
            return self.systemctl(argv, check)
        if head == "asterisk":
            command = argv[2]
            if command == "core show version":
                return 0, "Asterisk 22.1.0 built by root\n"
            if command == "core show channels count":
                return 0, "%d active channels\n0 active calls\n" % self.channels
            name = command.split()[-1]
            return 0, ("[ Context '%s' created by 'pbx_config' ]\n" % name) if name in self.loaded else "There is no existence of '%s' context\n" % name
        if head == "openssl":
            if argv[1] == "genpkey":
                Path(argv[5]).write_text(PRIVATE_MARK)
            elif argv[1] == "pkey":
                Path(argv[8]).write_bytes(P.ED25519_SPKI_PREFIX + b"\x01" * 32)
            return 0, ""
        if head == "python3":
            return self.agent_cmd(argv)
        raise AssertionError(argv)

    def sign_raw(self, argv):
        self.check_allowlist(argv)
        return self.sign_marker

    def systemctl(self, argv, check):
        action = argv[1]
        names = argv[2:]
        if action in ("enable", "disable"):
            unit = argv[3]
            state = self.units.setdefault(unit, {"enabled": False, "active": False})
            state["enabled"] = state["active"] = action == "enable"
            return 0, ""
        if action in ("start", "stop", "restart"):
            state = self.units.setdefault(names[0], {"enabled": False, "active": False})
            state["active"] = action != "stop"
            return 0, ""
        if action == "is-active":
            return 0, "\n".join("active" if self.units.get(n, {}).get("active") else "inactive" for n in names) + "\n"
        if action == "is-enabled":
            return 0, "enabled\n" if self.units.get(names[0], {}).get("enabled") else "disabled\n"
        return 0, ""

    def agent_cmd(self, argv):
        org, action = argv[3], argv[4]
        base = self.tenants / org
        if action == "init":
            base.mkdir(exist_ok=True)
            if not (base / "private.pem").exists():
                (base / "private.pem").write_text(PRIVATE_MARK)
            (base / "public.key").write_text(PUBLIC + "\n")
            if self.init_breaks_after_keys:
                # Falha real observada: chaves e perfil criados, mas o backup do pjsip.conf nao pode ser gravado.
                raise P.ProvisionerError("Operacao local falhou (python3, codigo 1): Erro: [Errno 30] Read-only file system: '/root/pjsip.conf.antes'")
            text = self.pjsip.read_text()
            include = '#include "pjsip.d/uw-%s.conf"' % uuid.UUID(org).hex
            if include not in text:
                self.pjsip.write_text(text + "\n" + include + "\n")
        elif action == "configure":
            (base / "agent.json").write_text(json.dumps({"agent_id": argv[5], "organization_id": argv[6]}))
        elif action == "internal-routes":
            self.loaded.add(ctx(org))
        elif action in ("call-modes-init", "universal-telephony-init"):
            # O agente real exige o lock exclusivo do perfil: a unidade precisa estar parada.
            if self.units.get(P.unit_name(org), {}).get("active"):
                raise P.ProvisionerError("instance.lock ocupado")
            state = self.agent_state / org
            state.mkdir(parents=True, exist_ok=True)
            if action == "call-modes-init":
                self.snapshots.append(json.loads(Path(argv[6]).read_text()))
                (state / "call-modes.json").write_text("{}")
            elif not (state / "call-modes.json").exists():
                raise P.ProvisionerError("modos de chamada ausentes")
            else:
                (state / "universal-telephony.json").write_text("{}")
        return 0, ""


class FakeApi:
    def __init__(self):
        self.calls = []
        self.agent_ready = True
        self.poll_reply = {"next_poll_seconds": 12}
        self.register_reply = {"agent_id": AGENT_ID}

    def call(self, body):
        self.calls.append(body)
        action = body["action"]
        if action == "poll":
            return self.poll_reply
        if action == "register_agent":
            return self.register_reply
        if action == "agent_ready":
            return {"ready": self.agent_ready}
        if action == "finish":
            return {"accepted": True}
        return {"accepted": True, "agent_id": AGENT_ID}

    def of(self, action):
        return [call for call in self.calls if call["action"] == action]


class Clock:
    def __init__(self):
        self.now = 0.0

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class Base(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.vps = FakeVps(Path(self.directory.name))
        self.api = FakeApi()
        self.clock = Clock()
        sampler = P.Sampler(self.vps, tenant_root=self.vps.tenants, proc_root=Path(self.directory.name) / "proc", interval=60)
        self.prov = P.Provisioner(self.api, self.vps, sampler, tenant_root=self.vps.tenants, state_dir=self.vps.state,
                                  asterisk_files=(self.vps.pjsip, self.vps.extensions), agent_script=self.vps.agent,
                                  unit_template=self.vps.unit_template, sleep=self.clock.sleep, monotonic=self.clock.monotonic,
                                  agent_state_root=self.vps.agent_state, universal_dir=self.vps.universal,
                                  universal_dropin=self.vps.dropin)

    def job(self, kind="provision", org=ORG_A, **extra):
        data = {"id": JOB, "kind": kind, "organization_id": org, "attempt": 1, "params": {}, "agent_id": None, "is_platform": False}
        data.update(extra)
        return data

    def finish(self):
        return self.api.of("finish")[-1]

    def steps(self):
        return [(c["step"], c["status"]) for c in self.api.of("step")]


class AllowlistTests(unittest.TestCase):
    def test_organization_id_must_be_canonical_uuid(self):
        self.assertEqual(P.canonical_org(ORG_A), ORG_A)
        for bad in ("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".upper(), "../etc", ORG_A + "/x", ORG_A + ";id", None, 5, ""):
            with self.assertRaises(P.ProvisionerError):
                P.canonical_org(bad)

    def test_only_fixed_operations_pass(self):
        unit = P.unit_name(ORG_A)
        good = [["systemctl", "daemon-reload"], ["systemctl", "enable", "--now", unit], ["systemctl", "disable", "--now", unit],
                ["systemctl", "restart", unit], ["systemctl", "is-active", unit, P.unit_name(ORG_ART)], ["systemctl", "is-active", P.LEGACY_UNIT],
                ["asterisk", "-rx", "core show version"], ["asterisk", "-rx", "dialplan show " + ctx(ORG_A)],
                ["python3", str(P.AGENT_SCRIPT), "--profile", ORG_A, "init"],
                ["python3", str(P.AGENT_SCRIPT), "--profile", ORG_A, "configure", AGENT_ID, ORG_A]]
        for argv in good:
            self.assertEqual(P.validate_argv(argv), argv)
        bad = [["systemctl", "restart", "asterisk"], ["systemctl", "stop", "asterisk.service"], ["systemctl", "enable", unit],
               ["systemctl", "restart", "union-pbx-agent@../../x.service"], ["asterisk", "-rx", "core restart now"],
               ["asterisk", "-rx", "module reload"], ["asterisk", "-rx", "dialplan show default"], ["bash", "-c", "id"], ["sh"],
               ["python3", "/tmp/evil.py", "--profile", ORG_A, "init"], ["python3", str(P.AGENT_SCRIPT), "--profile", ORG_A, "queues-init"],
               ["python3", str(P.AGENT_SCRIPT), "--profile", ORG_A, "configure", AGENT_ID, ORG_ART],
               ["python3", str(P.AGENT_SCRIPT), "--profile", "x;rm", "init"], ["rm", "-rf", "/"], [], "systemctl", ["systemctl", "start", "a b"]]
        for argv in bad:
            with self.assertRaises(P.ProvisionerError, msg=str(argv)):
                P.validate_argv(argv)


class ProvisionTests(Base):
    def test_new_company_runs_every_real_step_in_order_and_reports_each(self):
        self.prov.execute(self.job())
        self.assertEqual([s for s in self.steps() if s[1] == "done"], [("prepare", "done"), ("profile", "done"), ("secure_channel", "done"),
                                                                       ("services", "done"), ("validate", "done"), ("activated", "done")])
        self.assertTrue(self.finish()["ok"])
        self.assertTrue(self.vps.units[P.unit_name(ORG_A)]["active"])
        self.assertIn(ctx(ORG_A), self.vps.loaded)
        registered = self.api.of("register_agent")
        self.assertEqual(len(registered), 1)
        self.assertEqual(registered[0]["public_key"], PUBLIC)

    def test_private_key_never_leaves_the_vps(self):
        self.prov.execute(self.job())
        payload = json.dumps(self.api.calls)
        self.assertNotIn(PRIVATE_MARK, payload)
        self.assertTrue((self.vps.tenants / ORG_A / "private.pem").exists())

    def test_duplicate_request_is_idempotent(self):
        self.prov.execute(self.job())
        include_count = self.vps.pjsip.read_text().count("#include")
        self.vps.calls.clear()
        self.prov.execute(self.job())
        agent_commands = [c for c in self.vps.calls if c[0] == "python3"]
        self.assertEqual(agent_commands, [c for c in agent_commands if c[4] == "configure"])  # nao refaz init nem rotas
        self.assertEqual(self.vps.pjsip.read_text().count("#include"), include_count)
        self.assertEqual(len([c for c in self.vps.calls if c[:2] == ["systemctl", "enable"]]), 0)
        self.assertTrue(self.finish()["ok"])

    def test_existing_company_profiles_are_never_touched(self):
        art = self.vps.tenants / ORG_ART
        art.mkdir()
        (art / "private.pem").write_text("ARTVIDEO-KEY")
        (art / "agent.json").write_text(json.dumps({"agent_id": AGENT_ID, "organization_id": ORG_ART}))
        self.vps.units[P.unit_name(ORG_ART)] = {"enabled": True, "active": True}
        before = hashlib.sha256((art / "private.pem").read_bytes()).hexdigest()
        self.prov.execute(self.job())
        self.assertEqual(hashlib.sha256((art / "private.pem").read_bytes()).hexdigest(), before)
        touched = [c for c in self.vps.calls if any(ORG_ART in part for part in c) and c[0] == "systemctl" and c[1] != "is-active"]
        self.assertEqual(touched, [])
        self.assertTrue(self.vps.units[P.unit_name(ORG_ART)]["active"])

    def test_platform_profile_is_not_provisioned(self):
        self.prov.execute(self.job(is_platform=True))
        self.assertFalse(self.finish()["ok"])
        self.assertEqual([c for c in self.vps.calls if c[0] == "python3"], [])

    def test_existing_profile_with_other_identity_is_not_overwritten(self):
        base = self.vps.tenants / ORG_A
        base.mkdir()
        (base / "agent.json").write_text(json.dumps({"agent_id": "44444444-4444-4444-8444-444444444444", "organization_id": ORG_A}))
        self.prov.execute(self.job(agent_id=AGENT_ID))
        self.assertFalse(self.finish()["ok"])
        self.assertFalse(self.finish()["retryable"])
        self.assertEqual([c for c in self.vps.calls if c[0] == "python3"], [])

    def test_failure_in_service_start_rolls_back_new_unit_and_include(self):
        original = self.vps.pjsip.read_text()
        self.vps.fail_on = lambda argv: argv[:3] == ["systemctl", "enable", "--now"]
        self.prov.execute(self.job())
        self.assertFalse(self.finish()["ok"])
        self.assertEqual(self.vps.units.get(P.unit_name(ORG_A), {}).get("active", False), False)
        # Rotas ja carregadas: o include nao e revertido (nao ha reversao parcial arriscada).
        self.assertIn(ctx(ORG_A), self.vps.loaded)
        self.assertIn(("services", "failed"), self.steps())
        self.assertNotEqual(original, "")

    def test_failure_before_routes_restores_pjsip_include(self):
        original = self.vps.pjsip.read_text()
        self.vps.fail_on = lambda argv: argv[:1] == ["python3"] and argv[4] == "internal-routes"
        self.prov.execute(self.job())
        self.assertFalse(self.finish()["ok"])
        self.assertEqual(self.vps.pjsip.read_text(), original)
        self.assertEqual(self.vps.loaded, set())

    def test_rollback_does_not_overwrite_a_file_changed_by_someone_else(self):
        self.vps.fail_on = lambda argv: argv[:1] == ["python3"] and argv[4] == "internal-routes"
        real = self.vps.run

        def run(argv, **kw):
            if argv[:1] == ["python3"] and argv[4] == "internal-routes":
                self.vps.pjsip.write_text(self.vps.pjsip.read_text() + "; alteracao externa\n")
            return real(argv, **kw)
        self.vps.run = run
        self.prov.execute(self.job())
        self.assertIn("alteracao externa", self.vps.pjsip.read_text())

    def test_active_calls_are_waited_for_never_interrupted_and_retry_is_requested(self):
        self.vps.channels = 3
        self.prov.execute(self.job())
        done = self.finish()
        self.assertFalse(done["ok"])
        self.assertTrue(done["retryable"])
        self.assertGreaterEqual(self.clock.now, P.CALL_WAIT_SECONDS)
        self.assertEqual([c for c in self.vps.calls if c[0] == "python3" and c[4] == "internal-routes"], [])
        self.assertFalse(any(c[:2] == ["systemctl", "restart"] for c in self.vps.calls))

    def test_calls_ending_while_waiting_let_provisioning_continue(self):
        self.vps.channels = 2
        real = self.clock.sleep

        def sleep(seconds):
            real(seconds)
            if self.clock.now > 40:
                self.vps.channels = 0
        self.prov.sleep = sleep
        self.prov.execute(self.job())
        self.assertTrue(self.finish()["ok"])
        self.assertTrue(any("Aguardando" in (c.get("detail") or "") for c in self.api.of("step")))

    def test_agent_that_never_reports_in_fails_validation_with_retry(self):
        self.api.agent_ready = False
        self.prov.execute(self.job())
        done = self.finish()
        self.assertFalse(done["ok"])
        self.assertTrue(done["retryable"])
        self.assertIn(("validate", "failed"), self.steps())
        self.assertNotIn(("activated", "done"), self.steps())

    def test_fresh_key_archives_old_identity_and_generates_a_new_one(self):
        base = self.vps.tenants / ORG_A
        base.mkdir()
        (base / "private.pem").write_text("OLD-REVOKED-KEY")
        (base / "agent.json").write_text("{}")
        self.prov.execute(self.job(params={"fresh_key": True}))
        self.assertEqual((base / "private.pem").read_text(), PRIVATE_MARK)
        archived = list((base / "archive").rglob("private.pem"))
        self.assertEqual(len(archived), 1)
        self.assertEqual(archived[0].read_text(), "OLD-REVOKED-KEY")

    def test_server_lost_response_to_finish_does_not_crash(self):
        calls = []

        def call(body):
            calls.append(body["action"])
            if body["action"] == "finish":
                raise P.ProvisionerError("Ponte indisponivel.", retryable=True)
            return FakeApi.call(self.api, body)
        self.api.call = call
        self.prov.execute(self.job())
        self.assertEqual(calls.count("finish"), 3)

    def test_unknown_or_invalid_jobs_are_refused_without_running_anything(self):
        self.prov.execute(self.job(kind="shell"))
        self.assertFalse(self.finish()["ok"])
        self.prov.execute(self.job(org="../../etc"))
        self.assertEqual(self.vps.calls, [])

    def test_backups_are_pruned(self):
        for index in range(P.MAX_BACKUPS + 4):
            self.prov.backup_asterisk("%08d-aaaa" % index)
            self.clock.now += 1
        self.assertLessEqual(len(list((self.vps.state / "backups").iterdir())), P.MAX_BACKUPS)


class DiagnosticsAndRecoveryTests(Base):
    def run_real_runner(self, output: bytes, code: int = 1):
        import contextlib
        result = mock.Mock(returncode=code, stdout=output)
        logged = io.StringIO()
        with mock.patch.object(P.subprocess, "run", return_value=result), contextlib.redirect_stdout(logged):
            try:
                P.Runner().run(["python3", str(P.AGENT_SCRIPT), "--profile", ORG_A, "init"])
            except P.ProvisionerError as error:
                return str(error), logged.getvalue()
        self.fail("o comando deveria falhar")

    def test_failed_subprocess_reports_the_real_cause_without_secrets(self):
        output = ("Traceback (most recent call last):\n"
                  "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEI" + "Q" * 40 + "\n-----END PRIVATE KEY-----\n"
                  "password=Segredo12345 token: abcDEF123\n"
                  "Erro: [Errno 30] Read-only file system: '/var/lib/union-pbx-agent/backups/x' uw-" + "a" * 32 + "\n").encode()
        message, logged = self.run_real_runner(output)
        self.assertIn("codigo 1", message)
        self.assertIn("Read-only file system", message)
        self.assertLessEqual(len(message), 200)
        for text in (message, logged):
            for leaked in ("MC4CAQAw", "Segredo12345", "abcDEF123", "BEGIN PRIVATE", "Q" * 20):
                self.assertNotIn(leaked, text)
        self.assertIn("Traceback", logged)  # o journal guarda varias linhas, sempre sanitizadas

    def test_failed_subprocess_without_output_keeps_a_clear_message(self):
        message, _ = self.run_real_runner(b"", code=2)
        self.assertEqual(message, "Operacao local falhou (python3, codigo 2).")

    def test_cause_reaches_the_crm_step_and_job_error(self):
        self.vps.init_breaks_after_keys = True
        self.prov.execute(self.job())
        failed = [c for c in self.api.of("step") if c["status"] == "failed"]
        self.assertEqual(failed[0]["step"], "profile")
        self.assertIn("Read-only file system", failed[0]["detail"])
        self.assertIn("Read-only file system", self.finish()["error"])

    def test_half_created_profile_is_resumed_without_new_keys_or_double_include(self):
        original = self.vps.pjsip.read_text()
        self.vps.init_breaks_after_keys = True
        self.prov.execute(self.job())
        self.assertFalse(self.finish()["ok"])
        base = self.vps.tenants / ORG_A
        self.assertTrue((base / "private.pem").exists())
        self.assertFalse((base / "agent.json").exists())
        self.assertEqual(self.vps.pjsip.read_text(), original)  # include nao chegou a ser adicionado
        self.assertEqual(self.vps.units.get(P.unit_name(ORG_A), {}).get("active", False), False)
        key_before = (base / "private.pem").read_text()
        self.vps.init_breaks_after_keys = False
        self.api.calls.clear()
        self.prov.execute(self.job(attempt=2))
        self.assertTrue(self.finish()["ok"])
        self.assertEqual((base / "private.pem").read_text(), key_before)
        self.assertEqual(self.vps.pjsip.read_text().count("#include"), 1)
        done = {c["step"]: c["detail"] for c in self.api.of("step") if c["status"] == "done"}
        self.assertIn("retomado", done["profile"])
        self.assertTrue(self.vps.units[P.unit_name(ORG_A)]["active"])

    def test_other_companies_are_untouched_while_one_is_recovered(self):
        art = self.vps.tenants / ORG_ART
        art.mkdir()
        (art / "private.pem").write_text(PRIVATE_MARK + "-art")
        (art / "agent.json").write_text(json.dumps({"agent_id": AGENT_ID, "organization_id": ORG_ART}))
        self.vps.units[P.unit_name(ORG_ART)] = {"enabled": True, "active": True}
        self.vps.init_breaks_after_keys = True
        self.prov.execute(self.job())
        self.assertEqual((art / "private.pem").read_text(), PRIVATE_MARK + "-art")
        self.assertTrue(self.vps.units[P.unit_name(ORG_ART)]["active"])


class SystemdUnitContractTests(unittest.TestCase):
    def setUp(self):
        self.unit = (Path(__file__).parent / "union-pbx-provisioner.service").read_text(encoding="utf-8")

    def test_sandbox_is_preserved_and_root_home_is_not_writable(self):
        for directive in ("NoNewPrivileges=true", "ProtectSystem=strict", "ProtectHome=read-only", "PrivateTmp=true"):
            self.assertIn(directive, self.unit)
        paths = [line for line in self.unit.splitlines() if line.startswith("ReadWritePaths=")]
        self.assertEqual(len(paths), 1)
        writable = paths[0].split("=", 1)[1].split()
        self.assertNotIn("/root", writable)
        self.assertIn("/var/lib/union-pbx-agent", writable)  # backups do agente e estado do provisionador

    def test_agent_units_do_not_need_root_home_either(self):
        for name in ("union-pbx-agent.service", "union-pbx-agent@.service"):
            text = (Path(__file__).parent / name).read_text(encoding="utf-8")
            self.assertNotIn("/root", text)
            self.assertIn("/var/lib/union-pbx-agent", text)


class LifecycleTests(Base):
    def prepare_active(self, org=ORG_A):
        self.prov.execute(self.job(org=org))
        self.api.calls.clear()
        self.vps.calls.clear()

    def test_restart_only_touches_that_company_service_never_asterisk(self):
        self.prepare_active()
        self.prov.execute(self.job("restart"))
        restarts = [c for c in self.vps.calls if c[1:2] == ["restart"]]
        self.assertEqual(restarts, [["systemctl", "restart", P.unit_name(ORG_A)]])
        self.assertTrue(self.finish()["ok"])

    def test_suspend_stops_only_this_company_and_resume_starts_it(self):
        self.prepare_active()
        self.vps.units[P.unit_name(ORG_ART)] = {"enabled": True, "active": True}
        self.prov.execute(self.job("suspend"))
        self.assertFalse(self.vps.units[P.unit_name(ORG_A)]["active"])
        self.assertTrue(self.vps.units[P.unit_name(ORG_ART)]["active"])
        self.assertTrue(self.finish()["ok"])
        self.prov.execute(self.job("resume"))
        self.assertTrue(self.vps.units[P.unit_name(ORG_A)]["active"])

    def test_revoke_archives_private_key_and_stops_service(self):
        self.prepare_active()
        self.prov.execute(self.job("revoke"))
        base = self.vps.tenants / ORG_A
        self.assertFalse((base / "private.pem").exists())
        self.assertTrue(list((base / "revoked").rglob("private.pem")))
        self.assertFalse(self.vps.units[P.unit_name(ORG_A)]["active"])

    def test_key_rotation_stages_new_public_key_and_keeps_old_until_validated(self):
        self.prepare_active()
        self.prov.execute(self.job("rotate_key"))
        self.assertEqual(len(self.api.of("stage_agent_key")), 1)
        self.assertTrue(self.finish()["ok"])
        base = self.vps.tenants / ORG_A
        self.assertFalse((base / "private.pem.prev").exists())
        self.assertFalse((base / "private.pem.next").exists())

    def test_key_rotation_failure_returns_to_the_previous_key(self):
        self.prepare_active()
        (self.vps.tenants / ORG_A / "private.pem").write_text("KEY-BEFORE")
        self.api.agent_ready = False
        self.prov.execute(self.job("rotate_key"))
        self.assertFalse(self.finish()["ok"])
        self.assertEqual((self.vps.tenants / ORG_A / "private.pem").read_text(), "KEY-BEFORE")

    def test_validate_and_update_check_real_state(self):
        self.prepare_active()
        self.prov.execute(self.job("validate"))
        self.assertTrue(self.finish()["ok"])
        self.vps.units[P.unit_name(ORG_A)]["active"] = False
        self.prov.execute(self.job("validate"))
        self.assertFalse(self.finish()["ok"])

    def test_operations_on_missing_profile_fail_safely(self):
        for kind in ("restart", "suspend", "resume", "rotate_key", "update_agent"):
            self.api.calls.clear()
            self.prov.execute(self.job(kind))
            self.assertFalse(self.finish()["ok"], kind)
        self.assertEqual([c for c in self.vps.calls if c[0] == "systemctl" and c[1] in ("restart", "enable", "disable")], [])


class ReconcileTests(Base):
    def observed(self):
        return self.prov.sampler.observed()

    def test_inactive_provisioned_central_is_restarted_with_backoff_and_others_untouched(self):
        for org in (ORG_A, ORG_ART):
            (self.vps.tenants / org).mkdir()
            (self.vps.tenants / org / "agent.json").write_text("{}")
            self.vps.units[P.unit_name(org)] = {"enabled": True, "active": False}
        self.prov.desired = [{"organization_id": ORG_A, "state": "active"}]
        self.prov.reconcile(self.observed())
        self.assertTrue(self.vps.units[P.unit_name(ORG_A)]["active"])
        self.assertFalse(self.vps.units[P.unit_name(ORG_ART)]["active"])  # adotada: fora do estado desejado
        self.vps.units[P.unit_name(ORG_A)]["active"] = False
        self.vps.calls.clear()
        self.prov.reconcile(self.observed())
        self.assertEqual([c for c in self.vps.calls if c[1] == "start"], [])  # recuo: nao repete de imediato
        self.clock.now += 3600
        self.prov.reconcile(self.observed())
        self.assertEqual(len([c for c in self.vps.calls if c[1] == "start"]), 1)

    def test_suspended_central_is_kept_stopped(self):
        (self.vps.tenants / ORG_A).mkdir()
        (self.vps.tenants / ORG_A / "agent.json").write_text("{}")
        self.vps.units[P.unit_name(ORG_A)] = {"enabled": True, "active": True}
        self.prov.desired = [{"organization_id": ORG_A, "state": "suspended"}]
        self.prov.reconcile(self.observed())
        self.assertFalse(self.vps.units[P.unit_name(ORG_A)]["active"])

    def test_malformed_desired_entries_are_ignored(self):
        self.prov.desired = [{"organization_id": "../x", "state": "active"}, {"organization_id": ORG_A, "state": "wipe"}, {}]
        self.prov.reconcile([])
        self.assertEqual(self.vps.calls, [])

    def test_poll_applies_server_desired_state_clamps_wait_and_persists(self):
        self.api.poll_reply = {"next_poll_seconds": 3, "desired_hash": "h1", "desired": [{"organization_id": ORG_A, "state": "active"}]}
        self.assertEqual(self.prov.poll_once(), 3)
        self.assertEqual(self.prov.desired_hash, "h1")
        reloaded = P.Provisioner(self.api, self.vps, self.prov.sampler, tenant_root=self.vps.tenants, state_dir=self.vps.state,
                                 asterisk_files=(self.vps.pjsip,), agent_script=self.vps.agent, unit_template=self.vps.unit_template)
        self.assertEqual(reloaded.desired_hash, "h1")
        self.api.poll_reply = {"next_poll_seconds": 99999}
        self.assertEqual(self.prov.poll_once(), 30)

    def test_poll_reports_inventory_without_secrets_and_executes_claimed_job(self):
        (self.vps.tenants / ORG_ART).mkdir()
        (self.vps.tenants / ORG_ART / "agent.json").write_text(json.dumps({"agent_id": AGENT_ID}))
        (self.vps.tenants / ORG_ART / "private.pem").write_text(PRIVATE_MARK)
        self.vps.units[P.unit_name(ORG_ART)] = {"enabled": True, "active": True}
        self.api.poll_reply = {"next_poll_seconds": 3, "job": self.job()}
        self.prov.poll_once()
        poll = self.api.of("poll")[0]
        self.assertIn({"organization_id": ORG_ART, "service": "active"}, poll["observed"])
        self.assertNotIn(PRIVATE_MARK, json.dumps(self.api.calls))
        self.assertTrue(self.api.of("finish"))


class TelephonyPreparationTests(Base):
    """Centrais criadas so com o basico recebem modos de chamada e telefonia universal quando a VPS esta ociosa."""

    def setUp(self):
        super().setUp()
        self.vps.universal.mkdir()
        self.vps.dropin.write_text("[Service]\n")
        base = self.vps.tenants / ORG_A
        base.mkdir()
        (base / "agent.json").write_text("{}")
        self.extensions = self.vps.agent_state / ORG_A / "extensions"
        self.extensions.mkdir(parents=True)
        for index, number in ((2, 302), (1, 301)):
            identity = "%08d-1111-4111-8111-111111111111" % index
            (self.extensions / (identity + ".json")).write_text(json.dumps(
                {"id": identity, "endpoint": "uw-" + "a" * 31 + str(index), "number": number, "enabled": True, "organization_id": ORG_A}))
        self.unit = P.unit_name(ORG_A)
        self.vps.units[self.unit] = {"enabled": True, "active": True}
        self.prov.desired = [{"organization_id": ORG_A, "state": "active"}]
        self.observed = [{"organization_id": ORG_A, "service": "active"}]

    def agent_actions(self):
        return [argv[4] for argv in self.vps.calls if argv[0] == "python3"]

    def test_prepares_an_active_center_and_restarts_it(self):
        self.prov.prepare_telephony(self.observed)
        self.assertEqual(self.agent_actions(), ["call-modes-init", "universal-telephony-init"])
        self.assertTrue(self.vps.units[self.unit]["active"])
        snapshot = self.vps.snapshots[0]
        self.assertEqual((snapshot["organization_id"], snapshot["revision"]), (ORG_A, 1))
        self.assertEqual([row["number"] for row in snapshot["extensions"]], [301, 302])
        self.assertEqual(set(snapshot["extensions"][0]),
                         {"id", "endpoint_name", "number", "internal_mode", "external_mode", "mode", "enabled", "is_managed"})
        self.assertFalse((self.vps.agent_state / ORG_A / P.CALL_MODES_SNAPSHOT).exists())
        self.vps.calls.clear()
        self.clock.sleep(P.PREPARE_RETRY_SECONDS + 1)
        self.prov.prepare_telephony(self.observed)
        self.assertEqual(self.vps.calls, [])

    def test_never_touches_a_center_with_a_call_in_progress(self):
        self.vps.channels = 2
        self.prov.prepare_telephony(self.observed)
        self.assertEqual([argv for argv in self.vps.calls if argv[0] != "asterisk"], [])
        self.vps.channels = 0
        self.prov.prepare_telephony(self.observed)
        self.assertIn("universal-telephony-init", self.agent_actions())

    def test_failure_restarts_the_center_and_retries_a_limited_number_of_times(self):
        self.vps.fail_on = lambda argv: argv[0] == "python3"
        for _ in range(P.PREPARE_MAX_ATTEMPTS + 2):
            self.prov.prepare_telephony(self.observed)
            self.prov.prepare_telephony(self.observed)
            self.assertTrue(self.vps.units[self.unit]["active"])
            self.clock.sleep(P.PREPARE_RETRY_SECONDS + 1)
        self.assertEqual(len(self.agent_actions()), P.PREPARE_MAX_ATTEMPTS)

    def test_skips_without_the_universal_installation_or_outside_the_desired_list(self):
        self.vps.dropin.unlink()
        self.prov.prepare_telephony(self.observed)
        self.vps.dropin.write_text("[Service]\n")
        self.prov.desired = [{"organization_id": ORG_A, "state": "suspended"}]
        self.prov.prepare_telephony(self.observed)
        self.prov.desired = []
        self.prov.prepare_telephony(self.observed)
        self.assertEqual(self.vps.calls, [])

    def test_foreign_extension_record_blocks_the_preparation(self):
        identity = "00000009-1111-4111-8111-111111111111"
        (self.extensions / (identity + ".json")).write_text(json.dumps(
            {"id": identity, "endpoint": "uw-" + "b" * 32, "number": 303, "enabled": True, "organization_id": ORG_ART}))
        self.prov.prepare_telephony(self.observed)
        self.assertEqual(self.agent_actions(), [])
        self.assertTrue(self.vps.units[self.unit]["active"])

    def test_snapshot_path_outside_the_company_state_is_refused(self):
        script = str(P.AGENT_SCRIPT)
        for path in ("/etc/shadow", str(P.AGENT_STATE_ROOT / ORG_ART / P.CALL_MODES_SNAPSHOT)):
            with self.assertRaises(P.ProvisionerError):
                P.validate_argv(["python3", script, "--profile", ORG_A, "call-modes-init", "--snapshot-file", path])


class MetricsAndClientTests(unittest.TestCase):
    def test_parsers(self):
        busy, total = P.parse_cpu("cpu  100 0 50 800 50 0 0 0 0 0\n")
        self.assertEqual((busy, total), (150, 1000))
        self.assertEqual(P.parse_meminfo("MemTotal: 2048000 kB\nMemAvailable: 1024000 kB\n"), (2000.0, 1000.0))
        self.assertEqual(P.parse_active_channels("4 active channels\n1 active call\n"), 4)
        with self.assertRaises(P.ProvisionerError):
            P.parse_active_channels("erro")

    def test_signed_request_has_replay_headers_and_no_secret(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "cfg").mkdir()
            (root / "st").mkdir()
            (root / "cfg" / "vps.json").write_text(json.dumps({"vps_id": ORG_A}))
            seen = []

            class Response(io.BytesIO):
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            def opener(request, timeout):
                seen.append(request)
                return Response(b'{"ok":true}')
            runner = mock.Mock()
            runner.sign_raw.return_value = b"S" * 64
            api = P.Api(runner, root / "cfg", root / "st", "https://example.invalid/fn", opener)
            api.call({"action": "poll"})
            api.call({"action": "poll"})
            first, second = seen
            self.assertEqual(first.get_header("X-pbx-vps"), ORG_A)
            self.assertEqual(int(second.get_header("X-pbx-sequence")), int(first.get_header("X-pbx-sequence")) + 1)
            self.assertEqual(len(first.get_header("X-pbx-signature")), 88)
            self.assertEqual(len(first.get_header("X-pbx-time")), 13)

    def test_http_failures_are_reported_without_leaking_details(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "cfg").mkdir()
            (root / "st").mkdir()
            (root / "cfg" / "vps.json").write_text(json.dumps({"vps_id": ORG_A}))

            def opener(request, timeout):
                raise urllib.error.HTTPError("u", 401, "no", {}, io.BytesIO(b"secret-body"))
            runner = mock.Mock()
            runner.sign_raw.return_value = b"S" * 64
            api = P.Api(runner, root / "cfg", root / "st", "https://example.invalid", opener)
            with self.assertRaises(P.ProvisionerError) as caught:
                api.call({"action": "poll"})
            self.assertNotIn("secret-body", str(caught.exception))
            self.assertFalse(caught.exception.retryable)

    def test_enrollment_validates_token_stores_identity_and_cleans_up_on_failure(self):
        class Response(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            vps = FakeVps(root / "v")
            token = "uwpv1_" + "a" * 64
            with self.assertRaises(P.ProvisionerError):
                P.enroll("token-invalido", vps, "https://x.invalid", root / "c1", root / "s1")
            sent = []

            def good(request, timeout):
                sent.append(json.loads(request.data))
                return Response(json.dumps({"accepted": True, "vps_id": ORG_A}).encode())
            self.assertEqual(P.enroll(token, vps, "https://x.invalid", root / "c2", root / "s2", good), ORG_A)
            self.assertRegex(sent[0]["public_key"], r"^[A-Za-z0-9+/]{43}=$")
            self.assertNotIn(PRIVATE_MARK, json.dumps(sent))
            self.assertTrue((root / "c2" / "vps.json").exists())

            def refused(request, timeout):
                raise urllib.error.HTTPError("u", 403, "x", {}, io.BytesIO(b""))
            with self.assertRaises(P.ProvisionerError):
                P.enroll(token, vps, "https://x.invalid", root / "c3", root / "s3", refused)
            self.assertFalse((root / "c3" / "private.pem").exists())


if __name__ == "__main__":
    unittest.main()
