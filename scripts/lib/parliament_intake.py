"""Persist the publisher bytes and checked inventories for a parliamentary intake."""
import fcntl
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import tempfile


def atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def save_atomic(path, payload):
    atomic_write(path, (json.dumps(payload, ensure_ascii=False, indent=2) + '\n').encode())


def archive_inventory(output, session, collect, fetch, *, retain_complete=False):
    output = Path(output)
    root = output.parent / 'sources'
    sources = []

    def archive_fetch(url):
        body = fetch(url)
        digest = sha256(body).hexdigest()
        target = root / 'objects' / digest[:2] / digest
        if not target.exists() or sha256(target.read_bytes()).hexdigest() != digest:
            atomic_write(target, body)
        sources.append({'url': url, 'sha256': digest, 'bytes': len(body)})
        return body

    output.parent.mkdir(parents=True, exist_ok=True)
    with output.with_suffix(output.suffix + '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return _publish(output, root, collect(session, archive_fetch), sources, retain_complete=retain_complete)


def _publish(output, root, packet, sources, *, retain_complete):
    packet['sources'] = sources
    contents = (json.dumps(packet, ensure_ascii=False, indent=2) + '\n').encode()
    # Retain each reconciled inventory and its source hashes across later refreshes.
    snapshot = root / 'inventories' / packet['collection'] / (sha256(contents).hexdigest() + '.json')
    atomic_write(snapshot, contents)
    if (retain_complete and not packet['coverage']['complete'] and output.is_file()
            and json.loads(output.read_bytes())['coverage']['complete']):
        raise ValueError(f'Incomplete inventory retained at {snapshot}. The complete publication remains at {output}.')
    atomic_write(output, contents)
    return packet


def replay_inventory(output, collection, collect, byte_limit, *, ordered=True):
    """Reconstruct a strict collector inventory from its retained source objects.

    Sources are matched in request order by default. Pass ordered=False only when
    the request order is derived from publisher pages rather than being evidence:
    every source URL must still appear exactly as often as it was archived.
    """
    output = Path(output)
    raw = output.read_bytes()
    checksum = sha256(raw).hexdigest()
    root = output.parent / 'sources'
    if (root / 'inventories' / collection / (checksum + '.json')).read_bytes() != raw:
        raise ValueError('Manifest differs from archived inventory')
    packet = json.loads(raw)
    sources = packet.pop('sources')
    remaining = list(sources)
    position = 0
    by_url = {}
    if not ordered:
        for ref in remaining:
            by_url.setdefault(ref['url'], []).append(ref)

    def replay(url):
        nonlocal position
        if ordered:
            ref = remaining[position] if position < len(remaining) else None
            if not ref or ref['url'] != url:
                raise ValueError(f'Missing or out-of-order source receipt: {url}')
        else:
            refs = by_url.get(url)
            ref = refs.pop(0) if refs else None
            if ref is None:
                raise ValueError(f'Missing source receipt: {url}')
        position += 1
        digest = ref['sha256']
        size = ref['bytes']
        if not re.fullmatch(r'[0-9a-f]{64}', digest) or not 0 < size <= byte_limit(url):
            raise ValueError(f'Invalid source receipt: {url}')
        path = root / 'objects' / digest[:2] / digest
        if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
            raise ValueError(f'Missing or invalid archived source object: {url}')
        body = path.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError(f'Source hash mismatch: {url}')
        return body

    expected = collect(None, replay)
    expected['observedAt'] = packet['observedAt']
    if expected != packet or position != len(remaining):
        raise ValueError('Manifest differs from replayed publisher evidence')
    result = {'collection': collection, 'manifestSha256': checksum}
    if 'coverage' in packet:
        result['coverage'] = packet['coverage']
    return {**result, 'sourcesVerified': len(sources)}
