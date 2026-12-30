import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import recording_agi


class RecordingAgiTests(unittest.TestCase):
    def test_protocol_is_bounded_and_does_not_echo_environment(self):
        env = recording_agi.read_environment(io.StringIO('agi_channel: PJSIP/uw-test-00000001\nagi_uniqueid: 1794400000.1\n\n'))
        self.assertEqual(env['agi_uniqueid'], '1794400000.1')
        with self.assertRaises(recording_agi.CaptureError):
            recording_agi.read_environment(io.StringIO('x' * 5000 + '\n'))
        with self.assertRaises(recording_agi.CaptureError):
            recording_agi.read_environment(io.StringIO('agi_channel: one\nagi_channel: two\n\n'))

    def test_stop_command_can_only_stop_one_monitor_on_one_safe_channel(self):
        channel = 'PJSIP/uw-' + 'a' * 32 + '-00000001'
        self.assertEqual(recording_agi.stop_command(channel, '0x1234abcd'),
                         ['/usr/sbin/asterisk', '-rx', 'mixmonitor stop ' + channel + ' 0x1234abcd'])
        for bad in ('all', channel + '\ncore stop now', channel + ' other', 'PJSIP/../../other'):
            with self.assertRaises(recording_agi.CaptureError):
                recording_agi.stop_command(bad, '0x1234abcd')
        with self.assertRaises(recording_agi.CaptureError):
            recording_agi.stop_command(channel, '')

    def test_agi_reply_does_not_accept_unbounded_or_multiline_value(self):
        self.assertEqual(recording_agi.parse_reply('200 result=1 (0x1234abcd)\n'), (1, '0x1234abcd'))
        self.assertEqual(recording_agi.parse_reply('200 result=0\n'), (0, ''))
        for line in ('200 result=1 (secret)\ncore stop now', '510 Invalid', '200 result=1 (' + 'x' * 5000 + ')'):
            with self.assertRaises(recording_agi.CaptureError):
                recording_agi.parse_reply(line)

    def test_timer_stops_only_recording_without_hanging_up_call(self):
        channel = 'PJSIP/uw-' + 'a' * 32 + '-00000001'
        with patch.object(recording_agi.time, 'sleep') as sleep, patch.object(recording_agi.subprocess, 'run') as run, patch('sys.stdout',new_callable=io.StringIO):
            self.assertEqual(recording_agi.main(['--stop-after','300',channel,'0x1234abcd']),0)
        sleep.assert_called_once_with(300)
        self.assertEqual(run.call_args.args[0],recording_agi.stop_command(channel,'0x1234abcd'))
        self.assertNotIn('hangup',' '.join(run.call_args.args[0]).lower())

    def test_shared_hook_selects_direction_before_policy_admission(self):
        for flag, supplied, expected in (
            ('1', 'internal', 'inbound'), ('', 'internal', 'internal'),
            ('0', 'internal', 'internal'), ('1', 'outbound', 'outbound'),
            ('1', 'inbound', 'inbound'),
        ):
            agi = Mock()
            agi.variable.return_value = flag
            with self.subTest(flag=flag, scope=supplied), patch.object(recording_agi, 'manifest', side_effect=recording_agi.CaptureError('stop')) as manifest:
                with self.assertRaises(recording_agi.CaptureError):
                    recording_agi.capture('start', 'org', 'revision', supplied, {}, agi)
                manifest.assert_called_once_with('org', 'revision', expected, require_lease=True)

    def test_shared_notice_uses_same_policy_direction(self):
        agi = Mock()
        agi.variable.return_value = '1'
        with patch.object(recording_agi, 'manifest', side_effect=recording_agi.CaptureError('stop')) as manifest:
            with self.assertRaises(recording_agi.CaptureError):
                recording_agi.capture('notice', 'org', 'revision', 'internal', {}, agi)
            manifest.assert_called_once_with('org', 'revision', 'inbound', require_lease=False)

    def test_disk_reserve_uses_the_platform_value_only_when_trustworthy(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = Path(folder).resolve() / 'union-host.json'
            with patch.object(recording_agi, 'HOST_SETTINGS', settings):
                self.assertEqual(recording_agi.min_free_bytes(), recording_agi.MIN_FREE_DEFAULT, 'sem arquivo')
                settings.write_text('{"recording_min_free_bytes": 10737418240}')
                real = settings.stat()
                for uid, mode, expected in ((0, 0o100644, 10737418240), (1000, 0o100644, recording_agi.MIN_FREE_DEFAULT),
                                            (0, 0o100666, recording_agi.MIN_FREE_DEFAULT)):
                    info = Mock(st_uid=uid, st_mode=mode, st_size=real.st_size)
                    with patch.object(recording_agi, 'safe_path'), patch.object(Path, 'stat', return_value=info):
                        self.assertEqual(recording_agi.min_free_bytes(), expected, (uid, oct(mode)))
                with patch.object(recording_agi, 'safe_path'), patch.object(Path, 'stat', return_value=Mock(st_uid=0, st_mode=0o100644, st_size=40)):
                    settings.write_text('{"recording_min_free_bytes": 0}')
                    self.assertEqual(recording_agi.min_free_bytes(), recording_agi.MIN_FREE_DEFAULT, 'fora da faixa')


class DiskReserveCaptureTests(unittest.TestCase):
    def test_low_disk_blocks_only_the_recording_and_the_call_continues(self):
        with patch.object(recording_agi, 'capture', side_effect=recording_agi.CaptureError('Recording disk reserve')), \
                patch.object(recording_agi, 'read_environment', return_value={}), patch.object(recording_agi, 'Agi') as agi:
            self.assertEqual(recording_agi.main(['start', 'org', 'revision', 'inbound']), 0)
        agi.return_value.request.assert_called_once_with('SET VARIABLE UW_REC_STATE unavailable')


if __name__ == '__main__':
    unittest.main()
