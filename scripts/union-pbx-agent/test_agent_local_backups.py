"""Backups do agente fora de /root, recuperacao de perfil parcial e diagnosticos sem segredos."""
import importlib.util
import os
import shutil
import stat
import tempfile
import unittest
import uuid
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).parent
PRIVATE_MARK = "PRIVATE-KEY-MATERIAL-DO-NOT-LEAK"


class LocalBackupTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("backups_" + uuid.uuid4().hex, HERE / "agent.py")
        self.a = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.a)
        self.a.select_profile(str(uuid.uuid4()))
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        for name in ("CONFIG_DIR", "STATE_DIR", "MASTER_FILE", "PJSIP_FILE", "PRIVATE_KEY", "PUBLIC_KEY", "AGENT_CONFIG",
                     "LOCAL_BACKUP_DIR"):
            self.stack.enter_context(patch.object(self.a, name, self.root / name))
        self.stack.enter_context(patch.object(self.a, "require_root"))
        self.stack.enter_context(patch.object(self.a.grp, "getgrnam", create=True, return_value=SimpleNamespace(gr_gid=os.getgid() if hasattr(os, "getgid") else 0)))
        self.stack.enter_context(patch.object(self.a.os, "chown", create=True))
        self.a.PJSIP_FILE.write_text("[transport]\ntype=transport\n")

    # -- destino dos backups ----------------------------------------------
    def test_agent_never_writes_backups_under_root_home(self):
        source = (HERE / "agent.py").read_text(encoding="utf-8")
        self.assertNotIn('Path("/root")', source)
        self.assertNotIn("Path('/root')", source)
        spec = importlib.util.spec_from_file_location("pristine_" + uuid.uuid4().hex, HERE / "agent.py")
        pristine = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(pristine)
        self.assertEqual(pristine.LOCAL_BACKUP_DIR, Path("/var/lib/union-pbx-agent/backups"))

    def test_backup_dir_is_created_private_and_files_are_owner_only(self):
        self.assertFalse(self.a.LOCAL_BACKUP_DIR.exists())
        saved = self.a.save_local_backup("pjsip.conf.antes-union-agent-20261223-101010-0a1b2c3d", b"conteudo")
        self.assertEqual(saved.read_bytes(), b"conteudo")
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(self.a.LOCAL_BACKUP_DIR.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(saved.stat().st_mode), 0o600)

    def test_existing_loose_backup_dir_is_tightened(self):
        self.a.LOCAL_BACKUP_DIR.mkdir(mode=0o755)
        self.a.ensure_local_backup_dir()
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(self.a.LOCAL_BACKUP_DIR.stat().st_mode), 0o700)

    def test_unwritable_backup_dir_fails_with_the_real_cause(self):
        blocker = self.root / "arquivo"
        blocker.write_text("x")
        with patch.object(self.a, "LOCAL_BACKUP_DIR", blocker / "backups"):
            with self.assertRaises(self.a.AgentError) as raised:
                self.a.ensure_local_backup_dir()
        self.assertIn("Nao foi possivel gravar backups em", str(raised.exception))

    def test_retention_is_per_file_kind_and_keeps_the_newest(self):
        self.a.save_local_backup("sem-padrao-de-data", b"x")
        with patch.object(self.a, "LOCAL_BACKUP_KEEP", 2):
            for second in range(4):
                self.a.save_local_backup("extensions.conf.before-local-pbx-20261223-10101" + str(second), b"e")
                self.a.save_local_backup("outro.conf.before-local-pbx-20261223-10101" + str(second), b"o")
        extensions = sorted(path.name for path in self.a.LOCAL_BACKUP_DIR.iterdir() if path.name.startswith("extensions.conf"))
        self.assertEqual(extensions, ["extensions.conf.before-local-pbx-20261223-101012", "extensions.conf.before-local-pbx-20261223-101013"])
        self.assertEqual(len([p for p in self.a.LOCAL_BACKUP_DIR.iterdir() if p.name.startswith("outro.conf")]), 2)
        self.assertTrue((self.a.LOCAL_BACKUP_DIR / "sem-padrao-de-data").exists())  # nada fora do padrao e podado

    def test_invalid_backup_names_are_refused(self):
        for name in ("../escape", "a/b", ".oculto"):
            with self.assertRaises(self.a.AgentError):
                self.a.save_local_backup(name, b"x")

    # -- init com e sem backup ---------------------------------------------
    def fake_openssl(self):
        def command(*args, input_data=None):
            if "genpkey" in args:
                Path(args[args.index("-out") + 1]).write_text(PRIVATE_MARK + "\n")
            if "pkey" in args and Path(args[args.index("-in") + 1]).read_text().strip() != PRIVATE_MARK:
                raise self.a.AgentError("Falha no comando permitido: ('openssl', 'pkey')")
            return bytes.fromhex("302a300506032b6570032100") + bytes(32)
        return patch.object(self.a, "command", side_effect=command)

    def test_init_saves_the_pjsip_backup_in_the_private_backup_dir(self):
        with self.fake_openssl():
            self.a.init()
        backups = list(self.a.LOCAL_BACKUP_DIR.glob("pjsip.conf.antes-union-agent-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(), "[transport]\ntype=transport\n")
        self.assertIn(self.a.INCLUDE, self.a.PJSIP_FILE.read_text())

    def test_failed_backup_is_detected_before_any_key_or_profile_file_exists_and_retry_recovers(self):
        blocker = self.root / "arquivo"
        blocker.write_text("x")
        with patch.object(self.a, "LOCAL_BACKUP_DIR", blocker / "backups"), self.fake_openssl():
            with self.assertRaises(self.a.AgentError):
                self.a.init()
        self.assertFalse(self.a.PRIVATE_KEY.exists())
        self.assertFalse(self.a.MASTER_FILE.exists())
        self.assertNotIn(self.a.INCLUDE, self.a.PJSIP_FILE.read_text())
        with self.fake_openssl():
            self.a.init()
        self.assertTrue(self.a.PRIVATE_KEY.exists() and self.a.MASTER_FILE.exists())
        self.assertIn(self.a.INCLUDE, self.a.PJSIP_FILE.read_text())

    def test_profile_left_half_created_by_the_old_failure_is_completed_without_new_keys(self):
        # Estado real da falha original: chaves e arquivo PJSIP do perfil existem; o include nao foi adicionado.
        with self.fake_openssl():
            self.a.init()
        pjsip = self.a.PJSIP_FILE
        pjsip.write_text("[transport]\ntype=transport\n")
        key_before = self.a.PRIVATE_KEY.read_bytes()
        master_before = self.a.MASTER_FILE.read_bytes()
        shutil.rmtree(self.a.LOCAL_BACKUP_DIR)
        with self.fake_openssl():
            self.a.init()
        self.assertEqual(self.a.PRIVATE_KEY.read_bytes(), key_before)
        self.assertEqual(self.a.MASTER_FILE.read_bytes(), master_before)
        self.assertEqual(pjsip.read_text().count(self.a.INCLUDE), 1)
        self.assertEqual(len(list(self.a.LOCAL_BACKUP_DIR.glob("pjsip.conf.antes-union-agent-*"))), 1)

    def test_interrupted_key_generation_is_regenerated_only_when_the_profile_was_never_registered(self):
        self.a.PRIVATE_KEY.write_text("")  # chave truncada
        with self.fake_openssl():
            self.a.init()
        self.assertEqual(self.a.PRIVATE_KEY.read_text().strip(), PRIVATE_MARK)
        self.assertEqual(len(list(self.a.PRIVATE_KEY.parent.glob("*.invalida-*"))), 1)

    def test_registered_profile_never_gets_a_new_identity_from_init(self):
        self.a.PRIVATE_KEY.write_text("")
        self.a.AGENT_CONFIG.write_text("{}")
        with self.fake_openssl():
            with self.assertRaises(self.a.AgentError):
                self.a.init()
        self.assertEqual(self.a.PRIVATE_KEY.read_text(), "")
        self.assertEqual(list(self.a.PRIVATE_KEY.parent.glob("*.invalida-*")), [])

    # -- diagnosticos ------------------------------------------------------
    def test_sanitizer_removes_secrets_and_keeps_public_identifiers(self):
        org = str(uuid.uuid4())
        text = "\n".join([
            "Traceback (most recent call last):",
            "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA" + "A" * 40 + "\n-----END PRIVATE KEY-----",
            "password=Segredo12345 e token: abcDEF123",
            "Authorization: Bearer eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl",
            "assinatura " + "Zm9vYmFy" * 8,
            "OSError: [Errno 30] Read-only file system: '/etc/union-pbx-agent/" + org + "/x' uw-" + uuid.uuid4().hex,
        ])
        out = self.a.sanitize_diagnostic(text, 4000, 20)
        for leaked in ("MC4CAQAw", "Segredo12345", "abcDEF123", "eyJhbGci", "Zm9vYmFy", "BEGIN PRIVATE"):
            self.assertNotIn(leaked, out)
        self.assertIn(org, out)
        self.assertIn("Read-only file system", out)

    def test_sanitizer_limits_size_and_keeps_the_last_line_by_default(self):
        out = self.a.sanitize_diagnostic("linha um\nlinha dois\nErro: causa real " + "x" * 400, 100)
        self.assertLessEqual(len(out), 100)
        self.assertNotIn("linha um", out)
        self.assertIn("[removido]", out)

    def test_failed_command_reports_sanitized_stderr(self):
        failed = SimpleNamespace(returncode=1, stdout=b"", stderr=("unable to load: password=abc123\nread-only file system").encode())
        with patch.object(self.a.subprocess, "run", return_value=failed):
            with self.assertRaises(self.a.AgentError) as raised:
                self.a.command("openssl", "genpkey")
        self.assertIn("read-only file system", str(raised.exception))
        self.assertNotIn("abc123", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
