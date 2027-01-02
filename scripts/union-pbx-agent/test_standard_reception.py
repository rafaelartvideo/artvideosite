import hashlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid
import zipfile

import standard_reception as standard
from configure_queue_reception import wav


class StandardReceptionTests(unittest.TestCase):
    def fixture(self):
        out=io.BytesIO()
        with zipfile.ZipFile(out,'w') as z:
            for voice in ('feminino','masculino'):
                for key in ('boas_vindas','aguarde_atendimento','encerramento'):
                    z.writestr('catalogo/'+key+'_'+voice+'.wav',wav(b'\0\0'*8000))
        return out.getvalue()

    def test_pack_missing_or_changed_never_enables_capability(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'pack.zip'
            with patch.object(standard,'PACK',p):
                self.assertFalse(standard.pack_ready())
                p.write_bytes(self.fixture());p.chmod(0o600)
                self.assertFalse(standard.pack_ready())
                with patch.object(standard,'PACK_SHA256',hashlib.sha256(p.read_bytes()).hexdigest()):
                    self.assertTrue(standard.pack_ready())
                    p.chmod(0o666)
                    self.assertFalse(standard.pack_ready())

    def test_standard_wait_and_timeout_automatic_and_custom_keeps_standard_voice(self):
        org=str(uuid.uuid4())
        with patch.object(standard,'verified_pack',return_value=self.fixture()),patch.object(standard,'store',side_effect=['wait','timeout','welcome']) as store:
            self.assertEqual(standard.standard_assets(org,'masculino',0),{'wait':'wait','periodic':'wait','timeout':'timeout','welcome':'welcome'})
            self.assertTrue(all(call.args[0]==org for call in store.call_args_list))
        with patch.object(standard,'verified_pack',return_value=self.fixture()),patch.object(standard,'store',side_effect=['wait','timeout']):
            self.assertEqual(standard.standard_assets(org,'feminino',0,include_welcome=False),{'wait':'wait','periodic':'wait','timeout':'timeout'})
        with self.assertRaises(ValueError):
            standard.standard_assets(org,'../../other',0)

    def test_supplement_is_tenant_scoped_and_preserves_welcome_and_timeout(self):
        self.assertIsNone(standard.queue_supplement(str(uuid.uuid4()),'feminino'))
        org=standard.QUEUE_SUPPLEMENT_ORG
        raw=wav(b'\0\0'*8000)
        with patch.object(standard,'verified_pack',return_value=self.fixture()),patch.object(standard,'queue_supplement',return_value={'busy':raw,'periodic':raw}),patch.object(standard,'queue_timeout_asset',return_value=None),patch.object(standard,'store',side_effect=['old_wait','timeout','welcome','busy','periodic']):
            self.assertEqual(standard.standard_assets(org,'feminino',0),{'wait':'old_wait','periodic':'periodic','timeout':'timeout','welcome':'welcome','busy':'busy'})

    def test_catalog_default_produces_the_same_installed_files_as_the_local_pack(self):
        org=standard.QUEUE_SUPPLEMENT_ORG
        busy,periodic,closing=(wav(bytes([n,0])*8000) for n in (1,2,3))
        def build(supplement,timeout,overrides):
            with patch.object(standard,'verified_pack',return_value=self.fixture()),patch.object(standard,'queue_supplement',return_value=supplement),patch.object(standard,'queue_timeout_asset',return_value=timeout),patch.object(standard,'store',side_effect=lambda o,data,g:hashlib.sha256(data).hexdigest()):
                return standard.standard_assets(org,'feminino',0,overrides=overrides)
        legacy=build({'busy':busy,'periodic':periodic},closing,None)
        catalog=build(None,None,{'busy':standard.samples(busy),'periodic':standard.samples(periodic),'timeout':standard.samples(closing)})
        self.assertEqual(catalog,legacy)

    def test_timeout_supplement_is_verified_and_tenant_scoped(self):
        org=standard.QUEUE_SUPPLEMENT_ORG
        raw=wav(b'\x01\x00'*8000)
        out=io.BytesIO()
        with zipfile.ZipFile(out,'w') as z:
            for voice in ('feminino','masculino'):
                z.writestr('catalogo/tempo_espera_excedido_'+voice+'.wav',raw)
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'timeout.zip'
            p.write_bytes(out.getvalue());p.chmod(0o600)
            with patch.object(standard,'QUEUE_TIMEOUT_PACK',p),patch.object(standard,'QUEUE_TIMEOUT_SHA256',hashlib.sha256(p.read_bytes()).hexdigest()):
                self.assertIsNone(standard.queue_timeout_asset(str(uuid.uuid4()),'feminino'))
                for voice in ('feminino','masculino'):
                    self.assertEqual(standard.queue_timeout_asset(org,voice),raw)
                with patch.object(standard,'verified_pack',return_value=self.fixture()),patch.object(standard,'queue_supplement',return_value={'busy':raw,'periodic':raw}),patch.object(standard,'store',side_effect=['old_wait','old_timeout','welcome','busy','periodic','new_timeout']):
                    self.assertEqual(standard.standard_assets(org,'feminino',0),{'wait':'old_wait','periodic':'periodic','timeout':'new_timeout','welcome':'welcome','busy':'busy'})
                p.write_bytes(b'invalid')
                with self.assertRaises(ValueError):standard.queue_timeout_asset(org,'feminino')

    def test_native_menu_uses_only_fixed_fragments_and_actual_digit_order(self):
        org=str(uuid.uuid4());out=io.BytesIO()
        keys=['menu_inicio','menu_atendente','menu_vendas','digite_1','digite_2','boas_vindas','fora_horario','feriado','opcao_invalida','sem_opcao','transferencia']
        with zipfile.ZipFile(out,'w') as z:
            for key in keys:z.writestr('catalogo/'+key+'_feminino.wav',wav(b'\0\0'*8000))
        config={'voice':'feminino','mode':'menu','options':[{'digit':'2'},{'digit':'1'}],
                'phrases':{'1':'menu_atendente','2':'menu_vendas'},'schedule_enabled':True,'welcome_id':None}
        def store(org_id,raw,group):
            digest=hashlib.sha256(raw).hexdigest()
            return 'union/'+uuid.UUID(org_id).hex+'/'+uuid.uuid5(uuid.UUID(org_id),digest).hex+'-'+digest
        with patch.object(standard,'verified_pack',return_value=out.getvalue()),patch.object(standard,'store',side_effect=store):
            roles,assets=standard.native_flow_assets(org,config,0)
            self.assertEqual(set(roles),{'welcome','menu','closed','holiday','invalid','no_input','transfer'})
            self.assertTrue(all(a['organization_id']==org for a in assets))
            self.assertGreater(next(a['duration_seconds'] for a in assets if a['id']==roles['menu']),5)
            with self.assertRaises(ValueError):standard.native_flow_assets(org,{**config,'phrases':{'1':'../../x','2':'menu_vendas'}},0)

if __name__=='__main__':unittest.main()
