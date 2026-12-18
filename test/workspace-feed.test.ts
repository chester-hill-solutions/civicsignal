import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedCoverage, FeedObservation, FeedRecord, FeedSource } from '../src/web/policy-file-feed';
import {
  activeWorkspaceFeedFilterCount,
  compareWorkspaceFeedRows,
  defaultWorkspaceFeedFilters,
  filterWorkspaceFeedRows,
  readWorkspaceFeedFilters,
  workspaceFeedConnectedSources,
  workspaceFeedFilterParamKeys,
  workspaceFeedFilterParams,
  workspaceFeedFilterSearchParams,
  workspaceFeedFilterUpdates,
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

import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createPolicyFileCriteria } from '../src/web/policy-criteria.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import { readWorkspaceFeed, WORKSPACE_FEED_PER_FILE_ROW_LIMIT } from '../src/web/workspace-feed.server';

const actor = { workspaceId: 'ws-1', userId: 'user-1' };
const requireWorkspace = vi.mocked(createWorkspaceAccess);
const createFiles = vi.mocked(createPolicyFiles);
const createCriteria = vi.mocked(createPolicyFileCriteria);
const readFeed = vi.mocked(readPolicyFileFeed);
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
  it('carries only funding and consultation rights attribution and drops excerpts, proofs and excluded prose', async () => {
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
      excerpt: 'CONSULTATION SECRET PROSE', matchReasons: ['term'], saved: false, tracked: false,
    });
    const excluded = record({
      recordKey: 'consultation:excluded:en', source: 'consultation', kind: 'consultation', title: 'Excluded consultation',
      meta: { type: 'Consultation', language: 'en', body: 'EXCLUDED ATTRIBUTION SECRET', officialUrl: 'https://example.test/excluded' },
      excludedBy: 'term', matchReasons: ['term', 'excluded'], saved: false, tracked: false,
    });
    const note = record({
      recordKey: 'note:1', source: 'note', kind: 'Note', title: 'Shared note',
      meta: { type: 'Shared note', language: 'en', body: 'AUTHOR NAME SECRET' },
      excerpt: 'NOTE BODY SECRET', saved: true, tracked: false,
    });
    readFeed.mockResolvedValue(feedResult([funding, consultation, excluded, note]));
    const result = await readWorkspaceFeed(noDirectDatabase, actor);
    const rows = new Map(result.rows.map(row => [row.recordKey, row]));
    expect(rows.get('funding:1:en')?.meta).toMatchObject({ attribution: fundingNotice });
    expect(rows.get('consultation:1:en')?.meta).toMatchObject({ attribution: consultationNotice });
    expect(rows.get('note:1')?.meta).not.toHaveProperty('attribution');
    expect(rows.has('consultation:excluded:en')).toBe(false);
    const json = JSON.stringify(result);
    for (const secret of ['FUNDING SECRET PROSE', 'CONSULTATION SECRET PROSE', 'EXCLUDED ATTRIBUTION SECRET', 'AUTHOR NAME SECRET', 'NOTE BODY SECRET', 'proof-secret', 'source-key-secret']) {
      expect(json).not.toContain(secret);
    }
    for (const row of result.rows) {
      expect(row).not.toHaveProperty('excerpt');
      expect(row).not.toHaveProperty('evidenceProof');
      expect(row).not.toHaveProperty('sourceKey');
      expect(row.meta).not.toHaveProperty('body');
    }
  });
});
