import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { billFeedOfficialUrl, billFeedRecordKey, buildFeedWeekChange, type FeedRecord } from '../src/web/policy-file-feed';
// @ts-expect-error Vitest transforms TSX; the root tooling config has JSX disabled.
import { editableFeedEvidenceActions, PolicyFileFeed } from '../services/home/app/policy-file-feed';

const feedSource = readFileSync(new URL('../services/home/app/policy-file-feed.tsx', import.meta.url), 'utf8');
const readerSource = readFileSync(new URL('../services/home/app/policy-reader-sheet.tsx', import.meta.url), 'utf8');
const evidenceSource = readFileSync(new URL('../services/home/app/policy-file-evidence.tsx', import.meta.url), 'utf8');
const lookupSource = readFileSync(new URL('../services/home/app/workspace-statute-lookup.tsx', import.meta.url), 'utf8');
const fileRouteSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
const shareSource = readFileSync(new URL('../services/home/app/routes/policy-file-share.tsx', import.meta.url), 'utf8');
const gazetteViewSource = readFileSync(new URL('../services/home/app/policy-gazette-view.tsx', import.meta.url), 'utf8');
const actionComponent = readerSource.slice(readerSource.indexOf('export function PolicyFileEvidenceActions'),
  readerSource.indexOf('export function PolicyReaderSheet'));
const actionPolicy = feedSource.slice(feedSource.indexOf('export function editableFeedEvidenceActions'),
  feedSource.indexOf('export function feedActionPath'));
const readerBuilder = feedSource.slice(feedSource.indexOf('export function buildReader'), feedSource.indexOf('function recordTerm'));

describe('M15 editable-feed evidence actions', () => {
  it('preserves the current EN or FR query when targeting the file action route', () => {
    const pathname = '/workspaces/w/files/f';
    expect(feedSource).toContain('return `${pathname}${search}`;');
    expect(feedSource).toContain('const { pathname, search } = useLocation();');
    expect(feedSource).toContain('const actionPath = feedActionPath(pathname, search);');
    for (const language of ['en', 'fr'] as const) {
      const target = new URL(`${pathname}?lang=${language}`, 'https://civicsignal.test');
      expect(target.pathname).toBe(pathname);
      expect(target.searchParams.get('lang')).toBe(language);
    }
  });

  it('requires server proof/key and gates Save versus exact Add identity by source class', () => {
    expect(actionPolicy).toContain('if (!canWrite || !action) return undefined;');
    expect(actionPolicy).toContain("record.source === 'committee' || record.source === 'committee-report'");
    expect(actionPolicy).toContain("record.source === 'hansard' || record.source === 'bill'");
    expect(actionPolicy).toContain('const canSave = proofSource && Boolean(record.evidenceProof);');
    expect(actionPolicy).toContain('const canAdd = canBrief && Boolean(record.sourceKey)');
    expect(actionPolicy).toContain('if (!canSave && !canAdd) return undefined;');
  });

  it('allows Add for an already-saved statute only with its canonical source key', () => {
    expect(actionPolicy).toContain("record.source === 'evidence' && record.kind === 'Provision' && record.saved");
    expect(actionPolicy).toContain('Boolean(record.sourceKey) && (savedStatute');
    expect(actionPolicy).toContain('sourceKey: record.sourceKey');
  });

  it('allows Add for linked saved Gazette references with key and durable event pointer only', () => {
    expect(actionPolicy).toContain("record.source === 'gazette' && record.saved");
    expect(actionPolicy).toContain("record.kind !== 'Gazette watch term' && Boolean(record.gazetteEvent)");
    expect(actionPolicy).toContain('Boolean(record.sourceKey)');
    expect(actionPolicy).toContain('|| linkedSavedGazette');
    expect(actionPolicy).not.toContain('linkedSavedGazette && Boolean(record.evidenceProof)');
  });

  it('hides main-feed Gazette Save without an event pointer and preserves the event-backed Gazette view control', () => {
    expect(feedSource).not.toContain('save-gazette-record');
    expect(feedSource).not.toContain('GazetteSaveControl');
    expect(gazetteViewSource).toContain('intent="save-reference"');
    expect(gazetteViewSource).toContain('name="pageId"');
    expect(gazetteViewSource).toContain('name="version"');
    expect(gazetteViewSource).toContain('name="eventKey"');
  });

  it('gates only Add on brief entitlement while preserving Save and reader actions', () => {
    expect(feedSource).toContain('canBrief: boolean');
    expect(feedSource).toContain('const canAdd = canBrief && Boolean(record.sourceKey)');
    expect(feedSource).toContain('canWrite={canWrite} canBrief={canBrief} action={actionPath}');
    expect(feedSource).toContain('editableFeedActions={readerRecord ? editableFeedEvidenceActions(readerRecord, canWrite, actionPath, canBrief) : undefined}');
    expect(fileRouteSource).toContain("requireFeature(context, 'workspace.file_feed')");
    expect(fileRouteSource).toContain("requireFeature(context, 'workspace.brief')");
    expect(fileRouteSource).toContain("featureState(context, 'workspace.brief').allowed");
  });

  it('renders one typed evidence list with revision basis, metadata-only links, and statute-only follow controls', () => {
    expect(evidenceSource).toContain("import { policyBriefSourceKey, policyRevisionBasisLabel");
    expect(evidenceSource).toContain('source.revisionId');
    expect(evidenceSource).toContain('policyRevisionBasisLabel(source.revisionBasis, language)');
    expect(evidenceSource).toContain("source.source === 'statute' && canFollowProvision(source)");
    expect(evidenceSource).toContain('No evidence saved yet.');
    expect(evidenceSource).toContain('Aucune preuve enregistrée.');
    expect(fileRouteSource).toContain('typedSources: [...typedEvidence, ...typedGazette]');
  });

  it('shows the bounded statute excerpt and an explicit include-or-omit choice before saving', () => {
    expect(lookupSource).toContain('result.provision.excerpt');
    expect(lookupSource).toContain('name="excerptChoice" value="include"');
    expect(lookupSource).toContain('name="excerptChoice" value="omit"');
    expect(lookupSource).toContain('Save citation only; omit the excerpt');
    expect(lookupSource).toContain('Enregistrer la référence seulement; omettre l’extrait');
    expect(fileRouteSource).toContain("excerptChoice === 'omit' ? await files.selectEvidenceExcerpt(actor, proof, null) : proof");
  });

  it('withholds Hansard and committee bodies in reader surfaces', () => {
    expect(readerBuilder).toContain("record.source === 'hansard' || record.source === 'committee' || record.source === 'committee-report'");
    expect(readerBuilder).toContain("contentState: isGazette || citeOnly ? 'metadata-only' : record.reader.contentState");
    expect(readerBuilder).toContain('body: isGazette || citeOnly ? null : (record.excerpt ?? null)');
    expect(readerBuilder).toContain('Hansard text is not stored here');
    expect(readerBuilder).toContain('committee text is not stored here');
  });

  it('posts only intents plus server proof/key and leaves the shared read-only reader action-free', () => {
    expect(actionComponent).toContain('value="save-source-evidence"');
    expect(actionComponent).toContain('value="add-source-to-brief"');
    expect(actionComponent).toContain('name="proof"');
    expect(actionComponent).toContain('name="sourceKey"');
    expect(actionComponent).not.toMatch(/name="(?:title|citation|citationUrl|officialUrl|excerpt|revision|recordKey|sourceId)"/u);
    expect(readerSource).toContain('Save to file');
    expect(readerSource).toContain('Enregistrer dans le dossier');
    expect(readerSource).toContain('Add to brief');
    expect(readerSource).toContain('Ajouter à la note de breffage');
    expect(actionComponent).toContain('pendingLabel={t.saving}');
    expect(actionComponent).toContain('role={saveStatus.error ? \'alert\' : \'status\'}');
    expect(feedSource).toContain('editableFeedActions={readerRecord ? editableFeedEvidenceActions(readerRecord, canWrite, actionPath, canBrief) : undefined}');
    expect(shareSource).not.toContain('editableFeedActions');
    const relatedReader = feedSource.slice(feedSource.indexOf('function SemanticRelated'), feedSource.indexOf('function weekChangeStripVisible'));
    expect(relatedReader).toContain('<PolicyReaderSheet open={Boolean(readerRecord)}');
    expect(relatedReader).not.toContain('editableFeedActions');
    expect(relatedReader).not.toMatch(/evidenceProof|sourceKey/u);
  });
});

const bill = (language: 'en' | 'fr'): FeedRecord => {
  const session = '45-1';
  const key = 'c-42';
  const firstReadingDate = '2026-12-01';
  return {
    source: 'bill', kind: 'bill', recordKey: billFeedRecordKey(session, key, language),
    title: language === 'fr' ? 'Loi sur les milieux humides' : 'Wetlands Act',
    bill: { session, key, legisInfoId: 42, firstReadingDate, status: language === 'fr' ? 'À l’étude' : 'Under consideration' },
    meta: {
      type: 'Bill', language, officialUrl: billFeedOfficialUrl(session, key, language),
      date: firstReadingDate, body: 'Arbitrary bill summary', study: 'Arbitrary bill metadata',
    },
    excerpt: 'Arbitrary bill text https://untrusted.example/bill#anchor',
    reader: { path: '?reader=bill', contentState: 'full' },
    matchReasons: ['term'], hiddenExclusionCount: 0, saved: false, tracked: false, flags: [],
    evidenceProof: 'fixture-signed-opaque-value', sourceKey: 'fixture-canonical-source-key',
  };
};

describe('bill evidence controls', () => {
  async function renderBill(language: 'en' | 'fr', readerEnabled = true) {
    const record = bill(language);
    const path = '/workspaces/example/files/wetlands';
    const handler = createStaticHandler([{
      path,
      Component: () => createElement(PolicyFileFeed, {
        language, flagsEnabled: false, readerEnabled, setupHref: '/setup', canWrite: true, canBrief: true,
        lookupAvailable: false, briefReady: true, criteria: { question: '', termEn: 'wetlands', termFr: 'milieux humides' },
        feed: { rows: [record], coverage: [], hasCriteria: true, hiddenExclusionCount: 0, comingUpKeys: [],
          checkedAt: null, dismissals: [], weekChange: buildFeedWeekChange([record], []) },
      }),
    }]);
    const context = await handler.query(new Request(
      `https://civicsignal.test${path}?lang=${language}&reader=${encodeURIComponent(record.recordKey)}`));
    if (context instanceof Response) throw new Error('Expected static feed route context');
    return renderToStaticMarkup(createElement(StaticRouterProvider, {
      router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
    }));
  }

  it.each([
    { language: 'en', save: 'Save to file', add: 'Add to brief', attribution: 'Parliament of Canada (LEGISinfo)', date: 'First reading' },
    { language: 'fr', save: 'Enregistrer dans le dossier', add: 'Ajouter à la note de breffage',
      attribution: 'Parlement du Canada (LEGISinfo)', date: 'Première lecture' },
  ] as const)('renders distinct proof-backed row and reader controls in $language', async ({ language, save, add, attribution, date }) => {
    const html = await renderBill(language);
    const surfaces = [html.slice(0, html.indexOf('<dialog')), html.slice(html.indexOf('<dialog'))];
    for (const surface of surfaces) {
      expect(surface).toContain(save);
      expect(surface).toContain(add);
      expect(surface).toContain(attribution);
      expect(surface).toContain(`?lang=${language}&amp;reader=`);
      expect(surface).toContain('name="intent" value="save-source-evidence"');
      expect(surface).toContain('name="intent" value="add-source-to-brief"');
      expect(surface).toContain('name="proof" value="fixture-signed-opaque-value"');
      expect(surface).toContain('name="sourceKey" value="fixture-canonical-source-key"');
      expect(surface).not.toMatch(/Arbitrary bill|untrusted\.example|policy-reader-body/u);
    }
    expect(surfaces[1]).toContain(date);
    expect(surfaces[1]).toContain(`lang="${language}"`);
    expect(surfaces[1]).toContain(billFeedOfficialUrl('45-1', 'c-42', language));
  });

  it('does not expose the reader controls on a direct reader URL when the reader is disabled', async () => {
    const html = await renderBill('en', false);
    expect(html.slice(0, html.indexOf('<dialog'))).toContain('Save to file');
    expect(html.slice(html.indexOf('<dialog'))).not.toContain('Save to file');
  });

  it('requires a writer, a proof, and brief permission for explicit bill selection', () => {
    const record = bill('en');
    const action = '/workspaces/example/files/wetlands';
    expect(editableFeedEvidenceActions(record, false, action, true)).toBeUndefined();
    expect(editableFeedEvidenceActions({ ...record, evidenceProof: undefined }, true, action, true)).toBeUndefined();
    expect(editableFeedEvidenceActions({ ...record, sourceKey: undefined }, true, action, true))
      .toMatchObject({ canSave: true, canAdd: false });
    expect(editableFeedEvidenceActions(record, true, action, false)).toMatchObject({ canSave: true, canAdd: false });
    expect(editableFeedEvidenceActions({ ...record, saved: true }, true, action, true))
      .toMatchObject({ canSave: false, canAdd: true, saved: true });
    for (const source of ['consultation', 'publication', 'gazette'] as const) {
      expect(editableFeedEvidenceActions({ ...record, source, saved: true }, true, action, true)).toBeUndefined();
    }
  });
});
