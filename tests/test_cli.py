"""Exercise evidence preservation and pinned remote reads at the CLI boundary."""
import copy
import hashlib
import json
import tempfile
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from cccc.cli import app, load
from typer.testing import CliRunner

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class CatalogueTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = load(str(ROOT / 'data'))

    def test_json_output_and_comparison_preserve_records(self):
        runner = CliRunner()
        expected = next(d for d in self.data['devices'] if d['id'] == 'ezcap-401')
        result = runner.invoke(app, ['show', 'ezcap-401', '--source', str(ROOT / 'data')])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertEqual(json.loads(result.output), expected)
        result = runner.invoke(app, ['compare', 'ezcap-401', 'ezcap-406', '--source', str(ROOT / 'data')])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertEqual([d['id'] for d in json.loads(result.output)], ['ezcap-401', 'ezcap-406'])

    def test_invalid_evidence_rejected_without_silent_repairs(self):
        data = copy.deepcopy(self.data)
        data['devices'][0]['specs']['capture_modes'] = [{'width': 3840, 'height': 2160, 'fps': None,
                                                       'format': 'NV12', 'source_url': 'https://example.com/unlinked'}]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'bad.json'
            path.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, 'absent from device sources'):
                load(str(path))
            data['devices'][0]['specs']['capture_modes'][0]['source_url'] = data['devices'][0]['sources'][0]['url']
            path.write_text(json.dumps(data))
            self.assertIsNone(load(str(path))['devices'][0]['specs']['capture_modes'][0]['fps'])

    def test_missing_device_directory_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, 'devices directory is missing'):
                load(directory)

    def test_http_site_manifest_and_snapshot_verify_exact_bytes(self):
        raw = (json.dumps(self.data, ensure_ascii=False) + '\n').encode()
        digest = hashlib.sha256(raw).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'api/v1/snapshots').mkdir(parents=True)
            snapshot = root / f'api/v1/snapshots/{digest}.json'
            snapshot.write_bytes(raw)
            manifest = root / 'api/v1/manifest.json'
            manifest.write_text(json.dumps({'schema_version': 1, 'dataset_sha256': digest,
                                           'dataset_url': f'/api/v1/snapshots/{digest}.json'}))
            server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=directory))
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            url = f'http://127.0.0.1:{server.server_port}'
            try:
                self.assertEqual(load(url), self.data)
                self.assertEqual(load(url + '/api/v1/manifest.json'), self.data)
                self.assertEqual(load(url + f'/api/v1/snapshots/{digest}.json'), self.data)
                snapshot.write_bytes(raw + b' ')
                for source in (url, url + f'/api/v1/snapshots/{digest}.json'):
                    with self.assertRaisesRegex(ValueError, 'SHA-256'):
                        load(source)
                manifest.write_text(json.dumps({'schema_version': 1, 'dataset_sha256': digest,
                                               'dataset_url': 'https://example.com/data.json'}))
                with self.assertRaisesRegex(ValueError, 'origin'):
                    load(url)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == '__main__':
    unittest.main()
