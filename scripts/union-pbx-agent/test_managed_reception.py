import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

import agent
import flow_runtime
import standard_reception


class ManagedReceptionTests(unittest.TestCase):
    def setUp(self):
        self.org=str(uuid.uuid4())
        self.qid=str(uuid.uuid4())
        self.job={'id':self.qid,'organization_id':self.org,'name':'Reception','test_extension':850,
                  'strategy':'ringall','ring_seconds':20,'max_wait_seconds':120,'enabled':True,
                  'updated_at':'2026-12-03T20:00:00Z','members':[{'organization_id':self.org,
                  'number':301,'endpoint_name':'uw-'+'a'*32,'position':1,'desired_enabled':True,
                  'provisioning_status':'applied'}]}
        self.config={'enabled':True,'voice':'feminino','welcome':None,'interval':30}

    def test_absent_preference_preserves_local_reception(self):
        with patch.object(agent,'apply_queue_job') as apply:
            agent.apply_managed_queue_job(self.job,self.org)
        apply.assert_called_once_with(self.job,self.org)

    def test_no_calls_and_rollback_when_apply_fails(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'queue-reception.json'
            old=agent.json_bytes({self.qid:{'interval':45}})
            path.write_bytes(old);path.chmod(0o600)
            with patch.object(agent,'CONFIG_DIR',Path(d)),patch.object(agent,'assert_no_calls'),patch.object(agent.grp,'getgrnam'),patch.object(standard_reception,'standard_assets',return_value={}),patch.object(agent,'apply_queue_job',side_effect=agent.AgentError('failed')):
                with self.assertRaises(agent.AgentError):
                    agent.apply_managed_queue_job({**self.job,'reception':self.config},self.org)
            self.assertEqual(path.read_bytes(),old)
            with patch.object(agent,'CONFIG_DIR',Path(d)),patch.object(agent,'assert_no_calls',side_effect=agent.Busy('active')),patch.object(agent,'apply_queue_job') as apply:
                with self.assertRaises(agent.Busy):
                    agent.apply_managed_queue_job({**self.job,'reception':self.config},self.org)
                apply.assert_not_called()
            self.assertEqual(path.read_bytes(),old)

    def test_foreign_prompt_rejected_before_download(self):
        other=str(uuid.uuid4());pid=str(uuid.uuid4())
        config={**self.config,'welcome':{'id':pid,'organization_id':other,'storage_path':other+'/'+pid+'.wav'}}
        with patch.object(agent,'assert_no_calls'),patch.object(agent.grp,'getgrnam'),patch.object(flow_runtime,'prepare_asset') as download:
            with self.assertRaises(agent.AgentError):
                agent.apply_managed_queue_job({**self.job,'reception':config},self.org)
            download.assert_not_called()

    def test_signed_urls_not_persisted_and_other_preferences_preserved(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'queue-reception.json'
            other=str(uuid.uuid4())
            path.write_bytes(agent.json_bytes({other:{'interval':60}}));path.chmod(0o600)
            pid=str(uuid.uuid4())
            meta={'id':pid,'organization_id':self.org,'storage_path':self.org+'/'+pid+'.wav','sha256':'b'*64,'duration_seconds':2,'size_bytes':32044,'url':'https://private.test/temporary'}
            config={**self.config,'welcome':meta}
            with patch.object(agent,'CONFIG_DIR',Path(d)),patch.object(agent,'assert_no_calls'),patch.object(agent.grp,'getgrnam'),patch.object(flow_runtime,'prepare_asset'),patch.object(standard_reception,'standard_assets',return_value={'wait':'union/wait','periodic':'union/wait'}),patch.object(agent,'apply_queue_job') as apply:
                agent.apply_managed_queue_job({**self.job,'reception':config},self.org)
            document=json.loads(path.read_text())
            self.assertEqual(document[other],{'interval':60})
            self.assertEqual(document[self.qid]['wait'],document[self.qid]['periodic'])
            self.assertNotIn('https:',path.read_text())
            apply.assert_called_once_with(self.job,self.org)
            with patch.object(agent,'CONFIG_DIR',Path(d)),patch.object(agent,'assert_no_calls'),patch.object(agent.grp,'getgrnam'),patch.object(agent,'apply_queue_job'):
                agent.apply_managed_queue_job({**self.job,'reception':{**self.config,'enabled':False}},self.org)
            self.assertEqual(json.loads(path.read_text()),{other:{'interval':60}})

    def test_periodic_toggle_removes_only_repeated_announcement(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'queue-reception.json'
            assets={'welcome':'welcome','wait':'wait','busy':'busy','timeout':'timeout','periodic':'periodic'}
            with patch.object(agent,'CONFIG_DIR',Path(d)),patch.object(agent,'assert_no_calls'),patch.object(agent.grp,'getgrnam'),patch.object(standard_reception,'standard_assets',return_value=assets),patch.object(agent,'apply_queue_job'):
                for enabled in (False,True):
                    agent.apply_managed_queue_job({**self.job,'reception':{**self.config,'periodic_enabled':enabled,'periodic_sequence':['periodic']}},self.org)
                    config=json.loads(path.read_text())[self.qid]
                    self.assertEqual('periodic' in config,enabled)
                    for key in ('welcome','wait','busy','timeout'):
                        self.assertEqual(config[key],assets[key])
                with self.assertRaises(agent.AgentError):
                    agent.apply_managed_queue_job({**self.job,'reception':{**self.config,'periodic_enabled':'false','periodic_sequence':['periodic']}},self.org)

    def test_ordered_periodic_sequence_preserves_queue(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'queue-reception.json'
            assets={'wait':'wait','periodic':'periodic','timeout':'timeout'}
            with patch.object(agent,'CONFIG_DIR',Path(d)),patch.object(agent,'assert_no_calls'),patch.object(agent.grp,'getgrnam'),patch.object(standard_reception,'standard_assets',return_value=assets),patch.object(agent,'apply_queue_job'):
                config={**self.config,'periodic_enabled':True,'periodic_sequence':['wait','periodic']}
                agent.apply_managed_queue_job({**self.job,'reception':config},self.org)
                self.assertEqual(json.loads(path.read_text())[self.qid]['periodic_sequence'],['wait','periodic'])
                with self.assertRaises(agent.AgentError):
                    agent.apply_managed_queue_job({**self.job,'reception':{**config,'periodic_sequence':['wait','wait']}},self.org)

    def test_timeout_policy_validation(self):
        agent.validate_timeout_policy({'timeout_action':'queue','timeout_target_id':str(uuid.uuid4())})
        for config in ({'timeout_action':'queue'},{'timeout_action':'extension','timeout_target_id':'invalid'},{'timeout_action':'unlimited'}):
            with self.assertRaises(agent.AgentError):agent.validate_timeout_policy(config)

if __name__=='__main__':unittest.main()
