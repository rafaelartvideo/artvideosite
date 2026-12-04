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

    def test_timeout_policy_validation(self):
        for policy in ({'timeout_action':'hangup','timeout_target_id':None},{'timeout_action':'unlimited','timeout_target_id':None},{'timeout_action':'queue','timeout_target_id':str(uuid.uuid4())}):
            agent.validate_timeout_policy(policy)
        for policy in ({'timeout_action':'bad'},{'timeout_action':'queue'},{'timeout_action':'extension','timeout_target_id':'123'},{'timeout_action':'hangup','timeout_target_id':str(uuid.uuid4())}):
            with self.assertRaises(agent.AgentError):agent.validate_timeout_policy(policy)

    def test_timeout_routing_stays_in_company_and_unlimited_omits_queue_timeout(self):
        source=self.job
        target={**self.job,'id':str(uuid.uuid4()),'test_extension':851}
        states={source['id']:source,target['id']:target}
        policy={'interval':30,'timeout':'union/timeout','transfer':'union/transfer','timeout_action':'queue','timeout_target_id':target['id']}
        with patch.object(agent,'queue_states',return_value=states),patch.object(agent,'queue_reception',side_effect=lambda s:policy if s['id']==source['id'] else None),patch.object(agent,'call_mode_support',return_value=None),patch.object(agent,'recording_support',return_value=None):
            _,routes,_,_=agent.render_queue_configs()
            self.assertIn(b'Playback(union/transfer)',routes)
            self.assertIn(('Goto('+agent.QUEUE_TEST_CONTEXT+',851,1)').encode(),routes)
            self.assertIn(('UW_Q_'+uuid.UUID(target['id']).hex).encode(),routes)
            policy.update(timeout_action='unlimited',timeout_target_id=None)
            _,routes,_,_=agent.render_queue_configs()
            self.assertIn(('Queue('+agent.queue_identity(source['id'])+',,,,)').encode(),routes)
            self.assertNotIn(b'Playback(union/timeout)',routes)
            policy.update(timeout_action='queue',timeout_target_id=target['id'])
            target['organization_id']=str(uuid.uuid4())
            _,routes,_,_=agent.render_queue_configs()
            self.assertNotIn(b'Playback(union/transfer)',routes)
            self.assertIn(b'Playback(union/timeout)',routes)

    def test_ramal_target_is_locally_provisioned_and_cannot_be_renumbered(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);(root/'extensions').mkdir()
            pid=str(uuid.uuid4())
            path=root/'extensions'/(pid+'.json')
            state={'id':pid,'organization_id':self.org,'number':305,'endpoint':'uw-'+'b'*32,'enabled':True}
            path.write_text(json.dumps(state))
            policy={'timeout_action':'extension','timeout_target_id':pid}
            with patch.object(agent,'STATE_DIR',root),patch.object(agent,'queue_states',return_value={self.job['id']:self.job}),patch.object(agent,'queue_reception',return_value=policy):
                self.assertEqual(agent.timeout_destination(self.job,policy,{})[1],305)
                with self.assertRaises(agent.Busy):agent.guard_timeout_destination('extension',pid,True,306)
                state['organization_id']=str(uuid.uuid4());path.write_text(json.dumps(state))
                self.assertIsNone(agent.timeout_destination(self.job,policy,{}))

if __name__=='__main__':unittest.main()
