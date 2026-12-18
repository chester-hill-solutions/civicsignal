import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL } from '../src/corpora/consultations';
import { billFeedOfficialUrl, billFeedRecordKey, feedRecordSchema, buildFeedWeekChange, type FeedRecord } from '../src/web/policy-file-feed';
// @ts-expect-error Vitest transforms TSX; the root tooling config has JSX disabled.
import { editableFeedEvidenceActions, PolicyFileFeed } from '../services/home/app/policy-file-feed';
// @ts-expect-error Vitest transforms TSX; the root tooling config has JSX disabled.
import { PolicyFileEvidence } from '../services/home/app/policy-file-evidence';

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
    expect(actionPolicy).toContain("record.source === 'consultation' && Boolean(record.consultation)");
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

  it('withholds Hansard, committee and consultation bodies in reader surfaces', () => {
    expect(readerBuilder).toContain("record.source === 'hansard' || record.source === 'committee' || record.source === 'committee-report'");
    expect(readerBuilder).toContain("|| record.source === 'consultation'");
    expect(readerBuilder).toContain("contentState: isGazette || citeOnly ? 'metadata-only' : record.reader.contentState");
    expect(readerBuilder).toContain('body: isGazette || citeOnly ? null : (record.excerpt ?? null)');
    expect(readerBuilder).toContain('Hansard text is not stored here');
    expect(readerBuilder).toContain('committee text is not stored here');
    expect(readerBuilder).toContain('no description, outcome report, participation notice or submission is stored here');
    expect(readerBuilder).toContain('aucune description, aucun rapport de résultats, avis de participation ni mémoire n’est enregistré ici');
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
    for (const source of ['publication', 'gazette', 'funding', 'written-question'] as const) {
      expect(editableFeedEvidenceActions({ ...record, source, saved: true }, true, action, true)).toBeUndefined();
    }
    // Consultation proof actions require both the server proof and strict metadata; funding never qualifies.
    expect(editableFeedEvidenceActions({ ...record, source: 'consultation', saved: true }, true, action, true))
      .toBeUndefined();
    const consultationRecord = consultation('en');
    expect(editableFeedEvidenceActions(consultationRecord, false, action, true)).toBeUndefined();
    expect(editableFeedEvidenceActions({ ...consultationRecord, evidenceProof: undefined }, true, action, true))
      .toBeUndefined();
    expect(editableFeedEvidenceActions({ ...consultationRecord, sourceKey: undefined }, true, action, true))
      .toMatchObject({ canSave: true, canAdd: false });
    expect(editableFeedEvidenceActions(consultationRecord, true, action, false))
      .toMatchObject({ canSave: true, canAdd: false });
    expect(editableFeedEvidenceActions({ ...consultationRecord, saved: true }, true, action, true))
      .toMatchObject({ canSave: false, canAdd: true, saved: true });
    expect(editableFeedEvidenceActions({ ...consultationRecord, consultation: undefined }, true, action, true))
      .toBeUndefined();
    expect(editableFeedEvidenceActions({ ...consultationRecord, meta: { ...consultationRecord.meta, language: 'fr' } },
      true, action, true)).toBeDefined();
  });

  it('keeps consultation metadata out of proof-free rows and preserves EN/FR evidence copy', async () => {
    const consultationRecord = consultation('en');
    const path = '/workspaces/example/files/consultation';
    const renderConsultation = async (language: 'en' | 'fr', readerEnabled = true) => {
      const handler = createStaticHandler([{
        path,
        Component: () => createElement(PolicyFileFeed, {
          language, flagsEnabled: false, readerEnabled, setupHref: '/setup', canWrite: true, canBrief: true,
          lookupAvailable: false, briefReady: true, criteria: { question: '', termEn: 'accessibility', termFr: 'accessibilite' },
          feed: { rows: [consultationRecord], coverage: [], hasCriteria: true, hiddenExclusionCount: 0, comingUpKeys: [],
            checkedAt: null, dismissals: [], weekChange: buildFeedWeekChange([consultationRecord], []) },
        }),
      }]);
      const context = await handler.query(new Request(
        `https://civicsignal.test${path}?lang=${language}&reader=${encodeURIComponent(consultationRecord.recordKey)}`));
      if (context instanceof Response) throw new Error('Expected static feed route context');
      return renderToStaticMarkup(createElement(StaticRouterProvider, {
        router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
      }));
    };
    for (const language of ['en', 'fr'] as const) {
      const html = await renderConsultation(language);
      const surfaces = [html.slice(0, html.indexOf('<dialog')), html.slice(html.indexOf('<dialog'))];
      for (const surface of surfaces) {
        expect(surface).toContain(language === 'fr' ? 'Enregistrer dans le dossier' : 'Save to file');
        expect(surface).toContain(language === 'fr' ? 'Ajouter à la note de breffage' : 'Add to brief');
        expect(surface).toContain('name="proof" value="fixture-consultation-proof"');
        expect(surface).toContain('name="sourceKey" value="fixture-consultation-key"');
        expect(surface).not.toMatch(/SECRET_CONSULTATION|retained description|participation notice text/iu);
      }
      expect(surfaces[1]).toContain('Contains information licensed under the Open Government Licence – Canada.');
      expect(surfaces[1]).toContain('https://open.canada.ca/en/open-government-licence-canada');
      expect(surfaces[1]).toContain(CONSULTATION_DATASET_URL);
      expect(surfaces[1]).toContain(language === 'fr' ? 'Droits et attribution' : 'Rights and attribution');
      expect(surfaces[1]).toContain(language === 'fr'
        ? 'Métadonnées seulement — aucune description, aucun rapport de résultats, avis de participation ni mémoire n’est enregistré ici. Consultez l’avis officiel.'
        : 'Metadata only — no description, outcome report, participation notice or submission is stored here. Read the official notice.');
      expect(surfaces[1]).not.toContain('policy-reader-body');
    }
    const evidenceSource = readFileSync(new URL('../services/home/app/policy-file-evidence.tsx', import.meta.url), 'utf8');
    expect(evidenceSource).toContain("consultation: 'Consultations'");
    const renderEvidence = (language: 'en' | 'fr') => renderToStaticMarkup(createElement(PolicyFileEvidence, {
      language, canFind: false, destination: '/workspaces/example/files/consultation',
      evidence: [{
        source: 'consultation', sourceId: 'esdc-edsc_C-1235757', revisionId: 'a'.repeat(64),
        revisionBasis: 'metadata-fingerprint-v1', language, officialUrl: consultationRecord.meta.officialUrl!,
        sourceUrl: consultationRecord.meta.officialUrl!, citation: 'Consultation C-1235757 — Accessibility consultation',
        title: 'Accessibility consultation', kind: 'consultation', sourceDate: '2026-10-27', excerpt: null, anchors: null,
        attribution: CONSULTATION_ATTRIBUTIONS[language],
      }],
    }));
    const englishEvidence = renderEvidence('en');
    expect(englishEvidence).toContain('Consultations');
    expect(englishEvidence).toContain('Source: Consultations');
    expect(englishEvidence).toContain(CONSULTATION_ATTRIBUTIONS.en);
    expect(englishEvidence).not.toContain('Read saved excerpt');
    expect(englishEvidence).not.toContain('SECRET');
    const frenchEvidence = renderEvidence('fr');
    expect(frenchEvidence).toContain('Source: Consultations');
    expect(frenchEvidence).toContain('lang="fr"');
    expect(frenchEvidence).toContain(CONSULTATION_ATTRIBUTIONS.fr);
    expect(frenchEvidence).not.toContain('Lire l’extrait enregistré');
  });

  it('validates consultation feed metadata strictly at the shared feed schema boundary', () => {
    const record: FeedRecord = { ...consultation('en'), excerpt: undefined,
      reader: { path: '', contentState: 'metadata-only' } };
    expect(feedRecordSchema.safeParse(record).success).toBe(true);
    expect(feedRecordSchema.safeParse({ ...record, source: 'funding' }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...record, kind: 'funding' }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...record, excerpt: 'Forbidden consultation text' }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...record, reader: { path: '', contentState: 'excerpt' } }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...record, meta: { ...record.meta, officialUrl: CONSULTATION_DATASET_URL } }).success)
      .toBe(false);
    expect(feedRecordSchema.safeParse({ ...record, meta: { ...record.meta, language: 'fr' } }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...record, recordKey: 'consultation:forged:en' }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...record, consultation: { ...record.consultation, description: 'Description' } as never }).success)
      .toBe(false);
  });
});

function consultation(language: 'en' | 'fr'): FeedRecord {
  const metadata = {
    id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language,
    title: 'Accessibility consultation', issuer: 'Employment and Social Development Canada',
    statusCode: 'O', status: 'Open', startDate: '2026-10-27', endDate: '2027-01-29',
    officialUrl: 'https://www.canada.ca/en/consultation.html', sourceLinkKind: 'official' as const, sourceLinkGap: false,
    observedAt: '2026-11-24T12:00:00.000Z', revision: 1, firstObservedAt: '2026-10-27T12:00:00.000Z',
  };
  return {
    source: 'consultation', kind: 'consultation', recordKey: `consultation:esdc-edsc_C-1235757:${language}`,
    title: metadata.title, consultation: metadata,
    meta: {
      type: 'Consultation', subtype: 'Employment and Social Development Canada · Open',
      language, body: CONSULTATION_ATTRIBUTIONS[language], officialUrl: metadata.officialUrl,
      date: metadata.startDate, dateISO: metadata.startDate,
      deadline: metadata.endDate, deadlineState: 'stated', deadlineDateISO: metadata.endDate,
    },
    excerpt: 'SECRET_CONSULTATION retained description',
    reader: { path: '?reader=consultation', contentState: 'full' },
    matchReasons: ['term'], hiddenExclusionCount: 0, saved: false, tracked: false, flags: [],
    evidenceProof: 'fixture-consultation-proof', sourceKey: 'fixture-consultation-key',
  };
}
