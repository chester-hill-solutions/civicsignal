import { describe, expect, it } from 'vitest';
import { briefSourceKey } from '../src/web/brief-citation';
import { assemblePolicyBrief, policyBriefSourceKey, type BriefNote } from '../src/web/policy-brief';
import type { SavedPolicyEvidence } from '../src/web/policy-evidence.server';
import type { GazetteReference } from '../src/web/policy-gazette';
import type { CompletedProvisionCheck } from '../src/web/policy-watch';

const url = 'https://laws-lois.justice.gc.ca/eng/acts/C-6/section-8.html';
const source: SavedPolicyEvidence = {
  sourceId: 'act-eng-fixture', act: 'Canada Health Act', section: '8', language: 'en',
  citation: 'Canada Health Act, s. 8', sourceUrl: url, attribution: 'Justice Laws Website', excerpt: 'Selected excerpt.',
  observedAt: '2026-12-03T18:00:00Z', savedAt: 1796320800000, author: 'Avery',
};
const note: BriefNote = { id: 'n1', author: 'Avery', body: 'Check the publication dates.\nConfirm both editions.',
  sourceUrl: url, citation: 'Existing manual label' };

function brief(language: 'en' | 'fr', sources: readonly SavedPolicyEvidence[], notes: readonly BriefNote[]) {
  return assemblePolicyBrief({ title: 'Policy file', language, sources, notes });
}

describe('policy brief text', () => {
  it('preserves selected order, note text and author, and links only an exact URL to the first matching reference', () => {
    const priorSource = { ...source, sourceId: 'unmatched-source', citation: 'Canada Health Act, s. 9',
      sourceUrl: url.replace('section-8', 'section-9') };
    const alternate = { ...source, sourceId: 'second-citation', citation: 'Same URL, different citation' };
    const staff = { ...note, id: 'n2', author: 'Morgan', body: 'Check the figure independently.', sourceUrl: `${url}?ref=manual` };
    const result = brief('en', [priorSource, source, alternate], [note, staff]);
    expect(result.references).toEqual([
      { number: 1, source: priorSource }, { number: 2, source }, { number: 3, source: alternate },
    ]);
    expect(result.notes).toEqual([{ note, reference: 2 }, { note: staff, reference: null }]);
    expect(result.text).toBe([
      'Policy file', 'Notes', `[2] · Avery\n${note.body}`, `Staff analysis · Morgan\n${staff.body}`,
      'References', `[1] ${priorSource.citation}\nSource language · en\nIdentity basis · Legacy source ID (revision detail unavailable)\nAttribution · Justice Laws Website\nBounded source excerpt\nSelected excerpt.\n${priorSource.sourceUrl}`,
      `[2] ${source.citation}\nSource language · en\nIdentity basis · Legacy source ID (revision detail unavailable)\nAttribution · Justice Laws Website\nBounded source excerpt\nSelected excerpt.\n${source.sourceUrl}`,
      `[3] ${alternate.citation}\nSource language · en\nIdentity basis · Legacy source ID (revision detail unavailable)\nAttribution · Justice Laws Website\nBounded source excerpt\nSelected excerpt.\n${alternate.sourceUrl}`,
    ].join('\n\n'));
    expect(result.text).not.toContain(staff.sourceUrl);
    expect(result.text).not.toContain(note.citation);
  });

  it('labels an unattributed or unselected reference in French without adding a source or author', () => {
    const unmatched = { ...note, author: null, body: 'Vérifier les faits.', sourceUrl: url };
    const result = brief('fr', [], [unmatched]);
    expect(result.notes).toEqual([{ note: unmatched, reference: null }]);
    expect(result.references).toEqual([]);
    expect(result.text).toBe('Policy file\n\nNotes\n\nAnalyse du personnel\nVérifier les faits.');
  });

  it('renders the selection even with only sources and leaves empty selections as just the title', () => {
    const french = { ...source, language: 'fr' as const, citation: 'Loi canadienne sur la santé, art. 8',
      sourceUrl: 'https://laws-lois.justice.gc.ca/fra/lois/C-6/article-8.html' };
    expect(brief('fr', [french], []).text).toBe(`Policy file\n\nRéférences\n\n[1] ${french.citation}\nLangue source · fr\nBase d’identité · Ancien identifiant source (détail de révision indisponible)\nAttribution · Justice Laws Website\nExtrait source délimité\nSelected excerpt.\n${french.sourceUrl}`);
    expect(brief('en', [], [])).toEqual({ references: [], notes: [], provisionChecks: [], skeleton: { sections: [] }, text: 'Policy file' });
    expect(brief('en', [source], [{ ...note, sourceUrl: null }]).notes[0].reference).toBeNull();
  });

  it('includes an explicitly selected Gazette observation as dated metadata without treating it as evidence for an authored note', () => {
    const gazette: GazetteReference = { sourceId: 'gazette-entry', language: 'fr', citation: 'Correction à un règlement',
      sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html',
      gazette: { part: 'II', kind: 'corrected', publicationDate: '2026-04-22', observedAt: '2026-12-03T18:00:00Z' } };
    const result = assemblePolicyBrief({ title: 'Dossier', language: 'fr', sources: [gazette], notes: [{ ...note, sourceUrl: gazette.sourceUrl }] });
    expect(result.notes[0]?.reference).toBeNull();
    expect(result.text).toContain('Métadonnées de la Gazette du Canada · Partie II · Correction indiquée par le fil source · Publié 2026-04-22 · Observé 2026-12-03T18:00:00Z');
    expect(result.text).toContain(gazette.sourceUrl);
  });

  it('keys exact source revisions and labels metadata fingerprints as metadata, never as content revisions', () => {
    const first = { ...source, source: 'statute' as const, revisionId: 'metadata-a', revisionBasis: 'metadata-fingerprint-v1' as const };
    const second = { ...first, revisionId: 'metadata-b' };
    expect(JSON.parse(policyBriefSourceKey(first))).toEqual([
      'statute', source.sourceId, 'metadata-a', 'metadata-fingerprint-v1', 'en',
    ]);
    expect(policyBriefSourceKey(first)).not.toBe(policyBriefSourceKey(second));
    expect(brief('en', [first], []).text).toContain('Metadata fingerprint v1 (metadata only; not a content revision)');
  });

  it('exports only the selected completed checks and keeps their coverage distinct from staff analysis', () => {
    const check: CompletedProvisionCheck = { id: 'watch-fixture', sourceId: source.sourceId, language: source.language,
      citation: source.citation, sourceUrl: source.sourceUrl, followedAt: source.savedAt,
      lastCheck: { scope: { sourceId: source.sourceId, language: 'en' },
        recordedWindow: { since: '2026-11-26T18:00:00Z', until: '2026-12-03T18:00:00Z' },
        coverage: { status: 'observed-only', revision: '855cdfc6', asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45Z' },
        checkedAt: '2026-12-03T18:00:05Z', items: [] } };
    const options = { title: 'Policy file', language: 'en' as const, sources: [], notes: [note] };
    expect(assemblePolicyBrief(options).text).not.toContain('Provision checks');
    const quiet = assemblePolicyBrief({ ...options, checks: [check] });
    expect(quiet.notes[0]?.reference).toBeNull();
    expect(quiet.references).toEqual([]);
    expect(quiet.text).toContain('No matching changes were recorded in this published feed window.');
    expect(quiet.text).toContain('Corpus revision · 855cdfc6');
    expect(quiet.text).toContain('UTC');
    expect(quiet.text).toContain(url);

    const predates = { ...check, lastCheck: { ...check.lastCheck,
      coverage: { ...check.lastCheck.coverage, lastRunAt: '2026-11-16T12:00:00Z' } } };
    const late = assemblePolicyBrief({ ...options, language: 'fr', checks: [predates] });
    expect(late.text).toContain('La dernière publication est antérieure à cette période.');
    expect(late.text).not.toContain('Aucun changement correspondant');

    const changed = assemblePolicyBrief({ ...options, checks: [{ ...check, lastCheck: { ...check.lastCheck, items: [
      { id: 3, rowId: source.sourceId, change: 'changed', occurredAt: '2026-11-16', recordedAt: '2026-12-01T00:47:45Z', sourceUrl: url },
    ] } }] });
    expect(changed.text).toContain('Changed\nSource revision date');
    expect(changed.text).toContain('Recorded in feed');
    expect(changed.text).not.toContain('No matching changes');
  });

  it('renders skeleton sections with resolved citation numbers and leaves unresolved bullets unreferenced', () => {
    const key = briefSourceKey(source);
    const result = assemblePolicyBrief({ title: 'Policy file', language: 'en', sources: [source], notes: [],
      skeleton: { sections: [{ heading: 'Overview', bullets: [
        { text: 'First point', sourceKey: key },
        { text: 'Unresolved point', sourceKey: '[true,"missing","en"]' },
        { text: 'Plain point' },
      ] }] } });
    expect(result.skeleton.sections[0].bullets.map(bullet => bullet.reference)).toEqual([1, undefined, undefined]);
    expect(result.text).toContain('Overview');
    expect(result.text).toContain('- First point [1]');
    expect(result.text).toContain('- Unresolved point');
    expect(result.text).not.toContain('Unresolved point [');
  });
});
