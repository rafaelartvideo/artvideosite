"""Resolucao principal/isolado, versao oficial unica e catalogo de audios no lado da VPS."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import unittest
from unittest.mock import patch
import uuid
import wave

import release

HERE = Path(__file__).parent
ORG = '00000000-0000-4000-8000-0000000000a1'
OTHER = '00000000-0000-4000-8000-0000000000b2'


class ReleaseTests(unittest.TestCase):
    def test_committed_manifest_matches_the_sources(self):
        # Alterou um modulo? Rode `python3 scripts/union-pbx-agent/release.py write`.
        self.assertEqual(json.loads((HERE / 'release.json').read_text()), release.manifest(HERE))

    def test_every_module_the_services_import_is_published(self):
        local = {path.stem for path in HERE.glob('*.py')}
        published = {name[:-3] for name in release.MODULES}
        for name in release.MODULES:
            text = (HERE / name).read_text(encoding='utf-8')
            imported = set()
            for found in re.findall(r'^\s*(?:from\s+(\w+)\s+import|import\s+([\w, ]+))', text, re.M):
                imported.update(item.strip().split(' ')[0] for item in (found[0] or found[1]).split(','))
            self.assertLessEqual(imported & local, published, name)

    def test_installed_report_detects_drift_and_missing_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            for name in release.MODULES:
                shutil.copy(HERE / name, folder / name)
            self.assertEqual(release.installed_report(folder)['version'], '0.0.0')
            shutil.copy(HERE / 'release.json', folder / 'release.json')
            official = json.loads((HERE / 'release.json').read_text())
            report = release.installed_report(folder)
            self.assertEqual((report['version'], report['digest'], report['drift']),
                             (official['version'], official['digest'], []))
            (folder / 'call_flows.py').write_text('# alterado na mao\n')
            (folder / 'agent.py').unlink()
            report = release.installed_report(folder)
            self.assertEqual(report['drift'], ['agent.py', 'call_flows.py'])
            self.assertNotEqual(report['digest'], official['digest'])


@unittest.skipUnless(os.name == 'posix', 'O agente depende de modulos do Linux')
class ProfileResolutionTests(unittest.TestCase):
    def setUp(self):
        import agent
        self.agent = agent
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        patcher = patch.object(agent, 'TENANT_CONFIG_ROOT', self.root / 'tenants')
        patcher.start()
        self.addCleanup(patcher.stop)

    def config(self, path, org):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({'organization_id': org}))

    def test_main_configuration_resolves_without_a_tenant_folder(self):
        self.config(self.root / 'agent.json', ORG)
        self.assertIsNone(self.agent.resolve_organization(ORG))
        with patch.object(self.agent, 'select_profile') as select:
            self.agent.select_organization(ORG)
        select.assert_not_called()

    def test_isolated_profile_resolves_to_its_own_folder(self):
        self.config(self.root / 'agent.json', ORG)
        self.config(self.root / 'tenants' / OTHER / 'agent.json', OTHER)
        self.assertEqual(self.agent.resolve_organization(OTHER), OTHER)

    def test_missing_wrong_ambiguous_and_invalid_organizations_are_explained(self):
        with self.assertRaisesRegex(self.agent.AgentError, 'nao tem central'):
            self.agent.resolve_organization(ORG)
        self.config(self.root / 'tenants' / ORG / 'agent.json', OTHER)
        with self.assertRaisesRegex(self.agent.AgentError, 'outra organizacao'):
            self.agent.resolve_organization(ORG)
        self.config(self.root / 'tenants' / ORG / 'agent.json', ORG)
        self.config(self.root / 'agent.json', ORG)
        with self.assertRaisesRegex(self.agent.AgentError, 'duas vezes'):
            self.agent.resolve_organization(ORG)
        for invalid in ('../etc', ORG.upper(), '', None):
            with self.assertRaises(self.agent.AgentError):
                self.agent.resolve_organization(invalid)

    def test_profile_still_being_created_is_only_accepted_when_asked(self):
        self.assertEqual(self.agent.resolve_organization(OTHER, pending_ok=True), OTHER)

    def test_symlinked_configuration_is_refused(self):
        self.config(self.root / 'real.json', ORG)
        (self.root / 'agent.json').symlink_to(self.root / 'real.json')
        with self.assertRaisesRegex(self.agent.AgentError, 'insegura'):
            self.agent.resolve_organization(ORG)


def wav(seconds=1, channels=1, rate=8000, level=1000):
    out = io.BytesIO()
    with wave.open(out, 'wb') as audio:
        audio.setnchannels(channels)
        audio.setsampwidth(2)
        audio.setframerate(rate)
        audio.writeframes(level.to_bytes(2, 'little', signed=True) * int(seconds * rate * channels))
    return out.getvalue()


@unittest.skipUnless(os.name == 'posix', 'O agente depende de modulos do Linux')
class CatalogTests(unittest.TestCase):
    def setUp(self):
        import agent
        import audio_catalog
        self.agent, self.catalog = agent, audio_catalog
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.group = os.getgid()
        for target, name, value in (
            (audio_catalog, 'CACHE', self.root / 'cache'),
            (audio_catalog, 'SOUNDS', self.root / 'sounds'),
            (audio_catalog, 'MOH_DIR', self.root / 'moh.d'),
            (audio_catalog, 'MOH_FILE', self.root / 'moh.d' / 'uw-union.conf'),
            (audio_catalog, 'MOH_MAIN', self.root / 'musiconhold.conf'),
            (agent, 'STATE_DIR', self.root / 'state'),
            (audio_catalog.os, 'chown', lambda *args: None),
        ):
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        for folder in ('sounds', 'moh.d', 'state'):
            (self.root / folder).mkdir()

    def meta(self, raw, **changes):
        sha = hashlib.sha256(raw).hexdigest()
        host = self.agent.URL.split('/functions/')[0]
        return {'id': str(uuid.uuid4()), 'sha256': sha, 'size_bytes': len(raw), 'duration_seconds': 1,
                'url': host + '/storage/v1/object/sign/pbx-audio-catalog/' + sha + '.wav?token=x', **changes}

    def test_download_only_when_needed_and_corrupted_cache_is_replaced(self):
        raw = wav()
        calls = []
        download = lambda url: calls.append(url) or raw
        self.assertEqual(self.catalog.fetch(self.agent, self.meta(raw), downloader=download), raw)
        self.assertEqual(self.catalog.fetch(self.agent, self.meta(raw), downloader=download), raw)
        self.assertEqual(len(calls), 1)
        (self.root / 'cache' / (hashlib.sha256(raw).hexdigest() + '.wav')).write_bytes(b'corrompido')
        self.assertEqual(self.catalog.fetch(self.agent, self.meta(raw), downloader=download), raw)
        self.assertEqual(len(calls), 2)

    def test_tampered_content_format_and_foreign_address_are_refused(self):
        raw = wav()
        with self.assertRaisesRegex(self.catalog.CatalogError, 'divergente'):
            self.catalog.fetch(self.agent, self.meta(raw), downloader=lambda url: wav(level=2000))
        for bad in (wav(channels=2), wav(rate=44100), wav(seconds=61), raw[:-4], b'RIFF' + b'0' * 60):
            with self.assertRaises(self.catalog.CatalogError):
                self.catalog.frames(bad)
        sha = hashlib.sha256(raw).hexdigest()
        for url in ('https://atacante.example/storage/v1/object/sign/pbx-audio-catalog/' + sha + '.wav',
                    self.agent.URL.split('/functions/')[0] + '/storage/v1/object/sign/outro-bucket/' + sha + '.wav',
                    'http://' + self.agent.URL.split('//')[1].split('/')[0] + '/storage/v1/object/sign/pbx-audio-catalog/' + sha + '.wav'):
            with self.assertRaisesRegex(self.catalog.CatalogError, 'nao permitido'):
                self.catalog.fetch(self.agent, self.meta(raw, url=url), downloader=lambda _: raw)
        self.assertFalse((self.root / 'cache' / (sha + '.wav')).exists())

    def test_overrides_reject_unknown_functions(self):
        with self.assertRaises(self.catalog.CatalogError):
            self.catalog.overrides(self.agent, {'shell': {}}, ('welcome',))
        self.assertEqual(self.catalog.overrides(self.agent, None, ('welcome',)), {})

    def test_music_is_tenant_scoped_and_can_be_undone(self):
        (self.root / 'musiconhold.conf').write_text('[default]\nmode=files\n' + self.catalog.MOH_INCLUDE + '\n')
        (self.root / 'moh.d' / 'uw-union.conf').write_text('; gerado\n')
        queue, other_queue = str(uuid.uuid4()), str(uuid.uuid4())
        loaded = lambda command: (self.root / 'moh.d' / 'uw-union.conf').read_text()
        self.assertEqual(self.catalog.music_classes(self.agent), {})
        with patch.object(self.agent, 'asterisk', side_effect=loaded):
            self.catalog.install_music(self.agent, ORG, queue, wav(seconds=90), self.group)
            first = (self.root / 'moh.d' / 'uw-union.conf').read_text()
            undo = self.catalog.install_music(self.agent, ORG, other_queue, wav(seconds=2), self.group)
            self.assertEqual(len(self.catalog.music_classes(self.agent)), 2)
            undo()
            self.assertEqual((self.root / 'moh.d' / 'uw-union.conf').read_text(), first)
            self.assertEqual(list(self.catalog.music_classes(self.agent)), [queue])
            self.catalog.install_music(self.agent, ORG, queue, None, self.group)
        self.assertEqual(self.catalog.music_classes(self.agent), {})
        self.assertNotIn('[uwmoh-', (self.root / 'moh.d' / 'uw-union.conf').read_text())

    def test_music_not_loaded_by_asterisk_is_rolled_back(self):
        (self.root / 'musiconhold.conf').write_text(self.catalog.MOH_INCLUDE + '\n')
        (self.root / 'moh.d' / 'uw-union.conf').write_text('; gerado\n')
        with patch.object(self.agent, 'asterisk', return_value=''):
            with self.assertRaisesRegex(self.catalog.CatalogError, 'nao carregou'):
                self.catalog.install_music(self.agent, ORG, str(uuid.uuid4()), wav(), self.group)
        self.assertEqual((self.root / 'moh.d' / 'uw-union.conf').read_text(), '; gerado\n')
        self.assertEqual(self.catalog.music_classes(self.agent), {})

    def test_music_requires_the_installed_include(self):
        (self.root / 'musiconhold.conf').write_text('[default]\n')
        with self.assertRaisesRegex(self.catalog.CatalogError, 'atualizacao da VPS'):
            self.catalog.install_music(self.agent, ORG, str(uuid.uuid4()), wav(), self.group)

    def test_chosen_audios_replace_only_their_functions_and_fail_without_partial_state(self):
        import standard_reception
        queue = str(uuid.uuid4())
        job = {'id': queue, 'organization_id': ORG, 'name': 'Recepcao', 'test_extension': 850, 'strategy': 'ringall',
               'ring_seconds': 20, 'max_wait_seconds': 120, 'enabled': True, 'updated_at': '2026-12-03T20:00:00Z',
               'members': [{'organization_id': ORG, 'number': 301, 'endpoint_name': 'uw-' + 'a' * 32, 'position': 1,
                            'desired_enabled': True, 'provisioning_status': 'applied'}]}
        reception = {'enabled': True, 'voice': 'feminino', 'welcome': None, 'interval': 30}
        audio = {'welcome': {'role': 'welcome'}, 'music': {'role': 'music'}}
        (self.root / 'musiconhold.conf').write_text(self.catalog.MOH_INCLUDE + '\n')
        (self.root / 'moh.d' / 'uw-union.conf').write_text('; gerado\n')
        seen = {}

        def assets(org, voice, group, include_welcome=True, overrides=None):
            seen['overrides'] = sorted(overrides or {})
            return {'wait': 'union/wait', 'periodic': 'union/wait'}

        def fetch(agent, meta, max_seconds=60, downloader=None):
            return wav(seconds=2)

        loaded = lambda command: (self.root / 'moh.d' / 'uw-union.conf').read_text()
        with patch.object(self.agent, 'CONFIG_DIR', self.root), patch.object(self.agent, 'assert_no_calls'), \
                patch.object(self.agent.grp, 'getgrnam') as group, patch.object(self.agent, 'asterisk', side_effect=loaded), \
                patch.object(self.catalog, 'fetch', side_effect=fetch), \
                patch.object(standard_reception, 'standard_assets', side_effect=assets):
            group.return_value.gr_gid = self.group
            with patch.object(self.agent, 'apply_queue_job', side_effect=self.agent.AgentError('falhou')):
                with self.assertRaises(self.agent.AgentError):
                    self.agent.apply_managed_queue_job({**job, 'reception': reception, 'audio': audio}, ORG)
            self.assertFalse((self.root / 'queue-reception.json').exists())
            self.assertEqual(self.catalog.music_classes(self.agent), {})
            with patch.object(self.agent, 'apply_queue_job') as apply:
                self.agent.apply_managed_queue_job({**job, 'reception': reception, 'audio': audio}, ORG)
        apply.assert_called_once_with(job, ORG)
        self.assertEqual(seen['overrides'], ['welcome'])
        self.assertEqual(list(self.catalog.music_classes(self.agent)), [queue])
        self.assertNotIn('union/pbx-audio', (self.root / 'queue-reception.json').read_text())

    def test_org_default_notices_move_to_the_catalog_without_changing_what_plays(self):
        standard = self.catalog.standard
        local = {'busy': wav(level=11), 'periodic': wav(level=22)}
        closing = wav(level=33)
        host = self.agent.URL.split('/functions/')[0]

        def meta(raw):
            sha = hashlib.sha256(raw).hexdigest()
            return {'sha256': sha, 'size_bytes': len(raw),
                    'url': host + '/storage/v1/object/sign/pbx-audio-catalog/' + sha + '.wav?token=x'}

        with patch.object(standard, 'queue_supplement', return_value=local), \
                patch.object(standard, 'queue_timeout_asset', return_value=closing):
            report = self.catalog.defaults_report(self.agent, ORG)
            self.assertEqual(set(report), set(self.catalog.DEFAULT_KEYS))
            self.assertEqual({item['origin'] for item in report.values()}, {'local'})
            self.assertEqual(self.catalog.default_overrides(self.agent, 'feminino'), {})
            sent = {}
            with patch.object(self.catalog, '_signed_upload',
                              side_effect=lambda agent, config, notice, voice, raw: sent.update({notice + '_' + voice: raw})):
                self.assertEqual(self.catalog.publish_defaults(self.agent, {'organization_id': ORG},
                                                               ['busy_feminino', 'timeout_feminino', 'inexistente']), 2)
            self.assertEqual(sent, {'default_busy_feminino': local['busy'], 'default_timeout_feminino': closing})

            published = {'busy_feminino': local['busy'], 'periodic_feminino': local['periodic'], 'timeout_feminino': closing}
            by_url = {meta(raw)['url']: raw for raw in published.values()}
            with patch.object(self.catalog, '_download', side_effect=by_url.__getitem__):
                self.assertEqual(self.catalog.apply_defaults(self.agent, {k: meta(v) for k, v in published.items()}), 3)
            chosen = self.catalog.default_overrides(self.agent, 'feminino')
            # Mesmos bytes, mesmo nome de arquivo instalado: a configuracao gerada nao muda.
            self.assertEqual({role: standard.wav(data) for role, data in chosen.items()},
                             {'busy': local['busy'], 'periodic': local['periodic'], 'timeout': closing})
            self.assertEqual(self.catalog.default_overrides(self.agent, 'masculino'), {})
            report = self.catalog.defaults_report(self.agent, ORG)
            self.assertEqual(report['busy_feminino'], {'sha': meta(local['busy'])['sha256'], 'origin': 'catalog'})
            self.assertEqual(report['busy_masculino']['origin'], 'local')

            # Download com falha mantem o aviso anterior.
            newer = wav(level=44)
            with patch.object(self.catalog, '_download', side_effect=lambda url: b'corrompido'):
                with self.assertRaises(self.catalog.CatalogError):
                    self.catalog.apply_defaults(self.agent, {'periodic_feminino': meta(newer)})
            self.assertEqual(self.catalog.catalog_defaults(self.agent)['periodic_feminino'], local['periodic'])
            with self.assertRaises(self.catalog.CatalogError):
                self.catalog.apply_defaults(self.agent, {'welcome_feminino': meta(newer)})

    def test_previews_follow_the_catalog_default(self):
        import zipfile
        pack = io.BytesIO()
        with zipfile.ZipFile(pack, 'w') as archive:
            for voice in ('feminino', 'masculino'):
                archive.writestr('catalogo/aguarde_atendimento_' + voice + '.wav', wav())
        own = wav(level=55)
        with patch.object(self.catalog.standard, 'verified_pack', return_value=pack.getvalue()), \
                patch.object(self.catalog.standard, 'queue_supplement', return_value=None):
            assets = self.catalog.preview_assets(ORG, {'periodic_feminino': own})
        self.assertEqual(assets['periodic_feminino'], ('custom', own))
        self.assertEqual(assets['periodic_masculino'][0], 'standard')

    def test_previews_cover_both_voices_with_their_origin(self):
        import zipfile
        pack = io.BytesIO()
        with zipfile.ZipFile(pack, 'w') as archive:
            for voice, level in (('feminino', 1000), ('masculino', 2000)):
                archive.writestr('catalogo/aguarde_atendimento_' + voice + '.wav', wav(level=level))
        with patch.object(self.catalog.standard, 'verified_pack', return_value=pack.getvalue()), \
                patch.object(self.catalog.standard, 'queue_supplement', return_value=None):
            assets = self.catalog.preview_assets(ORG)
            manifest = self.catalog.sync_request(ORG, force=True)
            self.assertIsNone(self.catalog.sync_request(ORG))
            sent = []
            with patch.object(self.catalog, 'publish_preview', side_effect=lambda agent, config, key, raw: sent.append(key)):
                count = self.catalog.publish_requested(self.agent, {'organization_id': ORG},
                                                       ['periodic_feminino', 'standard_masculino', 'inexistente'])
        self.assertEqual(sorted(assets), ['periodic_feminino', 'periodic_masculino', 'standard_feminino', 'standard_masculino'])
        self.assertEqual(manifest['periodic_feminino']['source'], 'standard')
        self.assertNotEqual(manifest['periodic_feminino']['sha'], manifest['periodic_masculino']['sha'])
        self.assertEqual((count, sent), (2, ['periodic_feminino', 'standard_masculino']))


if __name__ == '__main__':
    unittest.main()
