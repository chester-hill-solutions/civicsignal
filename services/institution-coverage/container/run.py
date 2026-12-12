"""Private native coverage runner. The only work endpoint accepts a pinned occurrence."""
import datetime as dt
import hashlib
import io
import json
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from bulk_inputs import DIRECTORY_ORIGINS, prepare_bulk_inputs
from snapshot import DEFAULT_ROOTS, canonical, capture, restore

ROOT = Path('/app')
SCRATCH = Path('/coverage')
PREFIX = 'weekly/institution-coverage'
ARCHIVE = 'http://objects.coverage.internal/'
LIMIT = 16 * 1024 ** 2
EXPECTED_EXTRACTOR = 'pdftotext version 26.01.0'
RETRY_SOURCES = ('federal-procurement', 'federal-regulatory-plans', 'departmental-report-editions',
                 'proactive-travel', 'proactive-hospitality', 'proactive-contracts')

# The commands are the same producers used by the Mac runner. Tests of the
# local serving Worker are separate from the acquisition contract here.
PRODUCERS = (
    ('ati-summaries', (('federal-bulk.py', 'refresh', 'ati-summaries'),), 3600),
    ('grant-awards', (('federal-bulk.py', 'refresh', 'grant-awards'),), 7200),
    ('proactive-travel', (('federal-bulk.py', 'refresh', 'proactive-travel'),), 3600),
    ('proactive-hospitality', (('federal-bulk.py', 'refresh', 'proactive-hospitality'),), 3600),
    ('proactive-contracts', (('federal-bulk.py', 'refresh', 'proactive-contracts'),), 7200),
    ('briefing-notes', (('briefing-notes.py', '--download'),), 3600),
    ('federal-procurement', (('federal-procurement.py', 'refresh'), ('federal-procurement.py', 'verify')), 3600),
    ('federal-disclosures', (('federal-disclosures.py',),), 3600),
    ('eccc', (('eccc-intake.py', '--workers', '1'), ('eccc-passages.py',)), 3600),
    ('federal-report-directories', (('federal-report-directories.py', '--hosted-origins',
                                    f'data/corpus/federal-source-inventory/{DIRECTORY_ORIGINS}'),), 1800),
    ('departmental-report-editions', (('departmental-report-editions.py', 'refresh'),
                                     ('departmental-report-editions.py', 'replay', '@runId')), 3600),
    ('departmental-report-documents', (('departmental-report-documents.py', 'refresh'),
                                       ('departmental-report-documents.py', 'replay', '@runId')), 3600),
    # The coverage reducer replays all HTML batches for the current edition and requires a drained queue.
    ('departmental-report-html', (('departmental-report-documents.py', 'html-backfill', '--batch-size', '40'),), 3600),
    ('federal-regulatory-plans', (('federal-regulatory-plans.py', 'refresh'),
                                  ('federal-regulatory-plans.py', 'replay', '@runId')), 3600),
    ('federal-publications', (('federal-publications.py', 'refresh', '--download'),), 3600),
    ('federal-publication-checklists', (('federal-publication-checklists.py', 'refresh', '--download'),
                                       ('federal-publication-catalogue.py', 'build')), 3600),
    # A changed guidance inventory makes the IRCC step refetch ~6,000 editions at
    # three workers; the 3,600 s bound killed it at 3,606.99 s on 2026-12-05.
    ('federal-guidance', (('federal-guidance.py', '--refresh'), ('ircc-guidance-documents.py', 'refresh', '--incremental'),
                          ('ircc-guidance-documents.py', 'replay', '--report', '@reportSha256')), 7200),
    ('federal-policy-editions', (('federal-policy-editions.py', 'refresh'),
                                 ('federal-policy-editions.py', 'replay', '--portable-layout', '--report', '@reportSha256')), 3600),
    ('geds', (('geds-import.ts', '--download', '--min-new-snapshot-bytes', str(2 * 1024**3),
                '--db', 'dist/geds/geds.sqlite', '--archive', 'dist/geds/archive'),), 3600),
)

SERVING_CHECKS = {
    'eccc': ('departmental publications through the Worker', 'CIVICSIGNAL_ECCC_SQLITE',
             'data/corpus/eccc/serving.sqlite', 2),
    'geds': ('resolves one real unit from both published names and cites the imported contact', 'CIVICSIGNAL_GEDS_SQLITE',
             'dist/geds/geds.sqlite', 1),
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def object_read(key, limit=LIMIT):
    with urllib.request.urlopen(ARCHIVE + urllib.parse.quote(key, safe='/'), timeout=120) as response:
        length = response.headers.get('Content-Length')
        if length and int(length) > limit:
            raise ValueError('Cloudflare input exceeded the expected object limit.')
        body = response.read(limit + 1)
    if not body or len(body) > limit:
        raise ValueError('Cloudflare input is empty or exceeds the expected object limit.')
    return body


def verify_ref(ref, limit=LIMIT):
    raw = object_read(ref['key'], limit)
    if len(raw) != ref['bytes'] or sha(raw) != ref['sha256']:
        raise ValueError('Cloudflare input differs from its pinned digest or size.')
    return raw


def put_object(key, body):
    request = urllib.request.Request(ARCHIVE + urllib.parse.quote(key, safe='/'), method='PUT', data=body)
    with urllib.request.urlopen(request, timeout=120) as response:
        if response.status not in (200, 201, 204):
            raise ValueError('Cloudflare archive rejected an immutable write.')
    return {'key': key, 'sha256': sha(body), 'bytes': len(body)}


def hydrate_objects(inputs):
    """Make the existing report readers use the parent Workflow's exact pointers."""
    target = SCRATCH / 'objects'

    def save(key, body):
        path = target.joinpath(*key.split('/'))
        if not path.is_relative_to(target) or any(p in ('', '.', '..') for p in key.split('/')):
            raise ValueError('Invalid pinned object path.')
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists() and path.read_bytes() != body:
            raise ValueError('Pinned object repeated with different content.')
        path.write_bytes(body)

    for series, pointer in inputs.items():
        save(f'weekly/{series}/latest-complete.json', canonical(pointer))
        receipt_key = pointer['receiptKey']
        receipt_body = object_read(receipt_key, 256 * 1024)
        receipt = json.loads(receipt_body)
        save(receipt_key, receipt_body)
        for name in ('discovery', 'packetRef'):
            ref = receipt[name]
            save(ref['key'], verify_ref(ref))
        if series == 'official-titles':
            for name in ('source', 'records'):
                ref = receipt[name]
                save(ref['key'], verify_ref(ref))
        else:
            for member in receipt['resources']:
                resource_id = member['resource']['resourceId']
                pin = f"weekly/{series}/checkpoints/{pointer['scheduledTime']}/{resource_id}.json"
                save(pin, object_read(pin, 32 * 1024))
                ref = member['source']
                save(ref['key'], verify_ref(ref, 24 * 1024 ** 2))
    return target


def run_command(args, timeout, log, receipt_path=None):
    interpreter = ('bun',) if args[0].endswith('.ts') else (sys.executable, '-B')
    with log.open('ab') as console, (receipt_path or log).open('ab') as output:
        try:
            return subprocess.run([*interpreter, str(ROOT / 'scripts' / args[0]), *args[1:]],
                                  cwd=ROOT, stdout=output, stderr=console, timeout=timeout, check=False).returncode
        except subprocess.TimeoutExpired:
            return 124


def run_producer(commands, timeout, log):
    codes = []
    for index, command in enumerate(commands):
        if command[-1].startswith('@'):
            field = command[-1][1:]
            pattern = r'[A-Za-z0-9][A-Za-z0-9-]{0,79}' if field == 'runId' else r'[0-9a-f]{64}'
            try:
                value = json.loads(log.with_suffix(f'.{index - 1}.receipt').read_bytes())[field]
                if not re.fullmatch(pattern, value):
                    raise ValueError('Invalid acquisition identifier')
            except (OSError, KeyError, TypeError, ValueError):
                with log.open('a') as console:
                    console.write(f'Acquisition did not return a valid {field} to replay.\n')
                return [*codes, 1]
            command = (*command[:-1], value)
        capture_receipt = index + 1 < len(commands) and commands[index + 1][-1].startswith('@')
        receipt_path = log.with_suffix(f'.{index}.receipt') if capture_receipt else None
        code = run_command(command, timeout, log, receipt_path)
        codes.append(code)
        if receipt_path:
            with log.open('ab') as console:
                console.write(receipt_path.read_bytes())
        if code and (code != 2 or not capture_receipt):
            return codes
    return codes


def log_tail(path, size=3000):
    with path.open('rb') as log:
        log.seek(max(0, log.seek(0, io.SEEK_END) - size))
        return log.read().decode('utf-8', 'replace')


def verify_serving(name, log):
    pattern, variable, database, expected = SERVING_CHECKS[name]
    report = SCRATCH / f'{name}-serving.json'
    report.unlink(missing_ok=True)
    try:
        with log.open('ab') as output:
            completed = subprocess.run(
                ['bun', 'run', 'test', 'test/endpoints.test.ts', '-t', pattern, '--reporter=json', f'--outputFile={report}'],
                cwd=ROOT, env={**os.environ, variable: str(ROOT / database)},
                timeout=180, stdout=output, stderr=output)
        result = json.loads(report.read_bytes())
        if (completed.returncode != 0 or result['success'] is not True
                or result['numPassedTests'] != expected or result['numFailedTests'] != 0):
            # A suite that fails to load has a message but no assertion results; keep both.
            failures = [suite['message'] for suite in result['testResults'] if suite.get('message')]
            failures += [message for suite in result['testResults'] for test in suite['assertionResults']
                         if test['status'] == 'failed' for message in test['failureMessages']]
            raise ValueError(f'Expected {expected} authenticated Worker checks; passed {result["numPassedTests"]}, '
                             f'failed {result["numFailedTests"]}. ' + '\n'.join(failures)[:1800])
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as error:
        with log.open('a') as output:
            output.write(f'Authenticated serving checks failed: {error}\n')
        return 0
    return expected


def _atomic_bytes(path, raw):
    temporary = path.with_name(f'.{path.name}.{os.getpid()}.tmp')
    temporary.write_bytes(raw)
    os.replace(temporary, path)


def _html_receipt(root):
    """Verify the published HTML attempt receipt and return its pointer and report."""
    pointer_path = root / 'latest-html-attempt.json'
    if not pointer_path.is_file():
        raise ValueError('HTML acquisition has not published a receipt; the editions inventory cannot be bound')
    pointer = json.loads(pointer_path.read_bytes())
    if not isinstance(pointer.get('runId'), str) or not re.fullmatch(r'[a-f0-9]{32}', pointer['runId']):
        raise ValueError(f"HTML attempt pointer names an invalid run id: {pointer.get('runId')!r}")
    report_dir = root / 'html-generations'
    report_path = report_dir / (pointer['runId'] + '.json')
    if report_path.parent != report_dir or str(report_path.relative_to(root)) != pointer.get('reportPath'):
        raise ValueError(f"Unexpected HTML report generation path for receipt {pointer.get('runId')}")
    report_raw = report_path.read_bytes()
    if hashlib.sha256(report_raw).hexdigest() != pointer['reportSha256'] or len(report_raw) != pointer.get('reportBytes', len(report_raw)):
        raise ValueError(f"HTML report generation {pointer['runId']} differs from its published receipt")
    receipt = json.loads(report_raw)
    if receipt.get('runId') != pointer['runId']:
        raise ValueError(f"HTML report generation {pointer['runId']} names run {receipt.get('runId')}")
    return pointer, receipt


def pin_html_edition_inventory(root: Path = ROOT) -> dict:
    """Keep the editions pointer on the generation the HTML receipt acquired.

    departmental-report-editions mints a generation on every refresh, so an HTML
    acquisition that stops before its first batch leaves the editions inventory one
    generation ahead of the HTML receipt and the coverage reducer refuses the mixed
    pair. Before reducing, verify the receipt's pair from immutable archived evidence
    and restore the editions pointer to that exact generation.
    """
    documents = root / 'data/corpus/departmental-report-documents'
    editions = root / 'data/corpus/departmental-report-editions'
    html_pointer, receipt = _html_receipt(documents)
    source_run = receipt.get('sourceEditionRunId')
    source_sha = receipt.get('sourceCurrentReportSha256')
    if (not isinstance(source_run, str) or not re.fullmatch(r'[a-f0-9]{32}', source_run)
            or not isinstance(source_sha, str) or not re.fullmatch(r'[a-f0-9]{64}', source_sha)):
        raise ValueError(f"HTML receipt {html_pointer['runId']} does not name its edition generation and inventory sha256")
    editions_root = editions.resolve()
    pointer_path = editions / 'latest-attempt.json'
    current_pointer = json.loads(pointer_path.read_bytes())
    current_path = (editions / current_pointer['currentReportPath']).resolve()
    if editions_root not in current_path.parents or not current_path.is_file():
        raise ValueError('Current edition report path escapes or misses the publisher inventory')
    current_raw = current_path.read_bytes()
    current_sha = hashlib.sha256(current_raw).hexdigest()
    current_run = current_pointer.get('runId')
    if current_sha == source_sha and current_run == source_run:
        return {'pinned': False, 'editionRunId': source_run, 'inventorySha256': source_sha}
    pair = (f"HTML receipt {html_pointer['runId']} names edition run {source_run} with inventory sha256 {source_sha}; "
            f"current edition pointer names run {current_run} with inventory sha256 {current_sha}")
    archived_path = documents / 'inputs' / (source_sha + '.json')
    if not archived_path.is_file():
        raise ValueError(f"{pair}; the HTML generation archived no source inventory")
    archived_raw = archived_path.read_bytes()
    archived_sha = hashlib.sha256(archived_raw).hexdigest()
    if archived_sha != source_sha:
        raise ValueError(f"{pair}; the archived HTML source inventory is sha256 {archived_sha}")
    database = editions / 'editions.sqlite'
    row = None
    if database.is_file():
        db = sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)
        try:
            row = db.execute('SELECT status,report_path,report_sha256 FROM generations WHERE run_id=?',
                             (source_run,)).fetchone()
        finally:
            db.close()
    if not row:
        raise ValueError(f"{pair}; edition run {source_run} is absent from the publisher inventory")
    status, report_path, report_sha = row
    generation_path = (editions / report_path).resolve()
    if editions_root not in generation_path.parents or not generation_path.is_file():
        raise ValueError(f"{pair}; edition generation {source_run} report path is missing")
    generation_raw = generation_path.read_bytes()
    if hashlib.sha256(generation_raw).hexdigest() != report_sha:
        raise ValueError(f"{pair}; edition generation {source_run} differs from its recorded report digest")
    _atomic_bytes(current_path, archived_raw)
    pinned = {'runId': source_run, 'status': status, 'reportPath': report_path,
              'reportSha256': report_sha, 'reportBytes': len(generation_raw),
              'currentReportPath': current_pointer['currentReportPath'],
              'currentReportSha256': source_sha, 'currentReportBytes': len(archived_raw),
              'publishedAt': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
              'pinnedFromRunId': current_run, 'pinnedHtmlRunId': html_pointer['runId']}
    _atomic_bytes(pointer_path, canonical(pinned))
    return {'pinned': True, 'editionRunId': source_run, 'inventorySha256': source_sha,
            'previousEditionRunId': current_run, 'previousInventorySha256': current_sha,
            'htmlRunId': html_pointer['runId']}


def run_coverage(request):
    instance, mode = request['instanceId'], request['mode']
    retry_source = request.get('retrySource')
    Handler.progress('restore')
    SCRATCH.mkdir(exist_ok=True)
    manifest = json.loads(verify_ref(request['state'], 2 * 1024 ** 2))
    if not set(DEFAULT_ROOTS).issubset(manifest['roots']):
        raise ValueError('The workspace snapshot omits one or more input roots.')
    restore(ROOT, manifest, object_read)
    inputs = hydrate_objects(request['inputs'])
    consultations = SCRATCH / 'consultations.json'
    consultations.write_bytes(canonical(request['consultations']))
    attempts = []
    serving_replay = {}
    if request.get('checkServing'):
        for name, (_, _, _, expected) in SERVING_CHECKS.items():
            Handler.progress('verify-serving', name)
            log = SCRATCH / f'{name}-replay.log'
            passed = verify_serving(name, log)
            if passed != expected:
                raise ValueError(f'{name} serving replay failed.\n{log_tail(log)}')
            serving_replay[name] = passed
    if mode == 'refresh':
        Handler.progress('catalogues')
        catalogue = prepare_bulk_inputs(ROOT, object_read, request['discovery'])
        print(json.dumps({'instanceId': instance, 'catalogue': catalogue}), flush=True)
    producers = PRODUCERS if mode == 'refresh' else tuple(step for step in PRODUCERS if step[0] == retry_source)
    issuer_replay = (ROOT / 'data/corpus/departmental-report-editions/scoped-replays' / instance
                     if retry_source == 'departmental-report-editions' else None)
    for name, commands, timeout in producers:
        if issuer_replay is not None:
            # Keep the pinned inventory and its downstream HTML receipts together.
            commands = tuple((*command[:2], '--root', str(issuer_replay), *command[2:]) for command in commands)
        Handler.progress('acquire', name, len(attempts))
        print(json.dumps({'instanceId': instance, 'source': name, 'event': 'started'}), flush=True)
        started = time.monotonic()
        log = SCRATCH / f'{name}.log'
        codes = run_producer(commands, timeout, log)
        attempt = {'source': name, 'exitCodes': codes, 'ok': all(code == 0 for code in codes),
                   'elapsedSeconds': round(time.monotonic() - started, 3)}
        if attempt['ok'] and name in SERVING_CHECKS:
            Handler.progress('verify-serving', name, len(attempts))
            passed = verify_serving(name, log)
            attempt['servingTestsPassed'] = passed
            attempt['ok'] = passed == SERVING_CHECKS[name][3]
            attempt['elapsedSeconds'] = round(time.monotonic() - started, 3)
        if not attempt['ok']:
            attempt['diagnostic'] = log_tail(log)
        attempts.append(attempt)
        print(json.dumps({'instanceId': instance, **attempts[-1]}), flush=True)

    bound = pin_html_edition_inventory(ROOT)
    print(json.dumps({'instanceId': instance, 'event': 'html-edition-binding', **bound}), flush=True)

    report_path = SCRATCH / 'report.json'
    Handler.progress('reduce')
    code = run_command(('federal-institution-coverage.py', '--include-acquisitions', '--hosted-objects', str(inputs),
                        '--hosted-consultations', str(consultations), '--output', str(report_path)), 1800, SCRATCH / 'coverage.log')
    if code:
        raise ValueError(f'Coverage reducer exited with status {code} on {Handler.extractor}.\n{log_tail(SCRATCH / "coverage.log", 2950)}')
    report = report_path.read_bytes()
    payload = json.loads(report)
    if issuer_replay is not None:
        pointer = json.loads((issuer_replay / 'latest-attempt.json').read_bytes())
        if not re.fullmatch('[a-f0-9]{32}', pointer['runId']):
            raise ValueError('Issuer replay receipt contains an invalid generation ID.')
        generation = issuer_replay / 'generations' / f"{pointer['runId']}.json"
        if generation.relative_to(issuer_replay).as_posix() != pointer['reportPath']:
            raise ValueError('Issuer replay receipt does not identify its generation.')
        raw = generation.read_bytes()
        if sha(raw) != pointer['reportSha256'] or len(raw) != pointer['reportBytes']:
            raise ValueError('Issuer replay generation differs from its receipt.')
        result = json.loads(raw)
        payload['scopedIssuerReplay'] = {
            'path': generation.relative_to(ROOT).as_posix(), 'sha256': pointer['reportSha256'],
            'bytes': pointer['reportBytes'], 'runId': result['runId'], 'status': result['status'],
            'summary': result['summary'],
        }
        report = canonical(payload)
    report_ref = put_object(f'{PREFIX}/reports/{sha(report)}.json', report)
    state = request['state']
    if mode == 'refresh' or retry_source:
        Handler.progress('archive')
        packed = canonical(capture(ROOT, DEFAULT_ROOTS, put_object))
        state = put_object(f'{PREFIX}/manifests/{sha(packed)}.json', packed)
    return {'instanceId': instance, 'mode': mode, 'report': report_ref, 'state': state, 'attempts': attempts,
            **({'servingReplay': serving_replay} if serving_replay else {}),
            'sources': len(payload['sources']), 'registeredSeries': len(payload['registeredSeriesSummary']),
            'namesWithRecords': payload['namesWithRecords'], 'provisionalNames': payload['provisionalNames']}


class Handler(BaseHTTPRequestHandler):
    job = None
    lock = threading.Lock()
    extractor = ''

    @classmethod
    def progress(cls, phase, source=None, attempted=0):
        with cls.lock:
            cls.job = {**cls.job, 'phase': phase, 'source': source, 'attempted': attempted}

    def response(self, status, body):
        raw = canonical(body)
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == '/health':
            return self.response(200, {'ready': True, 'extractor': self.extractor})
        if self.path == '/status':
            with self.lock:
                job = type(self).job
            return self.response(200, job or {'status': 'empty'})
        return self.response(404, {'status': 'unknown-route'})

    @classmethod
    def background(cls, request):
        try:
            outcome = {'status': 'complete', 'result': run_coverage(request)}
        except Exception as error:
            outcome = {'status': 'failed', 'reason': str(error)[-3200:]}
            print(json.dumps({'instanceId': request['instanceId'], **outcome}), flush=True)
        with cls.lock:
            cls.job = {'instanceId': request['instanceId'], **outcome}

    def do_POST(self):
        if self.path != '/start':
            return self.response(404, {'status': 'unknown-route'})
        try:
            length = int(self.headers['Content-Length'])
            if not 0 < length <= 512 * 1024:
                raise ValueError('Invalid coverage request length.')
            body = json.loads(self.rfile.read(length))
            if not re.fullmatch(r'institution-coverage-[1-9][0-9]{0,15}', body['instanceId']) or body['mode'] not in ('replay', 'refresh'):
                raise ValueError('Invalid coverage request identity.')
            retry_source = body.get('retrySource')
            if retry_source is not None and (retry_source not in RETRY_SOURCES or body['mode'] != 'replay'):
                raise ValueError('Invalid coverage source retry.')
        except (KeyError, TypeError, ValueError):
            return self.response(400, {'status': 'invalid-request'})
        with self.lock:
            current = type(self).job
            if current:
                if current['instanceId'] != body['instanceId']:
                    return self.response(409, {'status': 'different-occurrence'})
                return self.response(202, current)
            type(self).job = {'instanceId': body['instanceId'], 'status': 'running'}
            threading.Thread(target=self.background, args=(body,), daemon=True).start()
        return self.response(202, {'instanceId': body['instanceId'], 'status': 'running'})


if __name__ == '__main__':
    extractor = subprocess.check_output(['pdftotext', '-v'], stderr=subprocess.STDOUT, text=True).splitlines()[0]
    if extractor != EXPECTED_EXTRACTOR:
        raise RuntimeError(f'Expected {EXPECTED_EXTRACTOR}; found {extractor}')
    Handler.extractor = extractor
    ThreadingHTTPServer(('0.0.0.0', 8080), Handler).serve_forever()
