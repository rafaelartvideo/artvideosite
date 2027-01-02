"""Pacote assinado e atualizador: assinatura Ed25519 real (openssl), instalador e CRM simulados."""
import base64
import io
import json
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

import audio_store
import provisioner
import release
import release_signing as signing
import updater

FOLDER = Path(__file__).resolve().parent
UPDATE_ID = '11111111-1111-4111-8111-111111111111'


def make_key(folder, name):
    private, public = Path(folder) / (name + '.pem'), Path(folder) / (name + '.der')
    subprocess.run(['openssl', 'genpkey', '-algorithm', 'ED25519', '-out', str(private)], check=True, capture_output=True)
    subprocess.run(['openssl', 'pkey', '-in', str(private), '-pubout', '-outform', 'DER', '-out', str(public)], check=True, capture_output=True)
    return private, base64.b64encode(public.read_bytes()[12:]).decode()


class Api:
    url = 'https://projeto.supabase.co/functions/v1/union-pbx-provisioner'

    def __init__(self, cancel_on=None):
        self.states, self.cancel_on = [], cancel_on

    def call(self, body):
        self.states.append(body['state'])
        return {'cancel': body['state'] == self.cancel_on}


@unittest.skipUnless(shutil.which('openssl'), 'openssl indisponivel')
class SignedUpdateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temporary.name)
        cls.key, cls.public = make_key(cls.root, 'oficial')
        cls.other, _ = make_key(cls.root, 'estranha')
        (cls.root / 'release-keys.json').write_text(json.dumps({'keys': [{'id': 'k1', 'public_key': cls.public}], 'revoked': []}))
        cls.keys = signing.load_keys(cls.root / 'release-keys.json')
        # O pacote real deste repositorio.
        cls.package, cls.files = signing.build_package(FOLDER)

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def manifest(self, sequence=5, version=None, package=None, **extra):
        return signing.build_manifest(package or self.package, self.files, version=version or release.VERSION,
                                      sequence=sequence, commit='abc', key_id='k1', created_at='2026-12-30T00:00:00Z', **extra)

    def request(self, manifest, key=None, action='install'):
        return {'id': UPDATE_ID, 'action': action, 'manifest': manifest.decode(), 'signature': signing.sign(manifest, key or self.key),
                'url': 'https://projeto.supabase.co/storage/v1/object/sign/pbx-releases/5.tar.gz?token=x'}

    def updater(self, name, api=None, codes=(0,), lines=(), idle=(True,), package=None):
        state = self.root / name
        state.mkdir()
        calls, results, windows = [], list(codes), list(idle)

        def installer(stage, mode, on_state):
            calls.append((Path(stage).name, mode))
            for item in ('backing_up', 'installing', 'validating'):
                on_state(item)
            return results.pop(0) if len(results) > 1 else results[0], list(lines)

        worker = updater.Updater(api or Api(), state=state, keys=self.root / 'release-keys.json', target=FOLDER,
                                 download=lambda url, origin: package or self.package, installer=installer,
                                 idle=lambda: windows.pop(0) if len(windows) > 1 else windows[0],
                                 sleep=lambda seconds: None)
        return worker, calls

    def run_request(self, worker, request):
        updater.write_json(worker.state / 'request.json', request)
        return worker.run()

    def test_package_is_deterministic_and_signed_manifest_round_trips(self):
        self.assertEqual(signing.build_package(FOLDER)[0], self.package)
        manifest = self.manifest()
        document = signing.verify(manifest, signing.sign(manifest, self.key), self.keys)
        target = self.root / 'extraido'
        signing.extract(self.package, document, target)
        self.assertEqual(sorted(item.name for item in target.iterdir()), signing.package_names(FOLDER))
        self.assertEqual(release.installed_report(target)['drift'], [])

    def test_key_id_comes_from_the_private_key(self):
        self.assertEqual(signing.key_id_of(self.key, self.keys), 'k1')
        with self.assertRaises(signing.ReleaseError):
            signing.key_id_of(self.other, self.keys)

    def test_tampering_wrong_key_and_revoked_key_are_refused(self):
        manifest = self.manifest()
        signature = signing.sign(manifest, self.key)
        for bad, sig in ((manifest.replace(b'"sequence":5', b'"sequence":6'), signature),
                         (manifest, signing.sign(manifest, self.other)), (manifest, 'nao-e-base64')):
            with self.assertRaises(signing.ReleaseError):
                signing.verify(bad, sig, self.keys)
        with self.assertRaises(signing.ReleaseError):
            signing.verify(manifest, signature, {})
        revoked = self.root / 'revogadas.json'
        revoked.write_text(json.dumps({'keys': [{'id': 'k1', 'public_key': self.public}], 'revoked': ['k1']}))
        with self.assertRaises(signing.ReleaseError):
            signing.verify(manifest, signature, signing.load_keys(revoked))
        document = signing.verify(manifest, signature, self.keys)
        with self.assertRaises(signing.ReleaseError):
            signing.extract(self.package[:-1] + b'x', document, self.root / 'adulterado')

    def test_extraction_rejects_files_outside_the_signed_list(self):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
            member = tarfile.TarInfo('../fora.py')
            member.size = 1
            archive.addfile(member, io.BytesIO(b'x'))
        evil = buffer.getvalue()
        document = json.loads(self.manifest(package=evil))
        with self.assertRaises(signing.ReleaseError):
            signing.extract(evil, document, self.root / 'traversal')
        self.assertFalse((self.root / 'fora.py').exists())

    def test_install_reports_states_and_blocks_replay_and_downgrade(self):
        api = Api()
        worker, calls = self.updater('feliz', api)
        self.assertEqual(self.run_request(worker, self.request(self.manifest(5))), 0)
        # O "validating" do instalador nao chega ao CRM: so o aviso depois que ele terminou.
        self.assertEqual(api.states, ['downloading', 'verifying', 'checking', 'backing_up', 'installing', 'validating'])
        self.assertEqual(calls, [('stage-5', '')])
        self.assertEqual(worker.installed()['sequence'], 5)
        for name, manifest in (('repetida', self.manifest(5)), ('antiga', self.manifest(4)), ('retrocesso', self.manifest(9, version='1.9.0'))):
            api.states.clear()
            self.assertEqual(self.run_request(worker, self.request(manifest)), 1, name)
            self.assertEqual(api.states, ['failed'], name)
        self.assertEqual(len(calls), 1)

    def test_unknown_signer_never_reaches_the_installer(self):
        api = Api()
        worker, calls = self.updater('forjada', api)
        self.assertEqual(self.run_request(worker, self.request(self.manifest(), key=self.other)), 1)
        self.assertEqual((api.states, calls), (['failed'], []))

    def test_waits_for_calls_and_retries_when_a_call_starts_during_install(self):
        api = Api()
        worker, calls = self.updater('chamadas', api, codes=(updater.BUSY_EXIT, 0), idle=(False, False, True))
        self.assertEqual(self.run_request(worker, self.request(self.manifest())), 0)
        self.assertIn('waiting_window', api.states)
        self.assertEqual(len(calls), 2)

    def test_cancel_while_waiting_changes_nothing(self):
        api = Api(cancel_on='waiting_window')
        worker, calls = self.updater('cancelada', api, idle=(False,))
        self.assertEqual(self.run_request(worker, self.request(self.manifest())), 0)
        self.assertEqual((calls, api.states[-1]), ([], 'cancelled'))

    def test_failed_install_is_reported_and_installed_version_is_unchanged(self):
        api = Api()
        worker, _ = self.updater('falha', api, codes=(1,), lines=('Falha: desfazendo somente o que esta execucao instalou', 'ERRO: validacao'))
        self.assertEqual(self.run_request(worker, self.request(self.manifest())), 1)
        self.assertEqual(api.states[-1], 'rolled_back')
        self.assertEqual(worker.installed(), {})

    def test_interrupted_install_is_rolled_back_before_anything_else(self):
        api = Api()
        worker, calls = self.updater('interrompida', api)
        stage = worker.state / 'stage-7'
        stage.mkdir()
        updater.write_json(worker.state / 'in-progress.json', {'request': {'id': UPDATE_ID, 'action': 'install'}, 'stage': str(stage)})
        self.assertEqual(worker.run(), 0)
        self.assertEqual(calls, [('stage-7', '--rollback')])
        self.assertEqual(api.states, ['rolling_back', 'rolled_back'])
        self.assertFalse((worker.state / 'in-progress.json').exists())

    def test_rollback_needs_a_previous_crm_install_and_allows_reinstalling_it(self):
        api = Api()
        worker, calls = self.updater('reversao', api)
        self.assertEqual(self.run_request(worker, {'id': UPDATE_ID, 'action': 'rollback'}), 1)
        self.run_request(worker, self.request(self.manifest(5)))
        self.assertEqual(self.run_request(worker, {'id': UPDATE_ID, 'action': 'rollback'}), 0)
        self.assertEqual(calls[-1], ('stage-5', '--rollback'))
        self.assertEqual(api.states[-1], 'rolled_back')
        self.assertEqual(self.run_request(worker, self.request(self.manifest(5))), 0, 'a mesma versao revertida pode voltar')

    def test_cancelled_rollback_never_reaches_the_installer(self):
        api = Api()
        worker, calls = self.updater('sem-reverter', api)
        self.assertEqual(self.run_request(worker, self.request(self.manifest())), 0)
        api.cancel_on = 'rolling_back'
        self.assertEqual(self.run_request(worker, {'id': UPDATE_ID, 'action': 'rollback'}), 0)
        self.assertEqual((calls, api.states[-1]), ([('stage-5', '')], 'cancelled'))

    def test_without_a_reply_from_the_crm_nothing_is_installed_and_the_result_stays_pending(self):
        class Offline(Api):
            def call(self, body):
                raise OSError('sem rede')

        worker, calls = self.updater('sem-crm', Offline())
        self.assertEqual(self.run_request(worker, self.request(self.manifest())), 1)
        status = updater.read_json(worker.inbox / 'status.json')
        self.assertEqual((calls, status['state'], status['unsent']), ([], 'failed', True))

    def test_reboot_resumes_the_request_and_gives_up_after_repeated_interruptions(self):
        api = Api()
        worker, calls = self.updater('retomada', api)
        worker.idle = lambda: (_ for _ in ()).throw(KeyboardInterrupt())
        with self.assertRaises(KeyboardInterrupt):
            updater.write_json(worker.inbox / 'request.json', self.request(self.manifest()))
            worker.download = lambda url, origin: (_ for _ in ()).throw(KeyboardInterrupt())
            worker.run()
        # O pedido continua na caixa (um processo morto nao passa pelo encerramento).
        stored = self.request(self.manifest())
        updater.write_json(worker.inbox / 'request.json', {**stored, 'runs': updater.MAX_RUNS})
        self.assertEqual(worker.run(), 1)
        self.assertEqual((calls, api.states[-1]), ([], 'failed'))
        self.assertFalse((worker.inbox / 'request.json').exists())

    def test_resume_after_the_install_finished_reports_it_instead_of_refusing(self):
        api = Api()
        worker, calls = self.updater('ja-instalada', api)
        self.assertEqual(self.run_request(worker, self.request(self.manifest())), 0)
        self.assertEqual(self.run_request(worker, {**self.request(self.manifest()), 'runs': 1}), 0)
        self.assertEqual((len(calls), api.states[-1]), (1, 'validating'))

    def test_a_folder_outside_the_updater_state_is_never_executed(self):
        api = Api()
        worker, calls = self.updater('forjado', api)
        outside = self.root / 'forjado-fora'
        outside.mkdir()
        updater.write_json(worker.state / 'in-progress.json', {'request': {'id': UPDATE_ID, 'action': 'install'}, 'stage': str(outside)})
        self.assertEqual(worker.run(), 0)
        updater.write_json(worker.state / 'installed.json', {'sequence': 1, 'stage': str(outside)})
        self.assertEqual(self.run_request(worker, {'id': UPDATE_ID, 'action': 'rollback'}), 1)
        self.assertEqual(calls, [])
        self.assertNotIn('union-pbx-agent/', updater.STATE.as_posix() + '/')

    def test_download_only_from_the_private_release_bucket_of_the_crm(self):
        for url in ('https://evil.example/storage/v1/object/sign/pbx-releases/1.tar.gz',
                    'http://projeto.supabase.co/storage/v1/object/sign/pbx-releases/1.tar.gz',
                    'https://projeto.supabase.co/storage/v1/object/sign/outro/1.tar.gz'):
            with self.assertRaises(updater.UpdateError):
                updater._download(url, Api.url)


class ProvisionerUpdateTest(unittest.TestCase):
    def test_provisioner_only_starts_the_fixed_unit(self):
        allowed = ['systemctl', 'start', '--no-block', provisioner.UPDATER_UNIT]
        self.assertEqual(provisioner.validate_argv(allowed), allowed)
        for argv in (['systemctl', 'start', '--no-block', 'ssh.service'], ['bash', '-c', 'id']):
            with self.assertRaises(provisioner.ProvisionerError):
                provisioner.validate_argv(argv)

    def test_update_request_is_stored_and_the_updater_started_without_extra_data(self):
        with tempfile.TemporaryDirectory() as folder:
            calls = []

            class Runner:
                def run(self, argv, **kwargs):
                    calls.append(provisioner.validate_argv(argv))
                    return 0, ''

            worker = provisioner.Provisioner(None, Runner(), None, state_dir=Path(folder), updates_dir=Path(folder) / 'updates')
            worker.start_update({'id': UPDATE_ID, 'action': 'shell', 'command': 'id'})
            self.assertEqual(calls, [])
            worker.start_update({'id': UPDATE_ID, 'action': 'install', 'manifest': '{}', 'signature': 'x', 'url': 'u', 'command': 'id'})
            stored = json.loads((Path(folder) / 'updates' / 'request.json').read_text())
            self.assertNotIn('command', stored)
            self.assertEqual(calls, [['systemctl', 'start', '--no-block', provisioner.UPDATER_UNIT]])

    def test_provisioner_resends_a_final_result_the_updater_could_not_deliver(self):
        with tempfile.TemporaryDirectory() as folder:
            sent = []

            class Bridge:
                def call(self, body):
                    sent.append(body)
                    return {}

            worker = provisioner.Provisioner(Bridge(), None, None, state_dir=Path(folder), updates_dir=Path(folder))
            status = Path(folder) / 'status.json'
            status.write_text(json.dumps({'id': UPDATE_ID, 'state': 'installing', 'at': 0, 'unsent': True}))
            worker.flush_update_status()
            self.assertEqual(sent, [], 'andamento nao e reenviado')
            status.write_text(json.dumps({'id': UPDATE_ID, 'state': 'validating', 'detail': None, 'at': 0, 'unsent': True}))
            worker.flush_update_status()
            worker.flush_update_status()
            self.assertEqual([(item['update_id'], item['state']) for item in sent], [(UPDATE_ID, 'validating')])

    def test_provisioner_writes_the_disk_reserve_only_when_valid(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / 'union-host.json'
            worker = provisioner.Provisioner(None, None, None, state_dir=Path(folder), host_settings=target)
            for value in (None, {}, {'recording_min_free_bytes': 10}, {'recording_min_free_bytes': '10737418240'}):
                worker.apply_host_settings(value)
            self.assertFalse(target.exists())
            worker.apply_host_settings({'recording_min_free_bytes': 10737418240, 'command': 'id'})
            self.assertEqual(json.loads(target.read_text()), {'recording_min_free_bytes': 10737418240})

    def test_managed_files_are_checked_every_six_hours_only_without_calls(self):
        report = {'checked_at': 1, 'profiles': [{'profile': 'legacy', 'status': 'repaired'}]}
        target = Path(tempfile.mkdtemp()) / 'reconcile.json'
        self.addCleanup(shutil.rmtree, target.parent)
        calls, clock = [], [1.0]

        class Runner:
            def run(self, argv, timeout=60, **_):
                provisioner.validate_argv(argv)
                calls.append(argv)
                target.write_text(json.dumps(report))
                return 0, ''

        with patch.object(provisioner, 'RECONCILE_REPORT', target):
            worker = provisioner.Provisioner(None, Runner(), None, monotonic=lambda: clock[0],
                                             agent_script=target.parent / 'agent.py')
            self.assertIsNone(worker.reconcile_files({'active_calls': 0.0}), 'instalacao sem o conferidor')
            (target.parent / 'reconcile.py').write_text('')
            self.assertIsNone(worker.reconcile_files({'active_calls': 1.0}))
            self.assertEqual(worker.reconcile_files({'active_calls': 0.0}), report)
            self.assertEqual(worker.reconcile_files({'active_calls': 0.0}), report)
            self.assertEqual(len(calls), 1)
            clock[0] += 6 * 3600
            worker.reconcile_files({'active_calls': 0.0})
        self.assertEqual(len(calls), 2)

    def test_main_profile_is_inventoried_but_never_provisioned_again(self):
        org = '00000000-0000-4000-8000-0000000000c3'
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root)
        (root / 'tenants').mkdir()
        (root / 'agent.json').write_text(json.dumps({'organization_id': org}))
        calls = []

        class Runner:
            def run(self, argv, timeout=60, **_):
                calls.append(argv)
                return 0, 'active\n'

        sampler = provisioner.Sampler(Runner(), tenant_root=root / 'tenants', proc_root=root)
        self.assertEqual(sampler.observed([org]), [{'organization_id': org, 'service': 'active'}])
        finished = []
        worker = provisioner.Provisioner(None, Runner(), sampler, tenant_root=root / 'tenants')
        with patch.object(worker, 'finish', side_effect=lambda job, ok, error=None, retry=False: finished.append((ok, error))):
            calls.clear()
            for kind in ('provision', 'rotate_key', 'revoke', 'suspend'):
                worker.execute({'id': '10000000-0000-4000-8000-000000000001', 'kind': kind, 'organization_id': org})
        self.assertEqual([ok for ok, _ in finished], [False] * 4)
        self.assertIn('somente a validacao', finished[0][1])
        self.assertEqual(calls, [], 'nenhum comando na VPS para a central principal')
        # Com perfil isolado, a empresa segue o fluxo normal e nao aparece duas vezes.
        (root / 'tenants' / org).mkdir()
        (root / 'tenants' / org / 'agent.json').write_text('{}')
        self.assertIsNone(provisioner.legacy_organization(root / 'tenants'))
        self.assertEqual(len(sampler.observed([org])), 1)

    def test_audio_maintenance_runs_once_a_day_only_without_calls(self):
        with tempfile.TemporaryDirectory() as folder:
            clock = [100.0]
            sounds = Path(folder) / 'sounds'
            (sounds / ('a' * 32)).mkdir(parents=True)
            (sounds / ('a' * 32) / 'x.wav').write_bytes(b'x' * 2000000)
            worker = provisioner.Provisioner(None, None, None, state_dir=Path(folder) / 'provisioner', sounds=sounds,
                                             monotonic=lambda: clock[0])
            with patch.object(audio_store, 'clean', side_effect=audio_store.UnreadableReference('x')) as clean:
                self.assertEqual(worker.maintain_audio({'active_calls': 1.0}), {})
                expected = {'audio_mb': 2.0, 'audio_saved_mb': 0.0}
                self.assertEqual(worker.maintain_audio({'active_calls': 0.0}), expected, 'limpeza recusada nao perde a medida')
                self.assertEqual(worker.maintain_audio({'active_calls': 0.0}), expected)
                clock[0] += 24 * 3600
                worker.maintain_audio({'active_calls': 0.0})
                self.assertEqual(clean.call_count, 2)

    def test_one_presented_version(self):
        self.assertEqual(provisioner.VERSION, release.VERSION)


if __name__ == '__main__':
    unittest.main()
