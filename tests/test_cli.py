"""Exercise evidence preservation and pinned remote reads at the CLI boundary."""
import copy
import csv
import hashlib
import io
import json
import tempfile
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from cccc.cli import app, load, parse_yaml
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

    def test_query_keeps_mode_constraints_together_and_preserves_unknowns(self):
        runner = CliRunner()
        query = "[?id=='ezcap-401'].specs.capture_modes[] | [?fps >= `60` && format=='P010']"
        result = runner.invoke(app, ['list', '--source', str(ROOT / 'data'), '--query', query])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertEqual(json.loads(result.output), [])
        result = runner.invoke(app, ['list', '--source', str(ROOT / 'data'), '--query',
                                    "[?id=='ezcap-401'].specs.capture_modes[] | [?format=='P010']"])
        self.assertIsNone(json.loads(result.output)[0]['codec'])

    def test_packaged_skills_can_be_listed_and_read_without_a_catalogue_source(self):
        runner = CliRunner()
        result = runner.invoke(app, ['skills', 'list'])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertEqual(json.loads(result.output), ['cccc-contribute', 'cccc-query'])
        result = runner.invoke(app, ['skills', 'show', 'cccc-query'])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertEqual(result.output, (ROOT / 'skills/cccc-query/SKILL.md').read_text())
        for name in ('missing', '../schema.json', '/etc/passwd'):
            with self.subTest(name=name):
                self.assertNotEqual(runner.invoke(app, ['skills', 'show', name]).exit_code, 0)

    def test_bad_queries_missing_ids_and_invalid_formats_have_nonzero_exit_codes(self):
        runner = CliRunner()
        for arguments in (['list', '--query', '[?'], ['show', 'missing'],
                          ['compare', 'ezcap-401', 'missing'], ['export', '--format', 'sqlite'],
                          ['list', '--query', 'length(@)', '--table']):
            with self.subTest(arguments=arguments):
                result = runner.invoke(app, [*arguments, '--source', str(ROOT / 'data')])
                self.assertNotEqual(result.exit_code, 0)
                self.assertTrue(result.output.strip())

    def test_csv_export_preserves_nested_evidence_and_guards_spreadsheet_formulas(self):
        data = copy.deepcopy(self.data)
        data['devices'][0]['model'] = '=malicious-formula()'
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'catalogue.json'
            path.write_text(json.dumps(data))
            result = CliRunner().invoke(app, ['export', '--source', str(path), '--format', 'csv'])
            self.assertEqual(result.exit_code, 0, result.output)
            rows = list(csv.DictReader(io.StringIO(result.output)))
            self.assertEqual(rows[0]['model'], "'=malicious-formula()")
            self.assertEqual([json.loads(row['details_json']) for row in rows], data['devices'])

    def test_yaml_rejects_duplicate_keys_aliases_custom_tags_and_multiple_documents(self):
        for text in ('id: first\nid: second\n', 'id: &value first\nmodel: *value\n',
                     'id: !include other.yaml\n', 'id: first\n---\nid: second\n'):
            with self.subTest(text=text):
                with self.assertRaises(Exception):
                    parse_yaml(text)

    def test_invalid_prices_dates_duplicate_ids_and_unsafe_numbers_are_rejected(self):
        mutations = (
            ('currency', lambda data: data['devices'][0]['offers'][0].update(currency=None)),
            ('range', lambda data: data['devices'][0]['offers'][0].update(amount=100, amount_max=50)),
            ('date', lambda data: data['devices'][0]['offers'][0].update(checked_at='2026-02-30')),
            ('duplicate', lambda data: data['devices'].append(copy.deepcopy(data['devices'][0]))),
            ('unsafe integer', lambda data: data['devices'][0].update(research_number=9007199254740992)),
            ('infinite', lambda data: data['devices'][0].update(research_number=float('inf'))),
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'bad.json'
            for label, mutate in mutations:
                with self.subTest(label=label):
                    data = copy.deepcopy(self.data)
                    # The first record is not required to contain an offer.
                    data['devices'][0] = copy.deepcopy(next(item for item in data['devices'] if item['id'] == 'ezcap-401'))
                    data['devices'] = [data['devices'][0]]
                    mutate(data)
                    path.write_text(json.dumps(data))
                    with self.assertRaises(Exception):
                        load(str(path))

    def test_http_site_manifest_and_snapshot_verify_exact_bytes(self):
        raw = (json.dumps(self.data, ensure_ascii=False) + '\n').encode()
        digest = hashlib.sha256(raw).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'api/v1/snapshots').mkdir(parents=True)
            snapshot = root / f'api/v1/snapshots/{digest}.json'
            snapshot.write_bytes(raw)
            manifest = root / 'api/v1/manifest.json'
            manifest.write_text(json.dumps({'schema_version': 1, 'dataset_sha256': digest, 'source_revision': 'abc123',
                                           'source_dirty': False,
                                           'dataset_url': f'/api/v1/snapshots/{digest}.json'}))
            server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=directory))
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            url = f'http://127.0.0.1:{server.server_port}'
            try:
                self.assertEqual(load(url), self.data)
                self.assertEqual(load(url + '/api/v1/manifest.json'), self.data)
                self.assertEqual(load(url + f'/api/v1/snapshots/{digest}.json'), self.data)
                provenance = {}
                self.assertEqual(load(url, provenance), self.data)
                self.assertEqual(provenance['source_revision'], 'abc123')
                self.assertEqual(provenance['dataset_sha256'], digest)
                self.assertFalse(provenance['source_dirty'])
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
