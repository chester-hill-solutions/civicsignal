import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assemblePolicyBrief, policyBriefCheckKey, policyBriefSourceKey } from '../src/web/policy-brief';
import type { CompletedProvisionCheck } from '../src/web/policy-watch';
// @ts-expect-error The tooling tsconfig omits JSX; Vitest transforms this route module.
import { consumeAddFromLocation, initialBriefSelection, initialRevisionSkeleton } from '../services/home/app/routes/policy-brief';

const source = { source: 'statute' as const, sourceId: 'statute-source', revisionId: 'statute-revision-1',
  revisionBasis: 'source-native-revision-id' as const, language: 'en' as const, citation: 'Consumer Regulations, s. 4',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/regulations/example/section-4.html',
  officialUrl: 'https://laws-lois.justice.gc.ca/eng/regulations/example/section-4.html', attribution: 'Justice Canada',
  excerpt: null, anchors: null };
const laterSource = { ...source, revisionId: 'statute-revision-2', citation: 'Consumer Regulations, s. 4 (revised)' };
const committee = { source: 'committee' as const, sourceId: 'committee-record', revisionId: 'committee-revision-1',
  revisionBasis: 'source-native-revision-id' as const, language: 'fr' as const, citation: 'Étude du comité',
  sourceUrl: 'https://www.ourcommons.ca/committees/example', officialUrl: 'https://www.ourcommons.ca/committees/example',
  attribution: 'Chambre des communes', excerpt: null, anchors: null };
const hansard = { source: 'hansard' as const, sourceId: 'hansard-record', revisionId: 'hansard-revision-1',
  revisionBasis: 'metadata-fingerprint-v1' as const, language: 'en' as const, citation: 'House Debates, p. 123',
  sourceUrl: 'https://www.ourcommons.ca/DocumentViewer/en/44-1/house/sitting-1/hansard',
  officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/44-1/house/sitting-1/hansard',
  attribution: 'House of Commons', excerpt: null, anchors: null };
const gazette = { source: 'gazette' as const, sourceId: 'gazette-record', revisionId: 'gazette-revision-1',
  revisionBasis: 'source-feed-metadata-fingerprint-v1' as const, language: 'fr' as const,
  citation: 'Modification du règlement', sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html',
  officialUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html', attribution: 'Gazette du Canada',
  excerpt: null, anchors: null,
  gazette: { part: 'II' as const, kind: 'corrected' as const, publicationDate: '2026-04-22', observedAt: '2026-12-03T18:00:00Z' } };
const note = { id: '291b7241-2298-4be0-a9cf-e5d51939815b', author: 'Analyst', body: 'Snapshot note.', sourceUrl: null, citation: null };
const laterNote = { ...note, id: '54ee84b4-6bfd-4797-a7c4-7f6bd885c75c', body: 'Later note.' };

function completedCheck(id: string, checkedAt: string): CompletedProvisionCheck {
  return { id, sourceId: source.sourceId, language: source.language, citation: source.citation, sourceUrl: source.sourceUrl,
    followedAt: 1796320800000, lastCheck: {
    scope: { sourceId: source.sourceId, language: 'en' },
    recordedWindow: { since: '2026-11-26T18:00:00Z', until: '2026-12-03T18:00:00Z' },
    coverage: { status: 'observed-only', revision: '855cdfc6', asOf: '2026-12-01', lastRunAt: '2026-12-02T18:00:00Z' },
    checkedAt, items: [],
  } };
}

const check = completedCheck('46f1fa12-ec1d-4c52-81fb-f790f59af509', '2026-12-03T18:00:01Z');
const laterCheck = completedCheck('3ef5dc36-bdfb-4b54-a176-d3de88a19f75', '2026-12-10T18:00:01Z');

describe('policy brief selection defaults', () => {
  it('keeps new drafts empty even when the file already has saved evidence, notes, and checks', () => {
    const selection = initialBriefSelection({ sources: [source, laterSource, committee, hansard], gazette: [gazette], notes: [note, laterNote],
      checks: [check, laterCheck], snapshot: null });

    expect(selection).toEqual({ sourceKeys: [], noteIds: [], checkKeys: [] });
  });

  it('preselects only the saved snapshot identities, not later file evidence', () => {
    const snapshot = assemblePolicyBrief({ title: 'Snapshot title', language: 'en', sources: [source, committee, gazette], notes: [note], checks: [check] });
    const selection = initialBriefSelection({ sources: [source, laterSource, committee, hansard], gazette: [gazette], notes: [note, laterNote],
      checks: [check, laterCheck], snapshot });

    expect(selection.sourceKeys).toEqual([policyBriefSourceKey(source), policyBriefSourceKey(committee), policyBriefSourceKey(gazette)]);
    expect(selection.noteIds).toEqual([note.id]);
    expect(selection.checkKeys).toEqual([policyBriefCheckKey(check)]);
    expect(selection.sourceKeys).not.toContain(policyBriefSourceKey(laterSource));
    expect(selection.sourceKeys).not.toContain(policyBriefSourceKey(hansard));
    expect(selection.noteIds).not.toContain(laterNote.id);
    expect(selection.checkKeys).not.toContain(policyBriefCheckKey(laterCheck));
  });

  it('does not preselect changed notes or results even when their IDs still match', () => {
    const snapshot = assemblePolicyBrief({ title: 'Snapshot title', language: 'en', sources: [source], notes: [note], checks: [check] });
    expect(initialBriefSelection({ sources: [source], gazette: [], notes: [{ ...note, body: 'Different note' }],
      checks: [{ ...check, lastCheck: { ...check.lastCheck, coverage: { ...check.lastCheck.coverage, revision: 'later' } } }],
      snapshot })).toEqual({ sourceKeys: [policyBriefSourceKey(source)], noteIds: [], checkKeys: [] });
  });

  it('prefills schema-valid skeleton text and exact keys, never obsolete reference numbers or replacement citations', () => {
    const skeleton = { sections: [{ heading: 'Original heading',
      bullets: [{ text: 'Original bullet', sourceKey: policyBriefSourceKey(source), reference: 9 }] }] };
    expect(initialRevisionSkeleton(skeleton, [policyBriefSourceKey(source)])).toEqual({
      sections: [{ heading: 'Original heading', bullets: [{ text: 'Original bullet', sourceKey: policyBriefSourceKey(source) }] }],
    });
    expect(initialRevisionSkeleton(skeleton, [policyBriefSourceKey(laterSource)])).toBeUndefined();
    expect(initialRevisionSkeleton({ sections: [{ heading: '', bullets: [] }] }, [])).toBeUndefined();
  });

  it('selects exactly one explicitly added canonical source identity on a new brief', () => {
    const selection = initialBriefSelection({ sources: [source, laterSource, committee, hansard], gazette: [gazette],
      notes: [note, laterNote], checks: [check, laterCheck], snapshot: null,
      addSourceKey: policyBriefSourceKey(hansard) });

    expect(selection).toEqual({ sourceKeys: [policyBriefSourceKey(hansard)], noteIds: [], checkKeys: [] });
  });

  it('unions one explicit Add identity with only the saved snapshot selection', () => {
    const snapshot = assemblePolicyBrief({ title: 'Snapshot title', language: 'en', sources: [source, committee],
      notes: [note], checks: [check] });
    const selection = initialBriefSelection({ sources: [source, laterSource, committee, hansard], gazette: [gazette],
      notes: [note, laterNote], checks: [check, laterCheck], snapshot, addSourceKey: policyBriefSourceKey(gazette) });

    expect(selection.sourceKeys).toEqual([policyBriefSourceKey(source), policyBriefSourceKey(committee), policyBriefSourceKey(gazette)]);
    expect(selection.noteIds).toEqual([note.id]);
    expect(selection.checkKeys).toEqual([policyBriefCheckKey(check)]);
    expect(selection.sourceKeys).not.toContain(policyBriefSourceKey(laterSource));
    expect(selection.sourceKeys).not.toContain(policyBriefSourceKey(hansard));
  });

  it('consumes Add with replace semantics so a refresh cannot restore a deselected item', () => {
    const snapshot = assemblePolicyBrief({ title: 'Snapshot title', language: 'fr', sources: [source], notes: [note] });
    const addSourceKey = policyBriefSourceKey(gazette);
    const initial = initialBriefSelection({ sources: [source], gazette: [gazette], notes: [note], checks: [], snapshot, addSourceKey });
    const destination = consumeAddFromLocation({ pathname: '/workspaces/w/files/f/brief',
      search: `?lang=fr&revision=saved-id&filter=recent&add=${encodeURIComponent(addSourceKey)}`, hash: '#brief-preview' });
    const refreshed = initialBriefSelection({ sources: [source], gazette: [gazette], notes: [note], checks: [], snapshot, addSourceKey: null });
    const refreshedUrl = new URL(destination!, 'https://civicsignal.example');

    expect(initial.sourceKeys).toEqual([policyBriefSourceKey(source), addSourceKey]);
    expect(initial.noteIds).toEqual([note.id]);
    expect(refreshedUrl.searchParams.get('lang')).toBe('fr');
    expect(refreshedUrl.searchParams.get('revision')).toBe('saved-id');
    expect(refreshedUrl.searchParams.get('filter')).toBe('recent');
    expect(refreshedUrl.searchParams.has('add')).toBe(false);
    expect(refreshedUrl.hash).toBe('#brief-preview');
    expect(refreshed.sourceKeys).toEqual([policyBriefSourceKey(source)]);
    expect(refreshed.sourceKeys).not.toContain(addSourceKey);

    const route = readFileSync(new URL('../services/home/app/routes/policy-brief.tsx', import.meta.url), 'utf8');
    expect(route).toContain('navigate(destination, { replace: true, preventScrollReset: true })');
    expect(route).toContain('key={JSON.stringify([loaderData.workspaceId, loaderData.file.id, loaderData.revision?.id ?? null])}');
  });

  it('maps an unversioned snapshot only to a matching legacy record, never to a native revision', () => {
    const legacySource = { sourceId: source.sourceId, language: source.language, citation: source.citation, sourceUrl: source.sourceUrl };
    const projectedLegacy = { ...source, revisionId: 'legacy-fingerprint', revisionBasis: 'legacy-metadata-fingerprint-v1' as const };
    const snapshot = assemblePolicyBrief({ title: 'Legacy snapshot', language: 'en', sources: [legacySource], notes: [] });
    const selection = initialBriefSelection({ sources: [source, projectedLegacy], gazette: [], notes: [], checks: [], snapshot });

    expect(selection.sourceKeys).toEqual([policyBriefSourceKey(projectedLegacy)]);
    expect(initialBriefSelection({ sources: [source], gazette: [], notes: [], checks: [], snapshot }).sourceKeys).toEqual([]);
  });

  it('maps legacy Gazette snapshots only to the same unlinked opaque reference identity', () => {
    const opaqueKey = 'old-opaque-gazette-key';
    const legacyGazette = { ...gazette, sourceId: opaqueKey, revisionId: 'legacy-gazette-fingerprint',
      revisionBasis: 'legacy-opaque-gazette-key-metadata-fingerprint-v1' as const };
    const legacySnapshotSource = { sourceId: opaqueKey, language: legacyGazette.language, citation: legacyGazette.citation,
      sourceUrl: legacyGazette.sourceUrl, gazette: legacyGazette.gazette };
    const snapshot = assemblePolicyBrief({ title: 'Legacy Gazette snapshot', language: 'fr', sources: [legacySnapshotSource], notes: [] });
    const matching = initialBriefSelection({ sources: [], gazette: [legacyGazette], notes: [], checks: [], snapshot });
    const differentOpaqueKey = initialBriefSelection({ sources: [],
      gazette: [{ ...legacyGazette, sourceId: 'another-opaque-key' }], notes: [], checks: [], snapshot });
    const eventBacked = { ...legacyGazette, revisionId: 'feed-fingerprint', revisionBasis: 'source-feed-metadata-fingerprint-v1' as const,
      sourceEvent: { position: 7, nativeId: 'native-event-id', metadataFingerprint: 'feed-fingerprint', eventKind: 'corrected' as const } };
    const eventOnly = initialBriefSelection({ sources: [], gazette: [eventBacked], notes: [], checks: [], snapshot });

    expect(matching.sourceKeys).toEqual([policyBriefSourceKey(legacyGazette)]);
    expect(differentOpaqueKey.sourceKeys).toEqual([]);
    expect(eventOnly.sourceKeys).toEqual([]);
  });

  it('derives revision mode from a server-resolved saved-brief id, never source arrays in the URL', () => {
    const route = readFileSync(new URL('../services/home/app/routes/policy-brief.tsx', import.meta.url), 'utf8');

    expect(route).toContain("url.searchParams.getAll('revision')");
    expect(route).toContain('savedBriefs.read({ ...actor, briefId: revisionBriefId })');
    expect(route).toContain("url.searchParams.getAll('add')");
    expect(route).toContain('if (addKeys.length > 1) throw new Response(null, { status: 400, headers });');
    expect(route).toContain('savedBriefs.resolveAddToBrief(actor, requestedAddKey)');
    expect(route).toContain('files.typedEvidence(actor)');
    expect(route).toContain('createPolicyGazette(database).typedReferences(actor)');
    expect(route).toContain('snapshot: revision?.snapshot ?? null');
    expect(route).toContain('addSourceKey');
    expect(route).toContain("if (addSourceKey !== null && !availableSourceKeys.has(addSourceKey)) throw new PolicyFileError('not-found')");
    expect(route).toContain('requestedAddKey !== null && error.status === 409 ? 404 : error.status');
    expect(route).toContain('languageFromParams(url.searchParams)');
    expect(route).not.toContain('useState(() => new Set(sources.map(policyBriefSourceKey)))');
  });

  it('keeps the Prepare brief path visible and explains empty selection in both languages', () => {
    const route = readFileSync(new URL('../services/home/app/routes/policy-brief.tsx', import.meta.url), 'utf8');

    expect(route).toContain('<h2 id="brief-title" className="policy-file-page-title">{revision ? t.revisionHeading : t.heading}</h2>');
    expect(route).toContain('<a className="policy-add-evidence" href="#brief-preview">{t.preview}</a>');
    expect(route).toContain('Save to file alone never selects an item.');
    expect(route).toContain('« Enregistrer dans le dossier » ne sélectionne jamais un élément.');
  });

  it('puts long selection and structure help into quiet disclosures while keeping every selection control visible', () => {
    const route = readFileSync(new URL('../services/home/app/routes/policy-brief.tsx', import.meta.url), 'utf8');

    expect(route).toContain('<details className="policy-brief-disclosure">');
    expect(route).toContain('<summary className="min-h-11">{t.selectionHelp}</summary>');
    expect(route).toContain('<summary className="min-h-11">{t.skeletonHelp}</summary>');
    expect(route).toContain('<p>{hasChoices ? t.noSelectionWithChoices : t.noSelectionWithoutChoices}</p>');
    expect(route).toContain('<p className="muted">{t.skeletonHint}</p>');
    // The four explicit selection groups, their counts and the native checkbox
    // label stay on the primary prepare canvas.
    expect(route.match(/<fieldset className="workspace-section policy-brief-picks">/g) ?? []).toHaveLength(4);
    expect(route).toContain('<label className="policy-brief-choice">');
    expect(route).toContain('<input type="checkbox" checked={checked}');
    expect(route).toContain('t.groupSelected(selectedSourceCount, sources.length)');
    expect(route).toContain('t.groupSelected(selectedNoteCount, notes.length)');
  });
});
