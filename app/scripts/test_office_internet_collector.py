import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location('collector', Path(__file__).with_name('office-internet-collector.py'))
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


class CollectorTests(unittest.TestCase):
    def test_remote_api_cannot_be_downgraded_or_carry_credentials(self):
        for url in ['http://kpconnext.com/api/v1', 'https://user:password@kpconnext.com/api/v1', 'https://kpconnext.com/api/v1?token=secret']:
            with self.assertRaises(ValueError):
                collector.validate_api_url(url)
        self.assertEqual(collector.validate_api_url('https://kpconnext.com/api/v1/'), 'https://kpconnext.com/api/v1')

    def test_sequence_is_saved_before_network_failure_and_does_not_replay(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'sequence.json'
            self.assertEqual(collector.next_sequence(path, 7), 7)
            self.assertEqual(json.loads(path.read_text())['sequence'], 7)
            self.assertEqual(collector.next_sequence(path, 7), 8)

    def test_local_measurement_snapshot_excludes_secrets_and_bounds_history(self):
        import datetime
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'live-v1.json'
            rows = []
            start = datetime.datetime(2026, 11, 10, tzinfo=datetime.timezone.utc)
            for i in range(90):
                collector.save_reading(path, rows, '192.168.1.253', {'reachable': False, 'latencyMs': None, 'downloadMbps': None}, start + datetime.timedelta(seconds=i*5))
            value = json.loads(path.read_text())
            self.assertEqual(set(value), {'ip','hostname','samples'})
            self.assertEqual(len(value['samples']), 85)
            self.assertFalse(value['samples'][-1]['reachable'])

    def test_wrong_measurement_machine_is_rejected(self):
        sock = MagicMock()
        sock.getsockname.return_value = ('192.168.1.81', 12345)
        with patch.object(collector.socket, 'socket', return_value=sock):
            with self.assertRaisesRegex(ValueError, 'designated'):
                collector.office_address('192.168.1.253')

    def test_both_failed_probes_produce_unknown_latency_not_zero(self):
        with patch.object(collector, 'get_bytes', side_effect=TimeoutError()):
            self.assertEqual(collector.connectivity(), {'reachable': False, 'latencyMs': None, 'downloadMbps': None})

    def test_partial_probe_success_remains_usable(self):
        def probe(url, *_):
            if url == collector.PROBES[0]:
                return b'', 34.8
            raise TimeoutError()
        with patch.object(collector, 'get_bytes', side_effect=probe):
            self.assertEqual(collector.connectivity(), {'reachable': True, 'latencyMs': 35, 'downloadMbps': None})

    def test_incomplete_speed_download_is_not_reported_as_a_measurement(self):
        with patch.object(collector, 'get_bytes', return_value=(b'partial', 10)):
            self.assertIsNone(collector.speed_estimate())

    def test_complete_speed_download_converts_bytes_and_time(self):
        with patch.object(collector, 'get_bytes', return_value=(b'x' * 1000000, 200)):
            self.assertEqual(collector.speed_estimate(), 40)

    def test_actual_409_detail_array_recovers_next_sequence_and_accepts_old_object(self):
        for details in [[{'field': 'nextSequence', 'message': '42'}], {'nextSequence': 42}]:
            body = json.dumps({'success': False, 'error': {'code': 'CONFLICT', 'details': details}}).encode()
            failure = collector.urllib.error.HTTPError('https://example.test', 409, 'Conflict', {}, io.BytesIO(body))
            transport = MagicMock()
            transport.open.side_effect = failure
            with patch.object(collector, 'opener', return_value=transport):
                with self.assertRaises(collector.ApiFailure) as raised:
                    collector.api_post('https://example.test/api/v1', '/network-monitor/collectors/samples', {})
            self.assertEqual(raised.exception.status, 409)
            self.assertEqual(raised.exception.next_sequence, 42)

    def test_invalid_recovery_sequence_never_replays_or_uses_boolean(self):
        for value in ['0', '-1', 'NaN', True, '9007199254740992']:
            body = json.dumps({'error': {'details': [{'field': 'nextSequence', 'message': value}]}}).encode()
            failure = collector.urllib.error.HTTPError('https://example.test', 409, 'Conflict', {}, io.BytesIO(body))
            transport = MagicMock()
            transport.open.side_effect = failure
            with patch.object(collector, 'opener', return_value=transport):
                with self.assertRaises(collector.ApiFailure) as raised:
                    collector.api_post('https://example.test/api/v1', '/network-monitor/collectors/samples', {})
            self.assertIsNone(raised.exception.next_sequence)


if __name__ == '__main__':
    unittest.main()
