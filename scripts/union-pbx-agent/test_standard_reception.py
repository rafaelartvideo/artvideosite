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

if __name__=='__main__':unittest.main()
