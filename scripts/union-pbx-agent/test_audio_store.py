"""Deduplicacao fisica por SHA-256 e limpeza segura dos audios sem referencia."""
import os
from pathlib import Path
import tempfile
import unittest

import audio_store

A, B = 'a' * 32, 'b' * 32


class AudioStoreTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name)
        self.root, self.config = self.base / 'sounds', self.base / 'asterisk'
        for item in (self.root / A, self.root / B / 'moh-1234', self.config):
            item.mkdir(parents=True)
        self.one = self.root / A / 'aviso-a.wav'
        self.two = self.root / B / 'aviso-b.wav'
        self.music = self.root / B / 'moh-1234' / 'musica.wav'
        self.one.write_bytes(b'mesmo audio' * 100)
        self.two.write_bytes(b'mesmo audio' * 100)
        self.music.write_bytes(b'musica' * 100)
        self.state = self.base / 'sem-uso.json'

    def clean(self, now):
        return audio_store.clean(self.root, (str(self.config),), self.state, now=now)

    def test_identical_files_share_one_copy_and_keep_their_paths(self):
        report = audio_store.dedupe(self.root)
        self.assertEqual(os.stat(self.one).st_ino, os.stat(self.two).st_ino)
        self.assertEqual((self.one.read_bytes(), self.two.read_bytes()), (b'mesmo audio' * 100,) * 2)
        self.assertEqual((report['saved_bytes'], report['files']), (1100, 2))
        self.assertEqual(audio_store.dedupe(self.root), report, 'repetir nao muda nada')
        # Uma escrita nova de um caminho troca o arquivo, sem alterar o conteudo compartilhado.
        replacement = self.one.with_name('.novo')
        replacement.write_bytes(b'outro')
        os.replace(replacement, self.one)
        self.assertEqual(self.two.read_bytes(), b'mesmo audio' * 100)

    @unittest.skipIf(os.name == 'nt', 'permissoes POSIX')
    def test_different_permissions_are_not_merged(self):
        os.chmod(self.one, 0o640)
        os.chmod(self.two, 0o600)
        audio_store.dedupe(self.root)
        self.assertNotEqual(os.stat(self.one).st_ino, os.stat(self.two).st_ino)

    def test_removes_only_what_stayed_unreferenced_for_the_whole_period(self):
        audio_store.dedupe(self.root)
        (self.config / 'queues.conf').write_text('periodic-announce=union/' + A + '/aviso-a\ndirectory=/x/moh-1234\n')
        start = 1000000.0
        self.assertEqual(self.clean(start), 0)
        self.assertEqual(self.clean(start + audio_store.UNUSED_GRACE_SECONDS - 1), 0)
        self.assertTrue(self.two.exists())
        # Voltou a ser usado: o prazo recomeca.
        (self.config / 'extensions.conf').write_text('Playback(union/' + B + '/aviso-b)\n')
        self.assertEqual(self.clean(start + audio_store.UNUSED_GRACE_SECONDS), 0)
        (self.config / 'extensions.conf').write_text('; sem avisos\n')
        self.assertEqual(self.clean(start + audio_store.UNUSED_GRACE_SECONDS), 0)
        self.assertEqual(self.clean(start + 2 * audio_store.UNUSED_GRACE_SECONDS), 1)
        self.assertEqual((self.one.exists(), self.two.exists(), self.music.exists()), (True, False, True))
        self.assertEqual(len(list((self.root / audio_store.STORE).glob('*.wav'))), 2, 'conteudo sem link sai')

    def test_unreadable_or_missing_references_remove_nothing(self):
        with self.assertRaises(audio_store.UnreadableReference):
            self.clean(1000000.0)
        (self.config / 'grande.conf').write_bytes(b'x' * (audio_store.MAX_REFERENCE_BYTES + 1))
        with self.assertRaises(audio_store.UnreadableReference):
            self.clean(9000000000.0)
        self.assertTrue(self.one.exists() and self.two.exists() and self.music.exists())


if __name__ == '__main__':
    unittest.main()
