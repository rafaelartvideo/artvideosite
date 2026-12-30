import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
from unittest import TestCase, main
from unittest.mock import Mock

spec = importlib.util.spec_from_file_location(
    "upgrade_gate", Path(__file__).with_name("verify-agent-upgrade.py")
)
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

ORG = "00000000-0000-4000-8000-000000000001"
OTHER = "5bcd7ec7-38f0-4dda-a84c-10429bd46b23"
MARKER = b" same => n,Set(CDR(userfield)=uw:queue)\n"


class UpgradeGateTest(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def profile(self, org):
        path = self.root / "tenants" / org / "agent.json"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"organization_id": org}))
        return path

    def fake_agent(self, config):
        paths = [self.root / name for name in ("sip", "dialplan", "queues", "queue-routes")]
        raws = [b"master", b"routes", b"queues", b"answer\n"]
        for path, raw in zip(paths, raws):
            path.write_bytes(raw)
        return SimpleNamespace(
            AGENT_CONFIG=config, MASTER_FILE=paths[0], DIALPLAN_MANAGED=paths[1],
            QUEUE_FILE=paths[2], QUEUE_TEST_FILE=paths[3],
            render_master=lambda: raws[0],
            render_internal_routes=lambda: (raws[1], []),
            render_queue_configs=lambda: (raws[2], raws[3], [], []),
            select_profile=Mock(), validate_profile_config=Mock(),
            _verify_profile_runtime_locked=Mock(),
            queue_identity=lambda identity: identity, queue_states=lambda: {}, runtime_api=lambda: None,
            call_mode_support=lambda: None, recording_support=lambda: None,
        )

    def test_all_profiles_including_legacy_and_inactive(self):
        (self.root / "agent.json").write_text("{}")
        self.profile(ORG)
        self.profile(OTHER)
        self.assertEqual(gate.profiles(self.root), ["legacy", ORG, OTHER])

    def test_tenant_identity_mismatch_rejected(self):
        self.profile(ORG).write_text(json.dumps({"organization_id": OTHER}))
        with self.assertRaises(RuntimeError):
            gate.profiles(self.root)

    def test_unknown_difference_is_rejected_without_writes(self):
        agent = self.fake_agent(self.profile(ORG))
        agent.render_queue_configs = lambda: (b"queues", b"outra\n", [], [])
        with self.assertRaisesRegex(RuntimeError, "Migration required.*queue-routes"):
            gate.check_profile(agent, ORG)
        self.assertEqual(agent.QUEUE_TEST_FILE.read_bytes(), b"answer\n")
        # O restante do perfil e conferido mesmo assim, para nao revelar um erro por vez.
        agent._verify_profile_runtime_locked.assert_called_once()

    def test_compatible_tenant_requires_full_runtime_verification(self):
        agent = self.fake_agent(self.profile(ORG))
        gate.check_profile(agent, ORG)
        agent.select_profile.assert_called_once_with(ORG)
        agent._verify_profile_runtime_locked.assert_called_once()

    def test_legacy_existing_queue_must_match_too(self):
        agent = self.fake_agent(self.profile(ORG))
        agent.QUEUE_TEST_FILE.write_bytes(b"old")
        with self.assertRaisesRegex(RuntimeError, "Migration required"):
            gate.check_profile(agent, "legacy")

    def test_known_history_is_pending_and_strict_mode_refuses_it(self):
        # O caso do erro 403: discagem da fila sem a marca de historico.
        agent = self.fake_agent(self.profile(ORG))
        agent.render_queue_configs = lambda: (b"queues", MARKER + b"answer\n", [], [])
        report = gate.check_profile(agent, "legacy")
        self.assertEqual([item["name"] for item in report["pending"]], ["queue-routes"])
        self.assertEqual(agent.QUEUE_TEST_FILE.read_bytes(), b"answer\n")
        with self.assertRaisesRegex(RuntimeError, "Migration required.*queue-routes"):
            gate.check_profile(agent, "legacy", strict=True)

    def test_every_divergent_file_is_reported_at_once(self):
        agent = self.fake_agent(self.profile(ORG))
        for path in (agent.MASTER_FILE, agent.DIALPLAN_MANAGED, agent.QUEUE_FILE, agent.QUEUE_TEST_FILE):
            path.write_bytes(b"outro")
        with self.assertRaises(RuntimeError) as caught:
            gate.check_profile(agent, ORG)
        for name in ("sip", "dialplan", "queues", "queue-routes"):
            self.assertIn("managed file: " + name, str(caught.exception))

    def test_symlink_rejected(self):
        agent = self.fake_agent(self.profile(ORG))
        agent.QUEUE_TEST_FILE.unlink()
        agent.QUEUE_TEST_FILE.symlink_to(agent.QUEUE_FILE)
        with self.assertRaisesRegex(RuntimeError, "Unsafe"):
            gate.check_profile(agent, ORG)


if __name__ == "__main__":
    main()
