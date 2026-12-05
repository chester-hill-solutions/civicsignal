#!/usr/bin/env python3
"""Import the verified Gazette SQLite archive into a preview D1 database.

The stage service keeps gazette-preview.sqlite inside the weekly R2
snapshot under weekly/gazette (see services/weekly-archive/runtime.py).
This script loads that archive into a dedicated preview D1 using the
schema migrations already in preview/gazette/migrations and
preview/source-feed/migrations, in small idempotent batches.

Usage:
  python3 scripts/import-gazette-preview-d1.py --sqlite <file> --database-id <uuid>

Checkpoint/rollback: every batch uses INSERT OR IGNORE, so re-running
resumes safely. Rollback for the preview database is --rollback, which
deletes all imported rows (the R2 archive remains the source of truth),
or deleting the preview D1 and its binding from the preview Worker.
Only table names, batch counts, and totals are printed.
"""
import argparse
import json
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SCHEMA_DIRS = [REPO / 'preview/gazette/migrations', REPO / 'preview/source-feed/migrations']
TABLES = [
    'gazette_editions', 'gazette_notices', 'gazette_instruments',
    'gazette_extra_editions', 'gazette_extra_records',
    'gazette_supplement_records', 'gazette_corrections',
    'source_feed_identity', 'source_feed_editions', 'source_feed_events',
]
MAX_BATCH_BYTES = 40_000


def literal(value):
    if value is None:
        return 'NULL'
    if isinstance(value, (int, float)):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


def cf_query(database_id, account_id, sql):
    env = {**os.environ, 'CLOUDFLARE_ACCOUNT_ID': account_id}
    result = subprocess.run(['cf', 'd1', 'query', database_id, '--sql', sql],
                            capture_output=True, text=True, env=env, timeout=600)
    if result.returncode != 0:
        raise RuntimeError('cf d1 query failed: ' + (result.stderr or result.stdout)[-1200:])


def apply_schema(database_id, account_id):
    statements = []
    for directory in SCHEMA_DIRS:
        for file in sorted(directory.glob('*.sql')):
            for line in file.read_text('utf8').splitlines():
                if not line.strip().upper().startswith('PRAGMA'):
                    statements.append(line)
    cf_query(database_id, account_id, '\n'.join(statements))


def import_table(db, database_id, account_id, table):
    columns = [row[1] for row in db.execute(f'PRAGMA table_info({table})')]
    rows = db.execute(f"SELECT {','.join(columns)} FROM {table}").fetchall()
    prefix = f"INSERT OR IGNORE INTO {table} ({','.join(columns)}) VALUES "
    batch, size, batches = [], len(prefix), 0
    def flush():
        nonlocal batch, size, batches
        if not batch:
            return
        cf_query(database_id, account_id, prefix + ','.join(batch) + ';')
        batches += 1
        batch, size = [], len(prefix)
    for row in rows:
        statement = '(' + ','.join(literal(value) for value in row) + ')'
        if batch and size + len(statement) + 1 > MAX_BATCH_BYTES:
            flush()
        batch.append(statement)
        size += len(statement) + 1
    flush()
    return len(rows), batches


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sqlite', type=Path, required=True)
    parser.add_argument('--database-id', required=True)
    parser.add_argument('--account-id', default='ad5ec479b9a421faa2ed06c3d1c2b23a')
    parser.add_argument('--rollback', action='store_true')
    args = parser.parse_args()
    if args.rollback:
        deletes = ';'.join(f'DELETE FROM {table}' for table in reversed(TABLES))
        cf_query(args.database_id, args.account_id, deletes + ';')
        print(json.dumps({'rollback': True, 'tables': TABLES}))
        return
    source = sqlite3.connect(args.sqlite.resolve().as_uri() + '?mode=ro', uri=True)
    if source.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
        raise SystemExit('Source SQLite failed quick_check')
    apply_schema(args.database_id, args.account_id)
    summary = {}
    for table in TABLES:
        count, batches = import_table(source, args.database_id, args.account_id, table)
        summary[table] = {'rows': count, 'batches': batches}
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    sys.exit(main())
