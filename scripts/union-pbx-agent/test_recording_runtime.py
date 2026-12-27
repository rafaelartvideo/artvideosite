import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest
import os
import json
from unittest.mock import Mock, patch

import recording_runtime as runtime


class RecordingRuntimeTests(unittest.TestCase):
    def test_unprepared_runtime_never_advertises_or_modifies_routes(self):
        with tempfile.TemporaryDirectory() as folder:
            agent = SimpleNamespace(STATE_DIR=Path(folder))
            self.assertEqual(runtime.capability(agent, '00000000-0000-4000-8000-000000000001'), [])
            self.assertEqual(runtime.decorate(agent, b'original', 'internal'), b'original')
            self.assertEqual(list(Path(folder).iterdir()), [])

    def test_active_call_blocks_transaction_before_any_write(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'routing.conf'
            path.write_bytes(b'original')
            def busy():
                raise RuntimeError('active call')
            agent = SimpleNamespace(assert_no_calls=busy)
            with self.assertRaises(RuntimeError):
                runtime.transaction(agent, {path: (b'changed', 0o640, 0, 0)}, lambda: None)
            self.assertEqual(path.read_bytes(), b'original')

    @unittest.skipUnless(os.name == 'posix', 'POSIX metadata and ownership')
    def test_failed_verification_restores_bytes_mode_and_new_file(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path, new = root/'existing.conf', root/'new.conf'
            path.write_bytes(b'original')
            path.chmod(0o600)
            def atomic(target, raw, mode=0o600, gid=None):
                target.write_bytes(raw)
                target.chmod(mode)
            agent = SimpleNamespace(assert_no_calls=Mock(), BACKUP_DIR=root/'backup',
                                    write_atomic=atomic, json_bytes=lambda value:json.dumps(value).encode(),
                                    asterisk=Mock(return_value='Registered'), guarded_reload=Mock(return_value='Reloaded'),
                                    assert_fvx=Mock())
            def failed():
                raise RuntimeError('verification failed')
            with self.assertRaises(RuntimeError):
                runtime.transaction(agent, {path:(b'changed',0o640,os.getuid(),os.getgid()),
                                            new:(b'new',0o640,os.getuid(),os.getgid())}, failed)
            self.assertEqual(path.read_bytes(),b'original')
            self.assertEqual(path.stat().st_mode&0o777,0o600)
            self.assertFalse(new.exists())
            self.assertTrue(any((root/'backup').glob('recordings-*/manifest.json')))

    def test_catalog_only_adds_applied_owned_enabled_universal_connections(self):
        from universal_telephony import names
        org = '00000000-0000-4000-8000-000000000001'
        cid = '11111111-1111-4111-8111-111111111111'
        other = '22222222-2222-4222-8222-222222222222'
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root/'universal-telephony.json'
            path.touch()
            agent = SimpleNamespace(STATE_DIR=root, PROFILE_ID=org)
            value = {'organization_id':org,'status':'applied','snapshot':{
                'organization_id':org,'document':{'routing_enabled':True,'connections':[
                    {'id':cid,'enabled':True,'inbound_enabled':True,'outbound_enabled':False},
                    {'id':other,'enabled':False,'inbound_enabled':True,'outbound_enabled':True}]}}}
            with patch.object(runtime, 'trusted'), patch('universal_telephony_runtime.load', return_value=value):
                self.assertEqual(runtime.catalog(agent, org), [names(org,cid)['endpoint']])
                value['status']='prepared'
                self.assertEqual(runtime.catalog(agent, org), [])
                value['organization_id']=other
                with self.assertRaises(runtime.RecordingRuntimeError):
                    runtime.catalog(agent, org)


if __name__ == '__main__':
    unittest.main()
