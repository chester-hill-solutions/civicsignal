"""Summarize the FGP and GeoGratis slices of the archived Open Data catalogue.

DAT-08 archives every federal package it reconciles in recordsByPackageId. The two
geospatial collections are a filter over that map, so the receipt is derived where
the archive is written instead of re-acquired or re-downloaded by a second collector.

The counters mirror the 2026-11-29 replay exactly. Package totals drift with the live
catalogue, so they are reported together with their delta from that replay rather than
asserted against it.
"""
from collections import Counter

def require(ok, message):
    if not ok:
        raise ValueError(message)


COLLECTIONS = ('fgp', 'geogratis')
LANGUAGES = ('en', 'fr')
FIELDS = ('counts', 'titleLanguage', 'resourceLanguage', 'formats', 'publishers', 'licences', 'frequencies')
BASELINE = {'fgp': 2280, 'geogratis': 9799}
BASELINE_ARCHIVE = {'pipeline': 'DAT-08', 'observedAt': '2026-11-29T05:27:47.854963+00:00',
                    'sha256': '8812eda44882c127a805fb0bee84e6daede721a829c1099654a15354eddcacfb'}
NOT_COVERED = ('Map file and service originals', 'Exact edition scope for imagery and boundaries',
               'Cadence, licensed serving fields and D-08 disposition', 'Hosted citation and changes')


def counted(scope, record):
    scope['counts']['packages'] += 1
    scope['publishers'][record['publisher']] += 1
    scope['licences'][record.get('licenseId') or 'undeclared'] += 1
    scope['frequencies'][record.get('frequency') or 'undeclared'] += 1
    titles = record['title']
    languages = {language for language in LANGUAGES if (titles.get(language) or '').strip()}
    for language in languages:
        scope['titleLanguage'][language] += 1
    scope['titleLanguage']['paired' if len(languages) == 2 else 'missingEdition'] += 1
    for resource in record['resources']:
        scope['counts']['resources'] += 1
        scope['formats'][resource.get('format') or 'undeclared'] += 1
        declared = set(resource['languages']).intersection(LANGUAGES)
        for language in declared:
            scope['resourceLanguage'][language] += 1
        if set(LANGUAGES) <= declared:
            scope['resourceLanguage']['paired'] += 1
        if not declared:
            scope['resourceLanguage']['noEnglishOrFrenchDeclared'] += 1


def summarize(records):
    """Return the FGP and GeoGratis receipt for a recordsByPackageId mapping or pair list."""
    pairs = records.items() if isinstance(records, dict) else records
    scopes = {name: {field: Counter() for field in FIELDS} for name in COLLECTIONS}
    seen = set()
    for identity, record in pairs:
        require(isinstance(identity, str) and identity != '' and isinstance(record, dict),
                f'Invalid catalogue package record: {identity!r}')
        require(identity not in seen, f'Duplicate catalogue package identity: {identity}')
        seen.add(identity)
        collection = record.get('collection')
        if collection not in scopes:
            continue
        require(isinstance(record.get('publisher'), str) and isinstance(record.get('title'), dict)
                and isinstance(record.get('resources'), list),
                f'Catalogue package lacks its published metadata: {identity}')
        counted(scopes[collection], record)
    packages = {name: scopes[name]['counts']['packages'] for name in COLLECTIONS}
    require(all(packages.values()), 'The catalogue has no FGP or GeoGratis package')
    return {
        'packages': sum(packages.values()),
        'resources': sum(scopes[name]['counts']['resources'] for name in COLLECTIONS),
        'recordsPerCollection': packages,
        'collections': {name: {field: dict(counter) for field, counter in scope.items()}
                        for name, scope in scopes.items()},
        'sinceBaseline': {'archive': BASELINE_ARCHIVE, 'recorded': dict(BASELINE),
                          'delta': {name: packages[name] - BASELINE[name] for name in COLLECTIONS},
                          'matches': all(packages[name] == BASELINE[name] for name in COLLECTIONS)},
        'notCovered': list(NOT_COVERED),
    }
