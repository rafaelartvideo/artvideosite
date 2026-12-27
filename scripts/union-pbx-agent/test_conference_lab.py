import unittest
import tempfile
from pathlib import Path
import uuid
from unittest.mock import patch

import conference_lab as c


class ConferenceLabTests(unittest.TestCase):
    def setUp(self):
        self.org=str(uuid.uuid4())
        self.room='uwc-'+'a'*28
        self.e1='uw-'+'1'*32;self.e2='uw-'+'2'*32;self.e3='uw-'+'3'*32
        self.owned={'301':self.e1,'302':self.e2,'303':self.e3}
        self.attempted={'301':self.e1,'302':self.e2}

    def test_internal_exact_invite(self):
        self.assertEqual(c.plan_invites(['303'],self.owned,self.attempted,self.room),
                         [('303',self.e3,'channel originate PJSIP/'+self.e3+' application ConfBridge '+self.room)])

    def test_refuses_trunk_injection_duplicate_and_limit(self):
        for n in ['5511999999999','850','900','301','303 application Hangup','303\n']:
            with self.subTest(n=n),self.assertRaises(c.ConferenceError):
                c.plan_invites([n],self.owned,self.attempted,self.room)
        for room in ['all','uwc-a','uwc-'+'a'*28+'\n']:
            with self.assertRaises(c.ConferenceError):c.plan_invites(['303'],self.owned,self.attempted,room)
        with self.assertRaises(c.ConferenceError):c.plan_invites(['303','303'],self.owned,self.attempted,self.room)
        with self.assertRaises(c.ConferenceError):c.plan_invites(['303'],self.owned,{'1':self.e1,'2':self.e2,'3':'uw-'+'4'*32,'4':'uw-'+'5'*32},self.room)
        with self.assertRaises(c.ConferenceError):c.plan_invites(['303'],{'303':'union-fvx'},self.attempted,self.room)

    def test_catalog_rejects_cross_tenant(self):
        row={'organization_id':self.org,'number':301,'endpoint':self.e1,'enabled':True}
        self.assertEqual(c.catalog(self.org,[row]),{'301':self.e1})
        with self.assertRaises(c.ConferenceError):c.catalog(self.org,[{**row,'organization_id':str(uuid.uuid4())}])
        with self.assertRaises(c.ConferenceError):c.catalog(self.org,[row,{**row,'number':302}])

    def output(self,*lines):
        return 'Channel Flags User Profile Bridge Profile Menu CallerID\n===== ===== ===== ===== ===== =====\n'+'\n'.join(lines)

    def test_participants_are_observed_not_inferred(self):
        raw=self.output('PJSIP/'+self.e1+'-00000001 m default_user default_bridge 301',
                        'PJSIP/'+self.e2+'-00000002 default_user default_bridge 302')
        members=c.parse_members(raw,self.room,self.attempted)
        self.assertTrue(members['301']['muted']);self.assertFalse(members['302']['muted'])
        self.assertEqual(c.participant_command('kick',self.room,'302',members),
                         'confbridge kick '+self.room+' PJSIP/'+self.e2+'-00000002')
        with self.assertRaises(c.ConferenceError):c.participant_command('kick',self.room,'303',members)
        self.assertEqual(c.parse_members("No conference bridge named '"+self.room+"' found!",self.room,self.attempted),{})

    def test_unexpected_room_member_blocks_controls(self):
        for raw in [self.output('PJSIP/'+self.e3+'-00000001 default_user default_bridge'),
                    self.output('PJSIP/union-fvx-00000001 default_user default_bridge'),
                    self.output('PJSIP/'+self.e1+'-00000001 default_user default_bridge','PJSIP/'+self.e1+'-00000002 default_user default_bridge'),
                    'No such command']:
            with self.assertRaises(c.ConferenceError):c.parse_members(raw,self.room,self.attempted)

    def test_never_invite_active_endpoint(self):
        invite=c.plan_invites(['303'],self.owned,self.attempted,self.room)
        with self.assertRaises(c.ConferenceError):
            c.check_idle_endpoints(invite,{'complete':True,'channels':{'id':{'channel':'PJSIP/'+self.e3+'-00000001'}}})
        c.check_idle_endpoints(invite,{'complete':True,'channels':{'id':{'channel':'PJSIP/'+self.e1+'-00000001'}}})
        with self.assertRaises(c.ConferenceError):c.check_idle_endpoints(invite,{'complete':False,'channels':{}})

    def test_unconfirmed_invite_is_reserved_before_command(self):
        data={'room':self.room,'attempted':dict(self.attempted)}
        calls=[]
        invite=c.plan_invites(['303'],self.owned,self.attempted,self.room)
        def write(path,raw):
            calls.append(('write',raw))
        def command(cmd):
            calls.append(('command',cmd))
            raise c.ConferenceError('uncertain')
        with patch.object(c,'room_path',return_value='room.json'):
            with self.assertRaises(c.ConferenceError):c.submit_invite(data,invite,command=command,write=write)
        self.assertEqual([item[0] for item in calls],['write','command'])
        self.assertEqual(data['attempted']['303'],self.e3)
        with self.assertRaises(c.ConferenceError):c.plan_invites(['303'],self.owned,data['attempted'],self.room)

    @unittest.skipUnless(c.os.geteuid()==0,'root-owned pilot state')
    def test_mutations_are_serialized(self):
        with tempfile.TemporaryDirectory() as d,patch.object(c.agent,'STATE_DIR',Path(d)):
            with c.mutation_lock():
                with self.assertRaises(c.ConferenceError):
                    with c.mutation_lock():self.fail('parallel operation admitted')
            with c.mutation_lock():pass

    def test_native_help_is_not_an_execution_error(self):
        from types import SimpleNamespace
        outputs=[
            "\n  -= Info about Application 'ConfBridge' =- \n[Description]\nFAILED: The channel encountered an error.\n",
            "Usage1: channel originate <tech/data> application <appname> [appdata]\nUsage2: channel originate <tech/data> extension [exten@context]\n",
            "Conference Bridge Name           Users  Marked Locked Muted\n================================ ====== ====== ====== =====\n",
        ]
        with patch.object(c.subprocess,'run',side_effect=[SimpleNamespace(stdout=x) for x in outputs]):
            c.ensure_native()
        for output in ["No such command 'confbridge list'", "Usage: confbridge mute <conference> <channel>", "No channel named 'x' found in conference y"]:
            with patch.object(c.subprocess,'run',return_value=SimpleNamespace(stdout=output)):
                with self.assertRaises(c.ConferenceError):c.cli('confbridge mute '+self.room+' x')
        with patch.object(c.subprocess,'run',return_value=SimpleNamespace(stdout="Your application(s) is (are) not registered")):
            with self.assertRaises(c.ConferenceError):c.ensure_native()

if __name__=='__main__':unittest.main()
