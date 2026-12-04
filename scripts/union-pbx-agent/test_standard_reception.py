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

    def test_new_timeout_uses_only_dedicated_recording_and_transfer(self):
        out=io.BytesIO()
        with zipfile.ZipFile(out,'w') as z:
            for name in ('boas_vindas','aguarde_atendimento','tempo_espera_excedido','transferencia'):
                z.writestr('catalogo/'+name+'_feminino.wav',wav(b'\0\0'*8000))
        with patch.object(standard,'verified_pack',return_value=out.getvalue()),patch.object(standard,'store',side_effect=['wait','timeout','transfer','welcome']):
            self.assertEqual(standard.standard_assets(str(uuid.uuid4()),'feminino',0,timeout_policy=True),{'wait':'wait','periodic':'wait','timeout':'timeout','transfer':'transfer','welcome':'welcome'})

if __name__=='__main__':unittest.main()
