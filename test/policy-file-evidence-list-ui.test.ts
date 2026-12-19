import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CONSULTATION_ATTRIBUTIONS } from '../src/corpora/consultations';
import type { PolicyEvidenceReference } from '../src/web/policy-source-evidence';
import type { ClipRecord } from '../src/web/policy-clips.server';
// @ts-expect-error -- Vitest transforms TSX; the tooling tsconfig leaves JSX disabled.
import { copy as evidenceCopy, filterEvidence, groupEvidence, parseEvidenceLanguageFilter, parseEvidenceTypeFilter, PolicyFileEvidence } from '../services/home/app/policy-file-evidence';
// @ts-expect-error -- Vitest transforms TSX; the tooling tsconfig leaves JSX disabled.
import { clipEvidenceCopy, clipMatchesLanguage, type ClipListState } from '../services/home/app/policy-file-clips';

const routeSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
const evidenceSource = readFileSync(new URL('../services/home/app/policy-file-evidence.tsx', import.meta.url), 'utf8');
const clipsSource = readFileSync(new URL('../services/home/app/policy-file-clips.tsx', import.meta.url), 'utf8');
const evidenceCss = readFileSync(new URL('../services/home/app/policy-evidence.css', import.meta.url), 'utf8');

const base = {
  revisionId: 'rev-1', revisionBasis: 'metadata-fingerprint-v1' as const,
  officialUrl: 'https://example.test/doc', sourceUrl: 'https://example.test/doc',
  citation: 'Citation', excerpt: null, anchors: null,
} satisfies Partial<PolicyEvidenceReference>;

const statute: PolicyEvidenceReference = {
  ...base, source: 'statute', sourceId: 'acts-en-1', language: 'en',
  title: 'Canada Health Act, s. 8', citation: 'Canada Health Act, s. 8', act: 'Canada Health Act', section: '8',
  kind: 'Section', officialUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-6/section-8.html',
  revisionId: 'rev-statute-1', revisionBasis: 'source-native-revision-id',
  excerpt: 'Bounded statutory excerpt.', attribution: 'Justice Laws Website',
  savedAt: Date.parse('2026-12-07T21:30:00Z'), author: 'Analyst', sourceDate: '2025-01-01',
};
const gazette: PolicyEvidenceReference = {
  ...base, source: 'gazette', sourceId: 'gaz-event-1', language: 'fr',
  title: 'Règlement sur les milieux humides', citation: 'Gazette du Canada, Partie II',
  kind: 'added', officialUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-12-01/html/sor-dors1-fra.html',
  revisionId: 'gaz-rev-2', revisionBasis: 'metadata-fingerprint-v1',
  gazette: { part: 'II', kind: 'added', publicationDate: '2026-12-01', observedAt: '2026-12-02T00:00:00.000Z' },
  excerpt: 'Extrait de la Gazette.', attribution: 'Gazette du Canada',
  savedAt: Date.parse('2026-12-06T15:00:00Z'), author: 'Analyste',
};
const committee: PolicyEvidenceReference = {
  ...base, source: 'committee', sourceId: 'house-envi-123', language: 'en',
  title: 'ENVI meeting 123', citation: 'ENVI meeting 123', kind: 'meeting',
  officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/ENVI/meeting-123',
  revisionId: 'committee-rev-1', revisionBasis: 'metadata-fingerprint-v1',
  attribution: 'House of Commons', savedAt: Date.parse('2026-12-05T12:00:00Z'),
};
const hansard: PolicyEvidenceReference = {
  ...base, source: 'hansard', sourceId: 'hansard-45-1-1', language: 'en',
  title: 'House of Commons debate', citation: 'Hansard, 45-1', kind: 'speech',
  officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-1/hansard',
  revisionId: 'hansard-rev-1', revisionBasis: 'source-native-digest',
  excerpt: 'Spoken excerpt.', attribution: 'House of Commons', savedAt: Date.parse('2026-12-04T12:00:00Z'),
};
const bill: PolicyEvidenceReference = {
  ...base, source: 'bill', sourceId: '45-1/c-42', language: 'fr',
  title: 'Loi sur les milieux humides', citation: 'Projet de loi C-42 (45-1)',
  officialUrl: 'https://www.parl.ca/legisinfo/fr/projet-de-loi/45-1/c-42',
  revisionId: 'bill-rev-1', revisionBasis: 'metadata-fingerprint-v1',
  excerpt: 'FORBIDDEN_BILL_EXCERPT', sourceDate: '2026-12-01',
};
const consultation: PolicyEvidenceReference = {
  ...base, source: 'consultation', sourceId: 'esdc-edsc_C-1235757', language: 'en',
  title: 'Accessibility consultation', citation: 'Consultation C-1235757 — Accessibility consultation',
  kind: 'consultation', officialUrl: 'https://www.canada.ca/en/consultation.html',
  revisionId: 'consultation-rev-1', revisionBasis: 'metadata-fingerprint-v1',
  excerpt: 'FORBIDDEN_CONSULTATION_EXCERPT', sourceDate: '2026-10-27',
  attribution: CONSULTATION_ATTRIBUTIONS.en, savedAt: Date.parse('2026-12-03T12:00:00Z'), author: 'Analyst',
};
const citedClipEvidence: PolicyEvidenceReference = {
  ...base, source: 'statute', sourceId: 'parlvu:clip:clip-9', language: 'en',
  title: 'HoC Sitting No. 180', citation: 'ParlVu - HoC Sitting No. 180 - 2026-12-07 - 00:00:01-00:01:05 - unofficial transcript',
  act: 'HoC Sitting No. 180', section: '00:00:01-00:01:05', kind: 'Clip',
  officialUrl: 'https://parlavu.parl.gc.ca/en/player?stream=floor',
  revisionId: 'clip-rev-1', revisionBasis: 'metadata-fingerprint-v1',
  excerpt: 'Unofficial transcript excerpt.', attribution: 'House of Commons - unofficial transcript',
  corpusId: 'parlvu-hoc', savedAt: Date.parse('2026-12-07T22:00:00Z'),
} as PolicyEvidenceReference & { corpusId: string };
const allSources = [statute, gazette, committee, hansard, bill, consultation];

const clip: ClipRecord = {
  id: 'clip-1', sessionKey: '46229:2026-12-07', channel: 'HoC Sitting No. 180',
  officialUrl: 'https://parlavu.parl.gc.ca/en/player?stream=floor', inMs: 1000, outMs: 65_000,
  clockSource: 'stream', asrOffsetMs: 0, note: null, author: 'Analyst',
  createdAt: Date.parse('2026-12-07T21:30:00Z'), asrModel: null, asrVersion: null,
  confidenceFlag: null, transcriptAvailable: true, officialRecordUrl: 'https://www.ourcommons.ca/hansard/1',
  excerpts: [{ id: 'excerpt-1', language: 'fr', track: 'fl', startMs: 1000, endMs: 65_000,
    text: 'Texte de l’extrait', asrModel: null, asrVersion: null, confidenceFlag: null }],
};

type EvidenceFixture = PolicyEvidenceReference & { watchId?: string | null; corpusId?: string | null };

type EvidenceProps = {
  language: 'en' | 'fr';
  evidence: EvidenceFixture[];
  canFind?: boolean;
  onCite?: (fields: { citation: string; sourceUrl: string }) => void;
  clips?: Promise<ClipListState> | null;
  canWriteClips?: boolean;
  canCiteClipsToBrief?: boolean;
  initialTypeFilter?: 'all' | 'statute' | 'gazette' | 'committee' | 'hansard' | 'bill' | 'consultation' | 'clip';
  initialLanguageFilter?: 'all' | 'en' | 'fr';
};

async function renderEvidence(language: 'en' | 'fr', props: Omit<EvidenceProps, 'language'>) {
  const path = '/workspaces/ws/files/f';
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(PolicyFileEvidence as never, {
      language, destination: language === 'fr' ? `${path}?lang=fr` : path, canFind: false, ...props,
    } as never),
  }]);
  const context = await handler.query(new Request(`https://civicsignal.test${path}?lang=${language}`));
  if (context instanceof Response) throw new Error('Expected static evidence route context');
  const stream = await renderToReadableStream(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
  await stream.allReady;
  // React separates adjacent text nodes with comment markers; keep assertions on rendered copy.
  return (await new Response(stream).text()).replaceAll('<!-- -->', '');
}

describe('unified saved evidence list', () => {
  it('groups every saved evidence family with source, citation link, revision, language and saved metadata', async () => {
    for (const language of ['en', 'fr'] as const) {
      const html = await renderEvidence(language, { evidence: [...allSources, citedClipEvidence], onCite: () => undefined });
      const t = evidenceCopy[language];
      const headings = [t.statute, t.gazette, t.committee, t.hansard, t.bill, t.consultation];
      let last = -1;
      for (const heading of headings) {
        const index = html.indexOf(heading);
        expect(index, `${language} heading ${heading}`).toBeGreaterThan(last);
        last = index;
      }
      expect(html).toContain('id="policy-file-evidence"');
      expect(html).toContain('aria-labelledby="policy-evidence-title"');
      expect(html).toContain('data-evidence-filters="true"');
      expect(html).toContain(`<legend>${t.filterLabel}</legend>`);
      expect(html).toContain(t.filterType);
      expect(html).toContain(t.filterLanguage);
      expect(html).toContain('name="evidenceType"');
      expect(html).toContain('name="evidenceLang"');
      for (const source of allSources) {
        expect(html).toContain(source.title ?? '');
        expect(html).toContain(source.officialUrl);
        expect(html).toContain(source.revisionId);
        expect(html).toContain(`lang="${source.language}"`);
      }
      expect(html).toContain('data-evidence-group="statute"');
      expect(html).toContain('data-evidence-group="gazette"');
      expect(html).toContain('data-evidence-group="committee"');
      expect(html).toContain('data-evidence-group="hansard"');
      expect(html).toContain('data-evidence-group="bill"');
      expect(html).toContain('data-evidence-group="consultation"');
      expect(html).toContain(language === 'fr' ? 'Enregistré par Analyst' : 'Saved by Analyst');
      expect(html).toContain('<time dateTime="2026-12-07T21:30:00.000Z">');
      expect(html).toContain('data-evidence-revision-basis');
      expect(html).toContain('<details class="policy-evidence-details">');
      expect(html).toContain(`<summary>${t.details}</summary>`);
      expect(html).toContain(language === 'fr' ? 'Identifiant de révision natif à la source' : 'Source-native revision ID');
      expect(html).toContain(language === 'fr'
        ? 'Empreinte de métadonnées v1 (métadonnées seulement; pas une révision du contenu)'
        : 'Metadata fingerprint v1 (metadata only; not a content revision)');
    }
    const french = await renderEvidence('fr', { evidence: [statute] });
    expect(french).toContain('Identifiant de révision natif à la source');
    expect(french).toContain('Enregistré par');
    expect(french).toContain('Législation fédérale');
  });

  it('keeps consultation and bill metadata-only while showing excerpts for other saved sources', async () => {
    const html = await renderEvidence('en', { evidence: allSources });
    expect(html).not.toContain('FORBIDDEN_CONSULTATION_EXCERPT');
    expect(html).not.toContain('FORBIDDEN_BILL_EXCERPT');
    expect(html.match(/Read saved excerpt/g)).toHaveLength(3);
    expect(html).toContain('Bounded statutory excerpt.');
    expect(html).toContain('Extrait de la Gazette.');
    expect(html).toContain('Spoken excerpt.');
    expect(html).toContain(CONSULTATION_ATTRIBUTIONS.en);
    expect(html).toContain('Consultations');
  });

  it('keeps statute follow and cite controls wired, and shows parlvu range and caveat', async () => {
    const html = await renderEvidence('en', { evidence: [statute, citedClipEvidence], onCite: () => undefined });
    expect(html).toContain('name="intent" value="follow"');
    expect(html).toContain('name="sourceId" value="acts-en-1"');
    expect(html).toContain('name="language" value="en"');
    expect(html).toContain('Follow provision');
    expect(html).toContain('Use citation in note');
    expect(html).toContain('ParlVu source');
    expect(html).toContain('Time range');
    expect(html).toContain('00:00:01-00:01:05');
    expect(html).toContain('Transcript may contain errors. It is not the official record.');
    const followed = await renderEvidence('en', {
      evidence: [{ ...statute, watchId: 'watch-1' }],
    });
    expect(followed).toContain('Following');
  });

  it('filters typed evidence by source and language and groups by source type', () => {
    expect(parseEvidenceTypeFilter('gazette')).toBe('gazette');
    expect(parseEvidenceTypeFilter('clip')).toBe('clip');
    expect(parseEvidenceTypeFilter('nonsense')).toBe('all');
    expect(parseEvidenceLanguageFilter('fr')).toBe('fr');
    expect(parseEvidenceLanguageFilter('de')).toBe('all');
    expect(filterEvidence(allSources, 'statute', 'all').map((item: PolicyEvidenceReference) => item.sourceId)).toEqual(['acts-en-1']);
    expect(filterEvidence(allSources, 'all', 'fr').map((item: PolicyEvidenceReference) => item.sourceId)).toEqual(['gaz-event-1', '45-1/c-42']);
    expect(filterEvidence(allSources, 'committee', 'fr')).toEqual([]);
    expect(filterEvidence(allSources, 'clip', 'all')).toEqual([]);
    expect(groupEvidence(allSources).map((group: { source: string; items: unknown[] }) => [group.source, group.items.length])).toEqual([
      ['statute', 1], ['gazette', 1], ['committee', 1], ['hansard', 1], ['bill', 1], ['consultation', 1],
    ]);
  });

  it('renders filtered results, filtered-empty and true-empty copy truthfully in EN and FR', async () => {
    const filtered = await renderEvidence('en', {
      evidence: allSources, initialTypeFilter: 'committee', initialLanguageFilter: 'en',
    });
    expect(filtered).toContain('ENVI meeting 123');
    expect(filtered).not.toContain('Règlement sur les milieux humides');
    expect(filtered).toContain('Clear filters');
    expect(filtered).toContain('role="status">Showing 1 of 6 saved sources');
    expect(filtered).not.toContain(evidenceCopy.en.filteredEmpty);

    const emptyMatch = await renderEvidence('en', {
      evidence: allSources, initialTypeFilter: 'committee', initialLanguageFilter: 'fr',
    });
    expect(emptyMatch).toContain(evidenceCopy.en.filteredEmpty);
    expect(emptyMatch).toContain('Showing 0 of 6 saved sources');
    expect(emptyMatch).toContain('Clear filters');
    expect(emptyMatch).not.toContain('No evidence saved yet.');

    const frenchEmptyMatch = await renderEvidence('fr', {
      evidence: allSources, initialTypeFilter: 'committee', initialLanguageFilter: 'fr',
    });
    expect(frenchEmptyMatch).toContain(evidenceCopy.fr.filteredEmpty);
    expect(frenchEmptyMatch).toContain('Effacer les filtres');
    expect(frenchEmptyMatch).toContain('Affichage de 0 sources enregistrées sur 6');

    const trueEmpty = await renderEvidence('en', { evidence: [], canFind: true });
    expect(trueEmpty).toContain(evidenceCopy.en.empty);
    expect(trueEmpty).not.toContain(evidenceCopy.en.filteredEmpty);
    expect(trueEmpty).not.toContain('data-evidence-filters');
    const readEmpty = await renderEvidence('fr', { evidence: [], canFind: false });
    expect(readEmpty).toContain(evidenceCopy.fr.readEmpty);
  });

  it('integrates streamed saved clips inside the evidence landmark with matching filters and actions', async () => {
    const html = await renderEvidence('en', {
      evidence: [statute], clips: Promise.resolve({ state: 'ok', clips: [clip] }), canWriteClips: true,
    });
    expect(html).toContain('data-evidence-group="clip"');
    expect(html).toContain('Saved clips');
    expect(html).toContain('option value="clip"');
    expect(html).toContain('HoC Sitting No. 180');
    expect(html).toContain('00:00:01-00:01:05');
    expect(html).toContain('lang="fr"');
    expect(html).toContain('Texte de l’extrait');
    expect(html).toContain('Machine transcript excerpt — unofficial. Verify against the official record before quoting.');
    expect(html).toContain('name="intent" value="cite-clip"');
    expect(html).toContain('name="intent" value="cite-clip-to-brief"');
    expect(html).toContain('name="clipId" value="clip-1"');
    expect(html).toContain('name="language" value="fr"');
    expect(html).toContain('Copy citation');
    expect(html).toContain('Cite this clip');
    expect(html).toContain('Cite and add to brief');
    expect(html).not.toMatch(/name="(?:citation|excerpt|title|sourceUrl|officialUrl)"/u);
    expect(html.indexOf('id="policy-file-evidence"')).toBeLessThan(html.indexOf('data-evidence-group="clip"'));
    expect(html.indexOf('data-evidence-group="clip"')).toBeLessThan(html.indexOf('id="evidence-finder"') === -1 ? html.length : html.indexOf('id="evidence-finder"'));
  });

  it('filters clips by language and source type without losing honest streaming states', async () => {
    const baseProps = { evidence: [statute], canWriteClips: true };
    const englishOnly = await renderEvidence('en', {
      ...baseProps, clips: Promise.resolve({ state: 'ok', clips: [clip] }), initialLanguageFilter: 'en',
    });
    expect(englishOnly).toContain(clipEvidenceCopy.en.filteredEmpty);
    expect(englishOnly).not.toContain('Texte de l’extrait');

    const clipOnly = await renderEvidence('en', {
      evidence: allSources, clips: Promise.resolve({ state: 'ok', clips: [clip] }),
      initialTypeFilter: 'clip', canWriteClips: true,
    });
    expect(clipOnly).toContain('Texte de l’extrait');
    expect(clipOnly).not.toContain('Canada Health Act, s. 8');
    expect(clipOnly).not.toContain(evidenceCopy.en.filteredEmpty);

    const excluded = await renderEvidence('en', {
      evidence: [], clips: Promise.resolve({ state: 'ok', clips: [clip] }), initialTypeFilter: 'statute',
    });
    expect(excluded).toContain(evidenceCopy.en.filteredEmpty);
    expect(excluded).not.toContain('Texte de l’extrait');

    const unavailable = await renderEvidence('en', {
      evidence: [], clips: Promise.resolve({ state: 'unavailable' }),
    });
    expect(unavailable).toContain('Clips are unavailable right now.');
    expect(unavailable).toContain('role="alert"');
    expect(unavailable).not.toContain('No evidence saved yet.');

    const emptyOverall = await renderEvidence('en', {
      evidence: [], canFind: true, clips: Promise.resolve({ state: 'ok', clips: [] }),
    });
    expect(emptyOverall).toContain('No evidence saved yet. Search for a federal provision or save a supported source from its feed row.');
    expect(emptyOverall).not.toContain('No clips yet.');

    const emptyWithSources = await renderEvidence('en', {
      evidence: [statute], clips: Promise.resolve({ state: 'ok', clips: [] }),
    });
    expect(emptyWithSources).toContain('No clips yet.');
    expect(emptyWithSources).toContain('Canada Health Act, s. 8');
  });

  it('keeps clip language matching and embedded clip copy in EN/FR parity', () => {
    expect(clipMatchesLanguage(clip, 'all')).toBe(true);
    expect(clipMatchesLanguage(clip, 'fr')).toBe(true);
    expect(clipMatchesLanguage(clip, 'en')).toBe(false);
    expect(Object.keys(clipEvidenceCopy.fr).sort()).toEqual(Object.keys(clipEvidenceCopy.en).sort());
    expect(Object.keys(evidenceCopy.fr).sort()).toEqual(Object.keys(evidenceCopy.en).sort());
    for (const language of ['en', 'fr'] as const) {
      for (const [key, value] of Object.entries(evidenceCopy[language] as Record<string, unknown>)) {
        if (typeof value === 'function') expect((value as (a: number, b: number) => string)(1, 2), `${language}.${key}`).not.toBe('');
        else expect(String(value).trim(), `${language}.${key}`).not.toBe('');
      }
      for (const [key, value] of Object.entries(clipEvidenceCopy[language] as Record<string, unknown>)) {
        expect(String(value).trim(), `${language}.${key}`).not.toBe('');
      }
    }
  });

  it('keeps notes separate and route streaming, URL filters and scoped CSS wired', () => {
    expect(routeSource).toContain("import '../policy-evidence.css';");
    expect(routeSource).toContain('<PolicyNotes');
    expect(routeSource).toContain('id="policy-file-notes"');
    expect(evidenceSource).not.toContain('PolicyNotes');
    expect(routeSource).toContain('const clips = clipReader');
    expect(routeSource).toContain('clipReader.listClips(');
    expect(routeSource).not.toContain('await clipReader.listClips');
    expect(routeSource).toContain('clips={clips}');
    expect(routeSource).toContain('canWriteClips={workspace.canWritePolicy}');
    expect(routeSource).toContain('canCiteClipsToBrief={canCiteToBrief}');
    expect(routeSource).toContain("parseEvidenceTypeFilter(evidenceSearch.get('evidenceType'))");
    expect(routeSource).toContain("parseEvidenceLanguageFilter(evidenceSearch.get('evidenceLang'))");
    expect(routeSource).toContain('window.history.replaceState');
    expect(routeSource).not.toContain('<PolicyFileClips');
    expect(clipsSource).toContain('fallback={<p className="muted" role="status">{t.loading}</p>}');
    expect(clipsSource).toContain('errorElement={<p className="muted" role="alert">{t.unavailable}</p>}');
    expect(evidenceCss).toContain('[data-evidence-filters]');
    expect(evidenceCss).toContain('[data-evidence-filter]');
    expect(evidenceCss).toContain('min-block-size: 44px');
    expect(evidenceCss).toContain(':focus-visible');
    expect(evidenceCss).toContain('overflow-wrap: anywhere');
    expect(evidenceCss).toContain('@media (max-width: 22rem)');
    expect(evidenceCss).toContain('@media (forced-colors: active)');
    expect(evidenceCss).toContain("[data-evidence-group='clip']");
    expect(evidenceCss).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('makes no all-clear, hosted or legal-effect claims in evidence or clip copy', () => {
    const copyValues: string[] = [];
    for (const language of ['en', 'fr'] as const) {
      for (const value of Object.values(evidenceCopy[language] as Record<string, unknown>)) {
        if (typeof value === 'string') copyValues.push(value);
        else if (typeof value === 'function') copyValues.push((value as (a: number, b: number) => string)(1, 2));
      }
      for (const value of Object.values(clipEvidenceCopy[language] as Record<string, unknown>)) {
        copyValues.push(String(value));
      }
    }
    expect(copyValues.join(' ')).not.toMatch(/all[- ]clear|hosted|legally effective|legal effect/iu);
  });
});
