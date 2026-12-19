import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedCoverage, FeedObservation, FeedRecord, FeedSource } from '../src/web/policy-file-feed';
import {
  activeWorkspaceFeedFilterCount,
  compareWorkspaceFeedRows,
  defaultWorkspaceFeedFilters,
  filterWorkspaceFeedRows,
  readWorkspaceFeedFilters,
  workspaceFeedConnectedSources,
  workspaceFeedDismissalTerm,
  workspaceFeedFilterParamKeys,
  workspaceFeedFilterParams,
  workspaceFeedFilterSearchParams,
  workspaceFeedFilterUpdates,
  workspaceFeedRowDate,
  workspaceFeedRowUpdatedDate,
  workspaceFeedRowUpdatedSortKey,
  workspaceFeedSourceCell,
  workspaceFeedSourceStates,
  type WorkspaceFeedFile,
  type WorkspaceFeedFilters,
  type WorkspaceFeedRow,
} from '../src/web/workspace-feed';

vi.mock('../src/web/workspace-access.server', () => ({
  createWorkspaceAccess: vi.fn(),
}));
vi.mock('../src/web/policy-files.server', () => ({
  createPolicyFiles: vi.fn(),
}));
vi.mock('../src/web/policy-criteria.server', () => ({
  createPolicyFileCriteria: vi.fn(),
}));
vi.mock('../src/web/policy-file-feed.server', () => ({
  readPolicyFileFeed: vi.fn(),
}));
vi.mock('../src/web/policy-setup.server', () => ({
  createPolicySetups: vi.fn(),
}));

import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createPolicyFileCriteria } from '../src/web/policy-criteria.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import { readWorkspaceFeed, WORKSPACE_FEED_PER_FILE_ROW_LIMIT } from '../src/web/workspace-feed.server';

const actor = { workspaceId: 'ws-1', userId: 'user-1' };
const requireWorkspace = vi.mocked(createWorkspaceAccess);
const createFiles = vi.mocked(createPolicyFiles);
const createCriteria = vi.mocked(createPolicyFileCriteria);
const readFeed = vi.mocked(readPolicyFileFeed);
const createSetups = vi.mocked(createPolicySetups);
const noDirectDatabase = { prepare: () => { throw new Error('The workspace feed must not run raw SQL.'); } } as unknown as D1Database;

function record(overrides: Partial<FeedRecord> & { source?: FeedSource } = {}): FeedRecord {
  return {
    recordKey: 'note:1',
    source: 'note',
    kind: 'Note',
    title: 'Shared note',
    meta: { type: 'Shared note', date: '2026-12-10T12:00:00.000Z', saved: true },
    matchReasons: ['saved'],
    hiddenExclusionCount: 0,
    flags: [],
    saved: true,
    tracked: false,
    reader: { path: '?reader=note%3A1', contentState: 'full' },
    ...overrides,
  };
}

const observation: FeedObservation = {
  outcome: 'unknown', attemptedAt: null, lastSuccessAt: null, coverageThrough: null,
  latestDocumentAt: null, monitoredLanguages: ['en'],
};
const coverage: FeedCoverage[] = [
  { source: 'note', state: 'covered' },
  { source: 'gazette', state: 'partial', note: 'Saved Gazette references only.' },
];

function feedResult(rows: FeedRecord[], overrides: Record<string, unknown> = {}) {
  return {
    rows, coverage, hiddenExclusionCount: 0, hasCriteria: true, comingUpKeys: [], dismissals: [],
    dismissedRecordKeys: [], checkedAt: null, weekChange: {} as never, reviewedAt: null, observation, ...overrides,
  } as Awaited<ReturnType<typeof readPolicyFileFeed>>;
}

function files(...items: Array<{ id: string; title: string }>) {
  return { workspace: { id: actor.workspaceId, name: 'Workspace', role: 'member', canWritePolicy: false, canManageMembers: false }, files: items };
}

beforeEach(() => {
  vi.clearAllMocks();
  requireWorkspace.mockReturnValue({ requireWorkspace: vi.fn(async () => ({ id: 'ws-1', name: 'Workspace' })) } as never);
  createCriteria.mockReturnValue({ read: vi.fn(async () => null) } as never);
  createSetups.mockReturnValue({ readFileSetup: vi.fn(async () => null) } as never);
});

describe('workspace feed sorting and filtering', () => {
  function row(overrides: Partial<WorkspaceFeedRow> = {}): WorkspaceFeedRow {
    return {
      fileId: 'file-a', fileTitle: 'Alpha', recordKey: 'note:1', source: 'note', kind: 'Note', title: 'A note',
      meta: { type: 'Shared note', date: '2026-12-10', dateISO: '2026-12-10', language: 'en' },
      officialUrl: null, matchReasons: ['saved'], flags: [], dismissed: false, saved: true, tracked: false, ...overrides,
    };
  }
  const filters = (overrides: Partial<WorkspaceFeedFilters> = {}): WorkspaceFeedFilters => ({
    ...defaultWorkspaceFeedFilters, ...overrides,
  });

  it('sorts newest source-stated dates first, keeps undated rows last, and breaks ties by relevance and title', () => {
    const rows = [
      row({ recordKey: 'undated', meta: { type: 'Study' }, title: 'Undated study', saved: false, matchReasons: ['term'] }),
      row({ recordKey: 'old', meta: { type: 'Notice', dateISO: '2026-12-01', date: '2026-12-01' }, title: 'Older notice', saved: false, matchReasons: ['term'] }),
      row({ recordKey: 'term', meta: { type: 'Notice', dateISO: '2026-12-15', date: '2026-12-15' }, title: 'Term match', saved: false, matchReasons: ['term'] }),
      row({ recordKey: 'saved', meta: { type: 'Note', dateISO: '2026-12-15', date: '2026-12-15' }, title: 'Saved note', saved: true, matchReasons: ['saved'] }),
      row({ recordKey: 'alpha', meta: { type: 'Notice', dateISO: '2026-12-15', date: '2026-12-15' }, title: 'Alpha term', saved: false, matchReasons: ['term'] }),
    ];
    const sorted = [...rows].sort(compareWorkspaceFeedRows);
    expect(sorted.map(item => item.recordKey)).toEqual(['saved', 'alpha', 'term', 'old', 'undated']);
    expect(rows[0]?.recordKey).toBe('undated');
  });

  it('uses the truthful source-reported updated date as sort key, updates order when dates change, and falls back to filter semantics', () => {
    const earlier = row({ recordKey: 'earlier', meta: { type: 'Notice', date: '2026-11-28', dateISO: '2026-11-28' } });
    const later = row({ recordKey: 'later', meta: { type: 'Notice', date: '2026-12-02', dateISO: '2026-12-02' } });
    expect(workspaceFeedRowUpdatedDate(earlier)).toBe('2026-11-28');
    expect(workspaceFeedRowDate(earlier)).toBe('2026-11-28');
    expect(workspaceFeedRowUpdatedDate(row({ meta: { type: 'Notice', date: 'December 5, 2026' } }))).toBe('2026-12-05');
    expect(workspaceFeedRowUpdatedDate(row({ meta: { type: 'Study' } }))).toBeNull();
    expect(workspaceFeedRowUpdatedSortKey(earlier)).toMatchObject({
      updatedDate: '2026-11-28', title: 'A note', fileId: 'file-a', fileTitle: 'Alpha', recordKey: 'earlier',
    });
    expect([earlier, later].sort(compareWorkspaceFeedRows).map(item => item.recordKey)).toEqual(['later', 'earlier']);
    const movedLater = { ...earlier, recordKey: 'moved', meta: { ...earlier.meta, date: '2026-12-10', dateISO: '2026-12-10' } };
    expect([earlier, later, movedLater].sort(compareWorkspaceFeedRows).map(item => item.recordKey))
      .toEqual(['moved', 'later', 'earlier']);
    // Sorting never mutates the input array.
    const input = [earlier, later];
    [...input].sort(compareWorkspaceFeedRows);
    expect(input.map(item => item.recordKey)).toEqual(['earlier', 'later']);
  });

  it('sorts every source family and both languages by newest source date with deterministic ties and undated rows last', () => {
    const familyRows: WorkspaceFeedRow[] = [
      row({ recordKey: 'committee:old', source: 'committee', title: 'Old committee', meta: { type: 'Meeting', date: '2026-12-01', dateISO: '2026-12-01', language: 'en' } }),
      row({ recordKey: 'committee-report:1', source: 'committee-report', title: 'Report', meta: { type: 'Report', date: '2026-12-13', dateISO: '2026-12-13', language: 'en' } }),
      row({ recordKey: 'hansard:fr', source: 'hansard', title: 'Débat', meta: { type: 'Hansard', date: '2026-12-14', dateISO: '2026-12-14', language: 'fr' } }),
      row({ recordKey: 'committee:tie', source: 'committee', title: 'Committee tie', meta: { type: 'Meeting', date: '2026-12-14', dateISO: '2026-12-14', language: 'en' } }),
      row({ recordKey: 'gazette:1', source: 'gazette', title: 'Gazette notice', meta: { type: 'Notice', date: '2026-12-12', dateISO: '2026-12-12', language: 'fr' } }),
      row({ recordKey: 'evidence:statute', source: 'evidence', kind: 'Provision', title: 'Statute provision', meta: { type: 'Provision', date: '2026-12-09', dateISO: '2026-12-09', language: 'en' } }),
      row({ recordKey: 'evidence:tracked', source: 'evidence', kind: 'Followed provision', title: 'Tracked provision', meta: { type: 'Followed provision', date: '2026-12-09', dateISO: '2026-12-09', language: 'fr' }, saved: false, tracked: true }),
      row({ recordKey: 'note:1', source: 'note', title: 'Saved note', meta: { type: 'Note', date: '2026-12-08', dateISO: '2026-12-08', language: 'en' } }),
      row({ recordKey: 'bill:en', source: 'bill', kind: 'bill', title: 'Bill EN', meta: { type: 'Bill', date: '2026-12-11', dateISO: '2026-12-11', language: 'en' } }),
      row({ recordKey: 'bill:fr', source: 'bill', kind: 'bill', title: 'Projet de loi FR', meta: { type: 'Bill', date: '2026-12-11', dateISO: '2026-12-11', language: 'fr' } }),
      row({ recordKey: 'consultation:1', source: 'consultation', title: 'Consultation', meta: { type: 'Consultation', date: '2026-12-10', dateISO: '2026-12-10', language: 'en' } }),
      row({ recordKey: 'funding:1', source: 'funding', title: 'Funding', meta: { type: 'Funding opportunity', date: '2026-12-07', dateISO: '2026-12-07', language: 'fr' } }),
      row({ recordKey: 'publication:1', source: 'publication', title: 'Publication', meta: { type: 'Publication', date: '2026-12-06', dateISO: '2026-12-06', language: 'en' } }),
      row({ recordKey: 'written:1', source: 'written-question', title: 'Written question', meta: { type: 'Written question', date: '2026-12-05', dateISO: '2026-12-05', language: 'en' } }),
      row({ recordKey: 'structural:1', source: 'bill', kind: 'study', title: 'Structural link', matchReasons: ['structural-link'], saved: false, meta: { type: 'Committee study', date: '2026-12-04', dateISO: '2026-12-04', language: 'fr' } }),
      row({ recordKey: 'undated:fr', source: 'committee', title: 'Sans date', meta: { type: 'Meeting', language: 'fr' } }),
      row({ recordKey: 'undated:en', source: 'committee', title: 'No date', meta: { type: 'Meeting', language: 'en' } }),
    ];
    const expected = [
      'committee:tie', 'hansard:fr', 'committee-report:1', 'gazette:1', 'bill:en', 'bill:fr',
      'consultation:1', 'evidence:statute', 'evidence:tracked', 'note:1', 'funding:1', 'publication:1',
      'written:1', 'structural:1', 'committee:old', 'undated:en', 'undated:fr',
    ];
    const sorted = [...familyRows].sort(compareWorkspaceFeedRows);
    // Same date prefers relevance (saved/tracked/structural before term before none), then title code-unit.
    expect(sorted.map(item => item.recordKey)).toEqual(expected);
    expect([...familyRows].reverse().sort(compareWorkspaceFeedRows).map(item => item.recordKey)).toEqual(expected);
    // Rotated/shuffled permutations preserve the same order.
    const rotated = [...familyRows.slice(7), ...familyRows.slice(0, 7)];
    expect([...rotated].sort(compareWorkspaceFeedRows).map(item => item.recordKey)).toEqual(expected);
    // Source language toggling does not alter date-first ordering.
    const toggled = familyRows.map(item => ({ ...item, meta: { ...item.meta, language: item.meta.language === 'fr' ? 'en' as const : 'fr' as const } }));
    expect([...toggled].sort(compareWorkspaceFeedRows).map(item => item.recordKey)).toEqual(expected);
    const dated = sorted.filter(item => workspaceFeedRowUpdatedDate(item) !== null);
    expect(sorted.slice(dated.length).map(item => item.recordKey)).toEqual(['undated:en', 'undated:fr']);
    expect(new Set(sorted.map(item => item.source))).toEqual(new Set([
      'committee', 'committee-report', 'hansard', 'gazette', 'evidence', 'note', 'bill', 'consultation',
      'publication', 'funding', 'written-question',
    ]));
  });

  it('filters by file, source family and source language without mutating the input', () => {
    const rows = [
      row({ fileId: 'file-a', source: 'gazette', meta: { type: 'Notice', language: 'fr' } }),
      row({ fileId: 'file-a', source: 'note', meta: { type: 'Note', language: 'en' } }),
      row({ fileId: 'file-b', source: 'gazette', meta: { type: 'Notice', language: 'en' } }),
      row({ fileId: 'file-b', source: 'note', meta: { type: 'Note' } }),
    ];
    const original = JSON.stringify(rows);
    expect(filterWorkspaceFeedRows(rows, filters({ fileId: 'file-a' }))).toHaveLength(2);
    expect(filterWorkspaceFeedRows(rows, filters({ source: 'gazette' })).map(item => item.fileId))
      .toEqual(['file-a', 'file-b']);
    expect(filterWorkspaceFeedRows(rows, filters({ language: 'fr' }))).toHaveLength(1);
    expect(filterWorkspaceFeedRows(rows, filters({ fileId: 'file-b', source: 'note', language: 'en' }))).toHaveLength(0);
    expect(JSON.stringify(rows)).toBe(original);
    expect(activeWorkspaceFeedFilterCount(defaultWorkspaceFeedFilters)).toBe(0);
    expect(activeWorkspaceFeedFilterCount(filters({ fileId: 'file-a', source: 'gazette', language: 'fr' }))).toBe(3);
  });

  it('filters flags, saved/tracked rows and source-stated dates without mutating rows', () => {
    const rows = [
      row({ recordKey: 'priority', flags: ['priority'], saved: false, tracked: false,
        meta: { type: 'Notice', date: '2026-12-15', dateISO: '2026-12-15', language: 'en' } }),
      row({ recordKey: 'review', flags: ['review'], saved: true, tracked: false,
        meta: { type: 'Notice', date: '2026-12-10', dateISO: '2026-12-10', language: 'fr' } }),
      row({ recordKey: 'tracked', flags: [], saved: false, tracked: true,
        meta: { type: 'Provision', date: '2026-12-01', dateISO: '2026-12-01', language: 'en' } }),
      row({ recordKey: 'undated', flags: ['follow-up'], saved: false, tracked: false,
        meta: { type: 'Study', language: 'en' } }),
    ];
    const original = JSON.stringify(rows);
    expect(filterWorkspaceFeedRows(rows, filters({ flag: 'priority' })).map(item => item.recordKey)).toEqual(['priority']);
    expect(filterWorkspaceFeedRows(rows, filters({ flag: 'review' })).map(item => item.recordKey)).toEqual(['review']);
    expect(filterWorkspaceFeedRows(rows, filters({ flag: 'follow-up' })).map(item => item.recordKey)).toEqual(['undated']);
    expect(filterWorkspaceFeedRows(rows, filters({ saved: 'saved' })).map(item => item.recordKey)).toEqual(['review']);
    expect(filterWorkspaceFeedRows(rows, filters({ saved: 'tracked' })).map(item => item.recordKey)).toEqual(['tracked']);
    expect(filterWorkspaceFeedRows(rows, filters({ from: '2026-12-05', to: '2026-12-15' })).map(item => item.recordKey))
      .toEqual(['priority', 'review']);
    expect(filterWorkspaceFeedRows(rows, filters({ from: '2026-12-15', to: '2026-12-15' })).map(item => item.recordKey))
      .toEqual(['priority']);
    expect(JSON.stringify(rows)).toBe(original);
  });

  it('round-trips Feed filters through the URL, resets only filters and preserves language and share params', () => {
    const shared = new URLSearchParams('lang=fr&file=alpha&source=gazette&language=fr&flag=priority&saved=tracked&from=2026-12-01&to=2026-12-15&unknown=keep');
    const parsed = readWorkspaceFeedFilters(shared, { fileIds: ['alpha', 'beta'] });
    expect(parsed).toEqual({
      fileId: 'alpha', source: 'gazette', language: 'fr', flag: 'priority', saved: 'tracked',
      from: '2026-12-01', to: '2026-12-15',
    });
    expect(activeWorkspaceFeedFilterCount(parsed)).toBe(7);
    const encoded = workspaceFeedFilterParams(parsed);
    expect(encoded.toString()).toBe('file=alpha&source=gazette&language=fr&flag=priority&saved=tracked&from=2026-12-01&to=2026-12-15');
    expect(readWorkspaceFeedFilters(new URLSearchParams(encoded.toString()), { fileIds: ['alpha', 'beta'] })).toEqual(parsed);
    const kept = workspaceFeedFilterSearchParams(shared, parsed);
    expect(kept.get('lang')).toBe('fr');
    expect(kept.get('unknown')).toBe('keep');
    const reset = workspaceFeedFilterSearchParams(kept, defaultWorkspaceFeedFilters);
    expect(reset.get('lang')).toBe('fr');
    expect(reset.get('unknown')).toBe('keep');
    for (const key of workspaceFeedFilterParamKeys) expect(reset.has(key)).toBe(false);
    expect(workspaceFeedFilterParams(defaultWorkspaceFeedFilters).toString()).toBe('');
    expect(Object.values(workspaceFeedFilterUpdates(defaultWorkspaceFeedFilters)).every(value => value === null)).toBe(true);
    expect(readWorkspaceFeedFilters(new URLSearchParams('file=foreign&source=bogus&language=de&flag=irrelevant&saved=nope&from=2026-02-30&to=x'), { fileIds: ['alpha'] }))
      .toEqual(defaultWorkspaceFeedFilters);
  });

  it('reports source-family availability across file coverage and present rows', () => {
    const file = (coverage: WorkspaceFeedFile['coverage'], state: WorkspaceFeedFile['state'] = 'available'): WorkspaceFeedFile => ({
      id: 'alpha', title: 'Alpha', state, hasCriteria: true, coverage, observation: null,
      checkedAt: null, rowCount: 0, truncated: false, hiddenExclusionCount: 0, dismissedCount: 0,
    });
    const files = [file([
      { source: 'gazette', state: 'partial' }, { source: 'note', state: 'covered' },
      { source: 'publication', state: 'not-covered' }, { source: 'written-question', state: 'not-covered' },
    ]), file([], 'unavailable')];
    const states = workspaceFeedSourceStates(files);
    expect(states.get('gazette')).toBe('partial');
    expect(states.get('note')).toBe('covered');
    expect(states.get('publication')).toBe('not-covered');
    expect(states.get('written-question')).toBe('not-covered');
    expect(states.get('hansard')).toBe('unavailable');
    expect(workspaceFeedConnectedSources(files)).toEqual(['gazette', 'note']);
    expect(workspaceFeedConnectedSources(files, [{ source: 'committee' }, { source: 'gazette' }]))
      .toEqual(['committee', 'gazette', 'note']);

    // Disagreeing files roll up to mixed, never the strongest state.
    const conflicting = [
      file([{ source: 'gazette', state: 'partial' }, { source: 'note', state: 'covered' }]),
      file([{ source: 'gazette', state: 'covered' }, { source: 'note', state: 'unavailable' }]),
    ];
    const mixed = workspaceFeedSourceStates(conflicting);
    expect(mixed.get('gazette')).toBe('mixed');
    expect(mixed.get('note')).toBe('mixed');
    expect(mixed.get('committee')).toBe('unavailable');
    expect(workspaceFeedConnectedSources(conflicting)).toEqual([]);
    expect(workspaceFeedConnectedSources(conflicting, [{ source: 'gazette' }])).toEqual(['gazette']);

    const agreeing = [file([{ source: 'gazette', state: 'partial' }]), file([{ source: 'gazette', state: 'partial' }])];
    expect(workspaceFeedSourceStates(agreeing).get('gazette')).toBe('partial');

    const cellFile = file([{ source: 'bill', state: 'partial', note: 'Raw operator prose.',
      languages: { en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' } } }]);
    expect(workspaceFeedSourceCell(cellFile, 'bill', 'en'))
      .toEqual({ state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' });
    expect(workspaceFeedSourceCell(cellFile, 'bill', 'fr'))
      .toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
    expect(workspaceFeedSourceCell(undefined, 'bill', 'en'))
      .toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
  });
});

describe('readWorkspaceFeed aggregation', () => {
  it('aggregates authorized files with current criteria, hides exclusions and irrelevant flags, and validates official links', async () => {
    const alphaFile = { id: 'alpha', title: 'Alpha file' };
    const betaFile = { id: 'beta', title: 'Beta file' };
    createFiles.mockReturnValue({ list: vi.fn(async () => files(alphaFile, betaFile)) } as never);
    createCriteria.mockReturnValue({
      read: vi.fn(async (fileActor: { fileId: string }) => fileActor.fileId === 'alpha'
        ? { revision: { criteria: { question: 'q', termEn: 'clean', termFr: '', exclusionsEn: [], exclusionsFr: [] } } }
        : null),
    } as never);
    readFeed.mockImplementation(async (_database, fileActor) => fileActor.fileId === 'alpha'
      ? feedResult([
        record({ recordKey: 'alpha:old', title: 'Alpha old', meta: { type: 'Note', dateISO: '2026-12-09', language: 'en', saved: true } }),
        record({ recordKey: 'alpha:new', title: 'Alpha new', meta: { type: 'Notice', dateISO: '2026-12-12', language: 'fr', deadlineState: 'stated', deadlineDateISO: '2026-12-20', officialUrl: 'https://example.test/notice' },
          source: 'gazette', matchReasons: ['term'], saved: false }),
        record({ recordKey: 'alpha:bad-url', title: 'Bad url', source: 'gazette', meta: { type: 'Notice', dateISO: '2026-12-12', language: 'en', officialUrl: 'javascript:alert(1)' }, matchReasons: ['question'], saved: false, tracked: false }),
        record({ recordKey: 'alpha:excluded', title: 'Excluded', excludedBy: 'term' }),
        record({ recordKey: 'alpha:irrelevant', title: 'Irrelevant', flags: ['irrelevant'] }),
      ])
      : feedResult([
        record({ recordKey: 'beta:note', title: 'Beta note', source: 'note', meta: { type: 'Shared note', dateISO: '2026-12-14', language: 'en', saved: true }, saved: true, tracked: false }),
        record({ recordKey: 'beta:tracked', title: 'Beta tracked', source: 'evidence', meta: { type: 'Followed provision', dateISO: '2026-12-14', language: 'fr' }, matchReasons: ['saved'], saved: false, tracked: true }),
        record({ recordKey: 'beta:undated', title: 'Undated', source: 'committee', meta: { type: 'Meeting', language: 'fr' }, matchReasons: ['question'], saved: false, tracked: false }),
      ]));
    const result = await readWorkspaceFeed(noDirectDatabase, actor, { fileLimit: 5, rowLimit: 10 });
    expect(createFiles).toHaveBeenCalledWith(noDirectDatabase);
    expect(createFiles.mock.results[0]?.value.list).toHaveBeenCalledWith(actor);
    expect(readFeed).toHaveBeenCalledWith(noDirectDatabase, { ...actor, fileId: 'alpha' },
      expect.objectContaining({ criteria: { question: 'q', termEn: 'clean', termFr: '', exclusionsEn: [], exclusionsFr: [] } }));
    expect(readFeed).toHaveBeenCalledWith(noDirectDatabase, { ...actor, fileId: 'beta' },
      expect.objectContaining({ criteria: undefined }));
    expect(result.rows.map(item => item.recordKey)).toEqual([
      'beta:note', 'beta:tracked', 'alpha:new', 'alpha:bad-url', 'alpha:old', 'beta:undated',
    ]);
    expect(result.rows.find(item => item.recordKey === 'alpha:new')?.officialUrl).toBe('https://example.test/notice');
    expect(result.rows.find(item => item.recordKey === 'alpha:bad-url')?.officialUrl).toBeNull();
    expect(result.rows.some(item => item.recordKey.includes('excluded') || item.recordKey.includes('irrelevant'))).toBe(false);
    expect(result.files.map(file => file.id)).toEqual(['beta', 'alpha']);
    expect(result.files[0]).toMatchObject({ state: 'available', rowCount: 3, coverage });
    expect(result.files[1]).toMatchObject({ state: 'available', rowCount: 3, coverage });
    expect(result.totalRowCount).toBe(6);
    expect(result.rowsTruncated).toBe(false);
    // Only a file with a usable watch term can scope a dismissal.
    expect(result.rows.find(item => item.recordKey === 'alpha:new')?.dismissible).toBe(true);
    expect(result.rows.find(item => item.recordKey === 'beta:note')?.dismissible).toBe(false);
  });

  it('preserves per-file coverage languages without fabricating cells', async () => {
    createFiles.mockReturnValue({ list: vi.fn(async () => files({ id: 'rich', title: 'Rich file' })) } as never);
    const richCoverage: FeedCoverage[] = [
      { source: 'bill', state: 'partial', note: 'Raw operator prose, never a cell.',
        languages: {
          en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' },
          fr: { state: 'failed', reason: 'failed-attempt' },
        } },
      { source: 'gazette', state: 'covered' },
    ];
    readFeed.mockResolvedValue(feedResult([record()], { coverage: richCoverage }));
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    const file = result.files[0];
    expect(file?.coverage).toEqual(richCoverage);
    expect(file?.coverage[0]?.languages).toEqual(richCoverage[0]?.languages);
    expect(file?.coverage[1]?.languages).toBeUndefined();
    expect(workspaceFeedSourceCell(file, 'bill', 'en'))
      .toEqual({ state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' });
    expect(workspaceFeedSourceCell(file, 'gazette', 'fr'))
      .toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
  });

  it('marks rows dismissible only when current criteria carry a watch term', async () => {
    createFiles.mockReturnValue({
      list: vi.fn(async () => files({ id: 'with-term', title: 'With term' }, { id: 'question-only', title: 'Question only' })),
    } as never);
    createCriteria.mockReturnValue({
      read: vi.fn(async (fileActor: { fileId: string }) => ({
        revision: { criteria: {
          question: 'q', termEn: fileActor.fileId === 'with-term' ? 'clean' : '', termFr: '',
          exclusionsEn: [], exclusionsFr: [],
        } },
      })),
    } as never);
    readFeed.mockImplementation(async (_database, fileActor) => feedResult([
      record({ recordKey: fileActor.fileId + ':row', saved: false, meta: { type: 'Note', dateISO: '2026-12-10', language: 'en' } }),
    ]));
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    expect(result.rows.find(item => item.fileId === 'with-term')?.dismissible).toBe(true);
    expect(result.rows.find(item => item.fileId === 'question-only')?.dismissible).toBe(false);
  });

  it('keeps available files usable and marks a failed file unavailable with empty coverage', async () => {
    createFiles.mockReturnValue({ list: vi.fn(async () => files({ id: 'good', title: 'Good file' }, { id: 'broken', title: 'Broken file' })) } as never);
    readFeed.mockImplementation(async (_database, fileActor) => {
      if (fileActor.fileId === 'broken') throw new Error('feed failed');
      return feedResult([record({ recordKey: 'good:1', title: 'Good item' })]);
    });
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    expect(result.files.map(file => [file.id, file.state])).toEqual([['broken', 'unavailable'], ['good', 'available']]);
    const broken = result.files.find(file => file.id === 'broken');
    expect(broken).toMatchObject({ coverage: [], observation: null, checkedAt: null, rowCount: 0, hasCriteria: false });
    expect(result.rows.map(item => item.title)).toEqual(['Good item']);
  });

  it('bounds file and row work and reports both truncation flags honestly', async () => {
    createFiles.mockReturnValue({
      list: vi.fn(async () => files({ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' })),
    } as never);
    const many = Array.from({ length: WORKSPACE_FEED_PER_FILE_ROW_LIMIT + 1 }, (_, index) => record({
      recordKey: 'a:' + index, title: 'Item ' + index,
      meta: { type: 'Note', dateISO: '2026-12-10', language: 'en', saved: true },
    }));
    readFeed.mockImplementation(async (_database, fileActor) => feedResult(fileActor.fileId === 'a'
      ? many
      : [record({ recordKey: fileActor.fileId + ':1', meta: { type: 'Note', dateISO: '2026-12-01', language: 'en' } })]));
    const result = await readWorkspaceFeed(noDirectDatabase, actor, { fileLimit: 2, rowLimit: 3 });
    expect(readFeed).toHaveBeenCalledTimes(2);
    expect(result.filesTruncated).toBe(true);
    expect(result.fileCount).toBe(3);
    expect(result.fileLimit).toBe(2);
    expect(result.files.map(file => file.id).sort()).toEqual(['a', 'b']);
    const fileA = result.files.find(file => file.id === 'a');
    expect(fileA).toMatchObject({ rowCount: WORKSPACE_FEED_PER_FILE_ROW_LIMIT + 1, truncated: true });
    expect(result.rows).toHaveLength(3);
    expect(result.rowLimit).toBe(3);
    expect(result.rowsTruncated).toBe(true);
    expect(result.totalRowCount).toBe(WORKSPACE_FEED_PER_FILE_ROW_LIMIT + 1);
  });

  it('sorts per-file eligible rows before the per-file cap and combined rows before the global cap', async () => {
    createFiles.mockReturnValue({
      list: vi.fn(async () => files({ id: 'a', title: 'A' }, { id: 'b', title: 'B' })),
    } as never);
    const oldRows = Array.from({ length: WORKSPACE_FEED_PER_FILE_ROW_LIMIT }, (_, index) => record({
      recordKey: 'a:old:' + index, title: 'Old ' + String(index).padStart(2, '0'), saved: false,
      matchReasons: ['term'],
      meta: { type: 'Note', dateISO: '2026-01-01', language: 'en', saved: true },
    }));
    const newerA = record({
      recordKey: 'a:new:1', title: 'A newest', saved: false, matchReasons: ['term'],
      meta: { type: 'Note', dateISO: '2026-12-11', language: 'en' },
    });
    const newerA2 = record({
      recordKey: 'a:new:2', title: 'A second', saved: false, matchReasons: ['term'],
      meta: { type: 'Note', dateISO: '2026-12-10', language: 'fr' },
    });
    const bRows = [
      record({ recordKey: 'b:1', title: 'B newest', saved: false, matchReasons: ['term'],
        meta: { type: 'Note', dateISO: '2026-12-12', language: 'en' } }),
      record({ recordKey: 'b:2', title: 'B older', saved: false, matchReasons: ['term'],
        meta: { type: 'Note', dateISO: '2026-12-05', language: 'en' } }),
    ];
    // The newer A records sit after the per-file cap in the feed's unsorted input.
    readFeed.mockImplementation(async (_database, fileActor) => feedResult(fileActor.fileId === 'a'
      ? [...oldRows, newerA2, newerA]
      : bRows));
    const result = await readWorkspaceFeed(noDirectDatabase, actor, { rowLimit: 4 });
    expect(result.rows.map(item => item.recordKey)).toEqual(['b:1', 'a:new:1', 'a:new:2', 'b:2']);
    expect(result.rowsTruncated).toBe(true);
    expect(result.totalRowCount).toBe(WORKSPACE_FEED_PER_FILE_ROW_LIMIT + 2);
    expect(result.files.find(file => file.id === 'a')).toMatchObject({
      rowCount: WORKSPACE_FEED_PER_FILE_ROW_LIMIT + 2, truncated: true,
    });
    expect(result.files.find(file => file.id === 'b')).toMatchObject({ rowCount: 2, truncated: false });
    expect(result.files.map(file => file.id)).toEqual(['b', 'a']);
  });

  it('returns a stable order across refresh generations and filters preserve server order', async () => {
    createFiles.mockReturnValue({
      list: vi.fn(async () => files({ id: 'a', title: 'A' }, { id: 'b', title: 'B' })),
    } as never);
    const rowsA = [
      record({ recordKey: 'a:z', source: 'funding', title: 'Zeta funding', saved: false, matchReasons: ['term'],
        meta: { type: 'Funding opportunity', dateISO: '2026-12-10', language: 'fr' } }),
      record({ recordKey: 'a:a', source: 'bill', title: 'Alpha bill', saved: false, matchReasons: ['term'],
        meta: { type: 'Bill', dateISO: '2026-12-10', language: 'en' } }),
      record({ recordKey: 'a:u', source: 'committee', title: 'Undated', saved: false, matchReasons: ['question'],
        meta: { type: 'Meeting', language: 'en' } }),
    ];
    const rowsB = [
      record({ recordKey: 'b:m', source: 'gazette', title: 'Middle gazette', saved: false, matchReasons: ['term'],
        meta: { type: 'Notice', dateISO: '2026-12-11', language: 'en' } }),
      record({ recordKey: 'b:s', source: 'gazette', title: 'Same-date gazette', saved: false, matchReasons: ['term'],
        meta: { type: 'Notice', dateISO: '2026-12-10', language: 'fr' } }),
    ];
    readFeed.mockImplementation(async (_database, fileActor) => feedResult(fileActor.fileId === 'a' ? rowsA : rowsB));
    const first = await readWorkspaceFeed(noDirectDatabase, actor, { rowLimit: 100 });
    const refreshed = await readWorkspaceFeed(noDirectDatabase, actor, { rowLimit: 100 });
    expect(first.rows.map(item => item.recordKey)).toEqual(['b:m', 'a:a', 'b:s', 'a:z', 'a:u']);
    expect(refreshed.rows.map(item => item.recordKey)).toEqual(first.rows.map(item => item.recordKey));
    expect(filterWorkspaceFeedRows(first.rows, { ...defaultWorkspaceFeedFilters, source: 'gazette' })
      .map(item => item.recordKey)).toEqual(['b:m', 'b:s']);
    expect(filterWorkspaceFeedRows(first.rows, { ...defaultWorkspaceFeedFilters, from: '2026-12-10', to: '2026-12-10' })
      .map(item => item.recordKey)).toEqual(['a:a', 'b:s', 'a:z']);
  });

  it('excludes dismissed rows using feed dismissal keys and keeps flags, hidden counts and truncation honest', async () => {
    createFiles.mockReturnValue({ list: vi.fn(async () => files({ id: 'alpha', title: 'Alpha file' })) } as never);
    const rows = Array.from({ length: 52 }, (_, index) => record({
      recordKey: 'alpha:' + index, title: 'Visible ' + index,
      meta: { type: 'Note', dateISO: '2026-12-10', language: 'en', saved: true },
      flags: index === 0 ? ['priority'] : [],
    }));
    rows.push(record({ recordKey: 'alpha:dismissed', title: 'Dismissed row',
      meta: { type: 'Note', dateISO: '2026-12-15', language: 'en' } }));
    rows.push(record({ recordKey: 'alpha:excluded', title: 'Excluded row', excludedBy: 'term' }));
    rows.push(record({ recordKey: 'alpha:irrelevant', title: 'Irrelevant row', flags: ['irrelevant'] }));
    readFeed.mockResolvedValue(feedResult(rows, {
      hiddenExclusionCount: 3,
      dismissals: [{ recordKey: 'alpha:dismissed', term: 'clean', reason: 'off-topic', createdBy: 'user-1', createdAt: 1 }],
      dismissedRecordKeys: ['alpha:dismissed'],
    }));
    const result = await readWorkspaceFeed(noDirectDatabase, actor, { rowLimit: 100 });
    expect(result.rows.some(item => item.recordKey === 'alpha:dismissed')).toBe(false);
    expect(result.rows.some(item => item.recordKey === 'alpha:excluded')).toBe(false);
    expect(result.rows.some(item => item.recordKey === 'alpha:irrelevant')).toBe(false);
    expect(result.files[0]).toMatchObject({
      rowCount: 52, truncated: true, hiddenExclusionCount: 3, dismissedCount: 1,
    });
    expect(result.rows).toHaveLength(50);
    expect(result.totalRowCount).toBe(50);
    expect(result.rowsTruncated).toBe(false);
    expect(result.rows.every(item => item.dismissed === false)).toBe(true);
    const flagged = result.rows.find(item => item.recordKey === 'alpha:0');
    expect(flagged?.flags).toEqual(['priority']);
    expect(result.rows.find(item => item.recordKey === 'alpha:1')?.flags).toEqual([]);
  });

  it('refuses to read files before the workspace membership check succeeds', async () => {
    requireWorkspace.mockReturnValue({ requireWorkspace: vi.fn(async () => { throw Object.assign(new Error('not found'), { code: 'not-found' }); }) } as never);
    await expect(readWorkspaceFeed(noDirectDatabase, actor)).rejects.toMatchObject({ code: 'not-found' });
    expect(createFiles).not.toHaveBeenCalled();
    expect(readFeed).not.toHaveBeenCalled();
  });
});

describe('readWorkspaceFeed attribution safety', () => {
  it('carries only funding and consultation rights attribution and keeps safe note excerpts only in readerExcerpt', async () => {
    createFiles.mockReturnValue({ list: vi.fn(async () => files({ id: 'alpha', title: 'Alpha' })) } as never);
    const fundingNotice = 'Source: Natural Sciences and Engineering Research Council of Canada (NSERC). Metadata only; not the official version. Non-commercial use only under the Canada.ca Terms and conditions (https://www.canada.ca/en/transparency/terms.html); commercial reproduction is not approved.';
    const consultationNotice = 'Contains information licensed under the Open Government Licence – Canada. Source: Government of Canada Open Dialogue – Consultations catalogue. Licence: https://open.canada.ca/en/open-government-licence-canada; dataset: https://open.canada.ca/data/en/dataset/example.';
    const funding = record({
      recordKey: 'funding:1:en', source: 'funding', kind: 'funding', title: 'Funding fixture',
      meta: { type: 'Funding opportunity', subtype: 'NSERC · Open', language: 'en', body: fundingNotice, officialUrl: 'https://example.test/funding' },
      excerpt: 'FUNDING SECRET PROSE', evidenceProof: 'proof-secret', sourceKey: 'source-key-secret',
      matchReasons: ['term'], saved: false, tracked: false,
    });
    const consultation = record({
      recordKey: 'consultation:1:en', source: 'consultation', kind: 'consultation', title: 'Consultation fixture',
      meta: { type: 'Consultation', subtype: 'ESDC · Open', language: 'en', body: consultationNotice, officialUrl: 'https://example.test/consultation' },
      excerpt: 'CONSULTATION SECRET PROSE', evidenceProof: 'forged-proof', sourceKey: 'forged-key',
      matchReasons: ['term'], saved: false, tracked: false,
    });
    const excluded = record({
      recordKey: 'consultation:excluded:en', source: 'consultation', kind: 'consultation', title: 'Excluded consultation',
      meta: { type: 'Consultation', language: 'en', body: 'EXCLUDED ATTRIBUTION SECRET', officialUrl: 'https://example.test/excluded' },
      excludedBy: 'term', matchReasons: ['term', 'excluded'], saved: false, tracked: false,
    });
    const note = record({
      recordKey: 'note:1', source: 'note', kind: 'Note', title: 'Shared note',
      meta: { type: 'Shared note', language: 'en', body: 'AUTHOR NAME SECRET' },
      excerpt: 'NOTE BODY SECRET', evidenceProof: 'forged-note-proof', sourceKey: 'forged-note-key',
      saved: true, tracked: false,
    });
    readFeed.mockResolvedValue(feedResult([funding, consultation, excluded, note]));
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    const rows = new Map(result.rows.map(row => [row.recordKey, row]));
    expect(rows.get('funding:1:en')?.meta).toMatchObject({ attribution: fundingNotice });
    expect(rows.get('consultation:1:en')?.meta).toMatchObject({ attribution: consultationNotice });
    expect(rows.get('note:1')?.meta).not.toHaveProperty('attribution');
    expect(rows.get('note:1')).toMatchObject({
      readerContentState: 'full', readerExcerpt: 'NOTE BODY SECRET',
    });
    expect(rows.get('note:1')).not.toHaveProperty('evidenceProof');
    expect(rows.get('note:1')).not.toHaveProperty('sourceKey');
    expect(rows.has('consultation:excluded:en')).toBe(false);
    for (const key of ['funding:1:en', 'consultation:1:en']) {
      const row = rows.get(key);
      expect(row).toMatchObject({ readerContentState: 'metadata-only' });
      expect(row).not.toHaveProperty('readerExcerpt');
      expect(row).not.toHaveProperty('evidenceProof');
      expect(row).not.toHaveProperty('sourceKey');
      expect(row).not.toHaveProperty('excerpt');
    }
    const json = JSON.stringify(result);
    for (const secret of [
      'FUNDING SECRET PROSE', 'CONSULTATION SECRET PROSE', 'EXCLUDED ATTRIBUTION SECRET', 'AUTHOR NAME SECRET',
      'proof-secret', 'source-key-secret', 'forged-proof', 'forged-key', 'forged-note-proof', 'forged-note-key',
    ]) {
      expect(json).not.toContain(secret);
    }
    for (const row of result.rows) {
      expect(row).not.toHaveProperty('excerpt');
      expect(row.meta).not.toHaveProperty('body');
    }
  });
});

describe('readWorkspaceFeed reader and proof projection', () => {
  it('forces metadata-only reader state outside evidence/note and bounds readerExcerpt to allowed states', async () => {
    createFiles.mockReturnValue({ list: vi.fn(async () => files({ id: 'alpha', title: 'Alpha' })) } as never);
    const rowsIn = [
      record({ recordKey: 'note:full', source: 'note', excerpt: 'Note excerpt', reader: { path: '', contentState: 'full' } }),
      record({ recordKey: 'note:meta', source: 'note', excerpt: 'Note hidden', reader: { path: '', contentState: 'metadata-only' } }),
      record({ recordKey: 'evidence:provision', source: 'evidence', kind: 'Provision', saved: true, excerpt: 'Provision excerpt',
        reader: { path: '', contentState: 'excerpt' }, meta: { type: 'Saved source', language: 'en', saved: true } }),
      record({ recordKey: 'evidence:unavailable', source: 'evidence', kind: 'Provision', saved: true, excerpt: 'Provision hidden',
        reader: { path: '', contentState: 'unavailable' }, meta: { type: 'Saved source', language: 'en', saved: true } }),
      record({ recordKey: 'committee:1:en', source: 'committee', excerpt: 'Committee secret', reader: { path: '', contentState: 'full' } }),
      record({ recordKey: 'committee-report:1:en', source: 'committee-report', excerpt: 'Report secret', reader: { path: '', contentState: 'excerpt' } }),
      record({ recordKey: 'hansard:1', source: 'hansard', excerpt: 'Hansard secret', reader: { path: '', contentState: 'full' } }),
      record({ recordKey: 'gazette:1:en', source: 'gazette', saved: true, kind: 'notice', excerpt: 'Gazette secret',
        reader: { path: '', contentState: 'excerpt' } }),
      record({ recordKey: 'funding:1:en', source: 'funding', kind: 'funding', excerpt: 'Funding secret', reader: { path: '', contentState: 'full' } }),
    ];
    readFeed.mockResolvedValue(feedResult(rowsIn));
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    const rows = new Map(result.rows.map(row => [row.recordKey, row]));
    expect(rows.get('note:full')).toMatchObject({ readerContentState: 'full', readerExcerpt: 'Note excerpt' });
    expect(rows.get('note:meta')).toMatchObject({ readerContentState: 'metadata-only' });
    expect(rows.get('note:meta')).not.toHaveProperty('readerExcerpt');
    expect(rows.get('evidence:provision')).toMatchObject({ readerContentState: 'excerpt', readerExcerpt: 'Provision excerpt' });
    expect(rows.get('evidence:unavailable')).toMatchObject({ readerContentState: 'metadata-only' });
    expect(rows.get('evidence:unavailable')).not.toHaveProperty('readerExcerpt');
    for (const key of ['committee:1:en', 'committee-report:1:en', 'hansard:1', 'gazette:1:en', 'funding:1:en']) {
      const row = rows.get(key);
      expect(row).toMatchObject({ readerContentState: 'metadata-only' });
      expect(row).not.toHaveProperty('readerExcerpt');
    }
    const json = JSON.stringify(result);
    for (const secret of ['Committee secret', 'Report secret', 'Hansard secret', 'Gazette secret', 'Funding secret',
      'Note hidden', 'Provision hidden']) expect(json).not.toContain(secret);
  });

  it('carries proof fields and bill metadata only for proof-capable records', async () => {
    createFiles.mockReturnValue({ list: vi.fn(async () => files({ id: 'alpha', title: 'Alpha' })) } as never);
    const gazetteEvent = { position: 2, nativeId: 'native-2', revisionId: 'rev-2', language: 'fr' as const };
    const bill = { session: '45-1', key: 'c-42', legisInfoId: 42, status: 'Under consideration', firstReadingDate: '2026-12-01' };
    const rowsIn = [
      record({ recordKey: 'committee:1:en', source: 'committee', evidenceProof: 'p-committee', sourceKey: 'k-committee' }),
      record({ recordKey: 'committee-report:1:en', source: 'committee-report', evidenceProof: 'p-report', sourceKey: 'k-report' }),
      record({ recordKey: 'hansard:1', source: 'hansard', evidenceProof: 'p-hansard', sourceKey: 'k-hansard' }),
      record({ recordKey: 'bill:45-1/c-42:en', source: 'bill', kind: 'bill', evidenceProof: 'p-bill', sourceKey: 'k-bill', bill }),
      record({ recordKey: 'committee:2:en', source: 'committee', evidenceProof: 'p-no-bill', sourceKey: 'k-no-bill',
        bill: { ...bill, key: 'c-99' } }),
      record({ recordKey: 'evidence:saved', source: 'evidence', kind: 'Provision', saved: true,
        evidenceProof: 'p-statute', sourceKey: 'k-statute', meta: { type: 'Saved source', language: 'en', saved: true } }),
      record({ recordKey: 'evidence:unsaved', source: 'evidence', kind: 'Provision', saved: false,
        evidenceProof: 'p-unsaved', sourceKey: 'k-unsaved', meta: { type: 'Saved source', language: 'en' } }),
      record({ recordKey: 'evidence:followed', source: 'evidence', kind: 'Followed provision', saved: true,
        evidenceProof: 'p-followed', sourceKey: 'k-followed', meta: { type: 'Followed provision', language: 'en' } }),
      record({ recordKey: 'gazette:saved-linked', source: 'gazette', kind: 'notice', saved: true,
        evidenceProof: 'p-gazette-forged', sourceKey: 'k-gazette', gazetteEvent }),
      record({ recordKey: 'gazette:watch-term', source: 'gazette', kind: 'Gazette watch term', saved: true,
        sourceKey: 'k-watch', gazetteEvent }),
      record({ recordKey: 'gazette:unsaved-linked', source: 'gazette', kind: 'notice', saved: false,
        sourceKey: 'k-unsaved-gazette', gazetteEvent }),
      record({ recordKey: 'gazette:saved-unlinked', source: 'gazette', kind: 'notice', saved: true,
        sourceKey: 'k-unlinked' }),
      record({ recordKey: 'funding:1:en', source: 'funding', kind: 'funding', saved: true,
        evidenceProof: 'p-funding', sourceKey: 'k-funding', gazetteEvent, bill }),
      record({ recordKey: 'consultation:1:en', source: 'consultation', kind: 'consultation', saved: true,
        evidenceProof: 'p-consultation', sourceKey: 'k-consultation', gazetteEvent, bill }),
      record({ recordKey: 'note:1', source: 'note', kind: 'Note', saved: true,
        evidenceProof: 'p-note', sourceKey: 'k-note', gazetteEvent, bill }),
      record({ recordKey: 'publication:1:en', source: 'publication', kind: 'publication', saved: true,
        evidenceProof: 'p-publication', sourceKey: 'k-publication', gazetteEvent, bill }),
    ];
    readFeed.mockResolvedValue(feedResult(rowsIn));
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    const rows = new Map(result.rows.map(row => [row.recordKey, row]));
    for (const [key, proof, sourceKey] of [
      ['committee:1:en', 'p-committee', 'k-committee'],
      ['committee-report:1:en', 'p-report', 'k-report'],
      ['hansard:1', 'p-hansard', 'k-hansard'],
      ['bill:45-1/c-42:en', 'p-bill', 'k-bill'],
      ['evidence:saved', 'p-statute', 'k-statute'],
    ] as const) {
      expect(rows.get(key)).toMatchObject({ evidenceProof: proof, sourceKey });
    }
    expect(rows.get('bill:45-1/c-42:en')?.bill).toEqual(bill);
    expect(rows.get('committee:2:en')).toMatchObject({ evidenceProof: 'p-no-bill', sourceKey: 'k-no-bill' });
    expect(rows.get('committee:2:en')).not.toHaveProperty('bill');
    expect(rows.get('gazette:saved-linked')).toMatchObject({ sourceKey: 'k-gazette', gazetteEvent });
    expect(rows.get('gazette:saved-linked')).not.toHaveProperty('evidenceProof');
    for (const key of ['evidence:unsaved', 'evidence:followed', 'gazette:watch-term', 'gazette:unsaved-linked',
      'gazette:saved-unlinked', 'funding:1:en', 'consultation:1:en', 'note:1', 'publication:1:en']) {
      expect(rows.get(key)).not.toHaveProperty('evidenceProof');
      expect(rows.get(key)).not.toHaveProperty('sourceKey');
      expect(rows.get(key)).not.toHaveProperty('gazetteEvent');
      expect(rows.get(key)).not.toHaveProperty('bill');
    }
  });

  it('projects consultation metadata and proof only for consultation rows and never for funding or forged metadata', async () => {
    createFiles.mockReturnValue({ list: vi.fn(async () => files({ id: 'alpha', title: 'Alpha' })) } as never);
    const consultation = {
      id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language: 'en' as const,
      title: 'Accessibility consultation', issuer: 'Employment and Social Development Canada',
      statusCode: 'O', status: 'Open', startDate: '2026-10-27', endDate: '2027-01-29',
      officialUrl: 'https://www.canada.ca/en/consultation.html', sourceLinkKind: 'official' as const, sourceLinkGap: false,
      observedAt: '2026-11-24T12:00:00.000Z', revision: 1, firstObservedAt: '2026-10-27T12:00:00.000Z',
    };
    const consultationMeta = {
      type: 'Consultation', subtype: 'Employment and Social Development Canada · Open', language: 'en' as const,
      date: '2026-10-27', dateISO: '2026-10-27', deadline: '2027-01-29', deadlineState: 'stated' as const,
      deadlineDateISO: '2027-01-29', officialUrl: consultation.officialUrl,
      body: 'Contains information licensed under the Open Government Licence – Canada.',
    };
    const rowsIn = [
      record({ recordKey: 'consultation:proof:en', source: 'consultation', kind: 'consultation',
        title: consultation.title, meta: consultationMeta, consultation, matchReasons: ['term'], saved: true,
        evidenceProof: 'p-consultation', sourceKey: 'k-consultation', excerpt: 'CONSULTATION PROSE SECRET',
        reader: { path: '', contentState: 'full' } }),
      record({ recordKey: 'consultation:no-meta:en', source: 'consultation', kind: 'consultation',
        title: 'Read-only consultation', meta: { type: 'Consultation', language: 'en' },
        evidenceProof: 'forged-consultation-proof', sourceKey: 'forged-consultation-key', matchReasons: ['term'] }),
      record({ recordKey: 'funding:prose:en', source: 'funding', kind: 'funding', title: 'Funding fixture',
        meta: { type: 'Funding opportunity', language: 'en' }, consultation, evidenceProof: 'forged-funding-proof',
        sourceKey: 'forged-funding-key', matchReasons: ['term'], saved: true }),
    ];
    readFeed.mockResolvedValue(feedResult(rowsIn));
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    const rows = new Map(result.rows.map(row => [row.recordKey, row]));
    expect(rows.get('consultation:proof:en')).toMatchObject({
      evidenceProof: 'p-consultation', sourceKey: 'k-consultation', consultation,
      readerContentState: 'metadata-only',
    });
    expect(rows.get('consultation:proof:en')).not.toHaveProperty('readerExcerpt');
    expect(rows.get('consultation:no-meta:en')).not.toHaveProperty('consultation');
    expect(rows.get('consultation:no-meta:en')).not.toHaveProperty('evidenceProof');
    expect(rows.get('consultation:no-meta:en')).not.toHaveProperty('sourceKey');
    expect(rows.get('funding:prose:en')).not.toHaveProperty('consultation');
    expect(rows.get('funding:prose:en')).not.toHaveProperty('evidenceProof');
    expect(rows.get('funding:prose:en')).not.toHaveProperty('sourceKey');
    expect(rows.get('funding:prose:en')).toMatchObject({ readerContentState: 'metadata-only' });
    expect(JSON.stringify(result)).not.toContain('CONSULTATION PROSE SECRET');
    expect(JSON.stringify(result)).not.toMatch(/forged-(?:consultation|funding)-(?:proof|key)/u);
  });
});

describe('workspace feed route component wiring', () => {
  // Source-level check: the route component cannot be rendered in isolation without loaderData,
  // navigation and router context. Guard against silently dropping the loader capability flags.
  it('forwards all loader capability flags to WorkspaceFeedView', () => {
    const source = readFileSync(new URL('../services/home/app/routes/workspace-feed.tsx', import.meta.url), 'utf8');
    const [view] = source.match(/<WorkspaceFeedView\b[\s\S]*?\/>/) ?? [];
    expect(view).toBeTruthy();
    for (const name of ['flagsEnabled', 'readerEnabled', 'canWrite', 'canBrief']) {
      expect(view).toContain(`${name}={loaderData.${name}}`);
    }
  });
});

describe('workspaceFeedDismissalTerm', () => {
  const criteria = { termEn: '  clean electricity  ', termFr: '  électricité propre  ' };

  it('prefers the row language term and trims it', () => {
    expect(workspaceFeedDismissalTerm(criteria, 'en', 'fr')).toBe('clean electricity');
    expect(workspaceFeedDismissalTerm(criteria, 'fr', 'en')).toBe('électricité propre');
  });

  it('falls back to the UI language term, then the other term, when the row language is absent or empty', () => {
    expect(workspaceFeedDismissalTerm(criteria, null, 'fr')).toBe('électricité propre');
    expect(workspaceFeedDismissalTerm(criteria, undefined, 'en')).toBe('clean electricity');
    expect(workspaceFeedDismissalTerm({ termEn: 'clean electricity', termFr: '   ' }, 'fr', 'en')).toBe('clean electricity');
    expect(workspaceFeedDismissalTerm({ termEn: '', termFr: 'électricité propre' }, 'en', 'fr')).toBe('électricité propre');
    expect(workspaceFeedDismissalTerm({ termEn: '', termFr: '' }, 'fr', 'en')).toBe('');
  });

  it('returns empty for missing criteria or terms over 300 characters without truncating', () => {
    expect(workspaceFeedDismissalTerm(null, 'en', 'en')).toBe('');
    expect(workspaceFeedDismissalTerm(undefined, 'fr', 'fr')).toBe('');
    const exact = 'a'.repeat(300);
    expect(workspaceFeedDismissalTerm({ termEn: exact, termFr: '' }, 'en', 'en')).toBe(exact);
    expect(workspaceFeedDismissalTerm({ termEn: 'a'.repeat(301), termFr: 'ok' }, 'en', 'en')).toBe('');
    expect(workspaceFeedDismissalTerm({ termEn: 'ok', termFr: 'b'.repeat(301) }, 'fr', 'en')).toBe('');
  });
});
