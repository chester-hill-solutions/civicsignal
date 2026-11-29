"""Verify replay commands are tied to the acquisition from the same occurrence."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services/institution-coverage/container'))
import run as runner  # noqa: E402


class InstitutionCoverageRunner(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        (self.root / 'scripts').mkdir()
        self.log = self.root / 'producer.log'
        self.commands = (('publisher.py', 'refresh'), ('publisher.py', 'replay', '@runId'))

    def fixture(self, receipt, replay_args=('fresh-run',)):
        (self.root / 'scripts/publisher.py').write_text(
            'import sys\n'
            'if sys.argv[1] == "refresh":\n'
            '    print("Publisher reported a partial result", file=sys.stderr)\n'
            f'    print({receipt!r})\n'
            '    sys.exit(2)\n'
            f'assert sys.argv[2:] == {list(replay_args)!r}\n'
            'print("Replayed fresh-run")\n'
        )

    def test_partial_acquisition_replays_its_own_run(self):
        self.fixture('{"runId":"fresh-run"}')
        with patch.object(runner, 'ROOT', self.root):
            self.assertEqual(runner.run_producer(self.commands, 10, self.log), [2, 0])
        self.assertIn('Publisher reported a partial result', self.log.read_text())
        self.assertIn('Replayed fresh-run', self.log.read_text())

    def test_invalid_receipt_cannot_replay_an_older_generation(self):
        self.fixture('{"runId":"../older-run"}')
        with patch.object(runner, 'ROOT', self.root):
            self.assertEqual(runner.run_producer(self.commands, 10, self.log), [2, 1])
        self.assertIn('did not return a valid runId to replay', self.log.read_text())
        self.assertNotIn('Replayed fresh-run', self.log.read_text())

    def test_partial_policy_archive_replays_the_exact_report_and_keeps_its_exit_status(self):
        digest = '6' * 64
        self.fixture(f'{{"reportSha256":"{digest}"}}', ('--report', digest))
        commands = (('publisher.py', 'refresh'), ('publisher.py', 'replay', '--report', '@reportSha256'))
        with patch.object(runner, 'ROOT', self.root):
            self.assertEqual(runner.run_producer(commands, 10, self.log), [2, 0])

    def test_issuer_retry_keeps_the_pinned_inventory_for_the_coverage_reducer(self):
        instance = 'institution-coverage-1795935835924'
        standing = self.root / 'data/corpus/departmental-report-editions'
        scoped = standing / 'scoped-replays' / instance
        standing.mkdir(parents=True)
        current = standing / 'current.json'
        current.write_text('pinned inventory')
        run_id = 'a' * 32
        raw = runner.canonical({'runId': run_id, 'status': 'partial', 'summary': {'issuerLandingPagesFetched': 396}})
        generation = scoped / 'generations' / f'{run_id}.json'
        published = {}

        def acquire(commands, timeout, log):
            self.assertEqual([command[2:4] for command in commands], [('--root', str(scoped))] * 2)
            self.assertEqual(commands[-1][-1], '@runId')
            generation.parent.mkdir(parents=True)
            generation.write_bytes(raw)
            (scoped / 'latest-attempt.json').write_bytes(runner.canonical({
                'runId': run_id, 'reportPath': generation.relative_to(scoped).as_posix(),
                'reportSha256': runner.sha(raw), 'reportBytes': len(raw)}))
            log.write_text('partial acquisition replayed successfully')
            return [2, 0]

        def reduce(command, *_):
            self.assertEqual(current.read_text(), 'pinned inventory')
            Path(command[-1]).write_bytes(runner.canonical({
                'sources': [{}], 'registeredSeriesSummary': [{}], 'namesWithRecords': 1, 'provisionalNames': 1}))
            return 0

        def store(key, data):
            published[key] = data
            return {'key': key}

        request = {'instanceId': instance, 'mode': 'replay', 'retrySource': 'departmental-report-editions',
                   'state': {}, 'inputs': {}, 'consultations': {}}
        with patch.multiple(runner, ROOT=self.root, SCRATCH=self.root / 'scratch', restore=lambda *_: None,
                            verify_ref=lambda *_: runner.canonical({'roots': runner.DEFAULT_ROOTS}),
                            hydrate_objects=lambda _: self.root / 'inputs.json', run_producer=acquire,
                            run_command=reduce, capture=lambda *_: {}, put_object=store), \
                patch.object(runner.Handler, 'progress'):
            result = runner.run_coverage(request)
        archived = runner.json.loads(published[result['report']['key']])['scopedIssuerReplay']
        self.assertEqual(archived['path'], generation.relative_to(self.root).as_posix())
        self.assertEqual(archived['sha256'], runner.sha(raw))
        self.assertEqual(result['attempts'][0]['exitCodes'], [2, 0])
